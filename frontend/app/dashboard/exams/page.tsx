import { ClipboardCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { AttemptHistory } from "@/components/exams/attempt-history";
import { ExamCard } from "@/components/exams/exam-card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { listHref, pageNumber, Pagination } from "@/components/ui/pagination";
import { serverGet } from "@/lib/api/server";
import { EXAM_KIND_LABEL } from "@/lib/assessments";
import type { Paginated } from "@/types/accounts";
import type { HistoryItem, LearnerExam } from "@/types/assessments";

export const metadata: Metadata = { title: "Exams" };

const PAGE_SIZE = 12;
const HISTORY_PAGE_SIZE = 10;
const SCOPES = { mine: "In my account", all: "All I can take or buy" };
const STATES = { open: "Open now", upcoming: "Opening later", closed: "Closed" };
const selectClass =
  "h-10 rounded-[var(--radius-control)] border border-line bg-white px-3 text-sm text-body focus-visible:outline-2 focus-visible:outline-teal";

type Filters = { search?: string; scope?: string; state?: string; kind?: string; page?: string; apage?: string };

function clean(raw: Filters) {
  return {
    search: raw.search?.trim().slice(0, 100) || undefined,
    // "In my account" by default; the public exam catalog is for browsing everything else.
    scope: raw.scope === "all" ? "all" : undefined,
    state: raw.state && raw.state in STATES ? raw.state : undefined,
    kind: raw.kind && raw.kind in EXAM_KIND_LABEL ? raw.kind : undefined,
  };
}

function beyondLastPage(err: { status?: number }) {
  if (err.status === 404) return null;
  throw err;
}

export default async function MyExamsPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const raw = await searchParams;
  const filters = clean(raw);
  const page = pageNumber(raw.page);
  const apage = pageNumber(raw.apage);
  const [exams, history] = await Promise.all([
    serverGet<Paginated<LearnerExam>>("/exams/", {
      ...filters,
      scope: filters.scope ?? "mine",
      page,
      page_size: PAGE_SIZE,
    }).catch(beyondLastPage),
    serverGet<Paginated<HistoryItem>>("/me/exam-attempts/", { page: apage, page_size: HISTORY_PAGE_SIZE }).catch(
      beyondLastPage,
    ),
  ]);
  const filtered = Boolean(filters.search || filters.state || filters.kind || filters.scope);
  const examHref = (p: number) => listHref("/dashboard/exams", { ...filters, page: String(p), apage: raw.apage });
  const historyHref = (p: number) =>
    `${listHref("/dashboard/exams", { ...filters, page: raw.page, apage: String(p) })}#history`;

  return (
    <>
      <PageHeader
        title="Exams"
        description="Practice tests and exams for your courses. The timer runs on our server, so your answers are saved as you go."
      />

      <div className="flex flex-col gap-10">
        <section aria-labelledby="exam-list">
          <h2 id="exam-list" className="sr-only">
            Your exams
          </h2>
          <form
            method="get"
            action="/dashboard/exams"
            className="mb-6 grid gap-3 rounded-[var(--radius-card)] border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-[2fr_repeat(3,1fr)_auto]"
          >
            <label className="flex flex-col gap-1 text-sm font-medium text-navy sm:col-span-2 lg:col-span-1">
              Search
              <input
                type="search"
                name="search"
                defaultValue={filters.search}
                placeholder="Exam or course"
                maxLength={100}
                className={`${selectClass} placeholder:text-muted`}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-navy">
              Show
              <select name="scope" defaultValue={filters.scope ?? "mine"} className={selectClass}>
                {Object.entries(SCOPES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-navy">
              When
              <select name="state" defaultValue={filters.state ?? ""} className={selectClass}>
                <option value="">Any time</option>
                {Object.entries(STATES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-navy">
              Type
              <select name="kind" defaultValue={filters.kind ?? ""} className={selectClass}>
                <option value="">All types</option>
                {Object.entries(EXAM_KIND_LABEL).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end gap-2">
              <Button type="submit">Apply</Button>
              {filtered && (
                <Button asChild variant="ghost">
                  <Link href="/dashboard/exams">Clear</Link>
                </Button>
              )}
            </div>
          </form>

          {!exams || exams.results.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title={filtered ? "No exams match these filters" : page > 1 ? "No more exams" : "No exams in your account yet"}
              description={
                filtered
                  ? "Try a different search or clear the filters."
                  : "Exams appear here when you enroll in a course that has one, buy an exam, or staff give you one."
              }
              action={
                <Button asChild variant="outline">
                  <Link href={filtered || page > 1 ? "/dashboard/exams" : "/exams"}>
                    {filtered ? "Clear filters" : page > 1 ? "Back to first page" : "Browse exams"}
                  </Link>
                </Button>
              }
            />
          ) : (
            <>
              <p className="mb-4 text-sm text-muted" aria-live="polite">
                {exams.count} {exams.count === 1 ? "exam" : "exams"} · open ones first
                {exams.total_pages > 1 && ` · page ${exams.page} of ${exams.total_pages}`}
              </p>
              <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {exams.results.map((exam) => (
                  <li key={exam.id}>
                    <ExamCard exam={exam} />
                  </li>
                ))}
              </ul>
              <Pagination
                className="mt-8"
                label="Exam pages"
                page={exams.page}
                totalPages={exams.total_pages}
                hrefFor={examHref}
              />
            </>
          )}
        </section>

        {history && history.count > 0 && (
          <section aria-labelledby="history-heading" id="history" className="scroll-mt-24">
            <h2 id="history-heading" className="mb-3 text-lg font-semibold">
              Your attempts <span className="text-sm font-normal text-muted">({history.count})</span>
            </h2>
            <AttemptHistory items={history.results} chart={history.page === 1} />
            <Pagination
              className="mt-6"
              label="Attempt pages"
              page={history.page}
              totalPages={history.total_pages}
              hrefFor={historyHref}
            />
          </section>
        )}
      </div>
    </>
  );
}
