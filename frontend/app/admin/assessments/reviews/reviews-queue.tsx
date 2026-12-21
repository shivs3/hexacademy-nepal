"use client";

import { FileCheck2, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { LoadError, Pager, SearchBox, TableSkeleton, th, theadClass } from "@/components/cms/admin/list-parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, Badge, EmptyState } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Checkbox, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useApiResource, useDebounced } from "@/hooks/use-api-resource";
import { api } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import { formatMarks } from "@/lib/assessments";
import { formatDateTime } from "@/lib/utils";
import type { Paginated } from "@/types/accounts";
import type { ReviewSummary, ReviewerOption } from "@/types/assessments";

/** The server accepts at most this many sheets per assignment (MAX_ASSIGN). */
const MAX_ASSIGN = 500;

export const REVIEW_STATE: Record<ReviewSummary["state"], { label: string; tone: "warning" | "teal" | "success" }> = {
  unassigned: { label: "Not assigned", tone: "warning" },
  assigned: { label: "Being marked", tone: "teal" },
  completed: { label: "Marked", tone: "success" },
};

export function ReviewsQueue({ initialReviewer, initialState, initialExam }: { initialReviewer: string; initialState: string; initialExam: string }) {
  const [search, setSearch] = useState("");
  const [state, setState] = useState(initialState);
  const [reviewer, setReviewer] = useState(initialReviewer);
  const [exam, setExam] = useState(initialExam);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const q = useDebounced(search);
  const { data, error, reload } = useApiResource<Paginated<ReviewSummary>>("/admin/assessments/reviews/", {
    search: q,
    state: state === "all" ? "" : state,
    reviewer,
    exam,
    page,
  });
  const rows = data?.results ?? [];
  const assignable = rows.filter((r) => r.abilities.assign && r.state !== "completed");
  // Only people who assign sheets can list the reviewers.
  const canAssign = assignable.length > 0 || selected.size > 0;
  const reviewers = useApiResource<ReviewerOption[]>(canAssign ? "/admin/assessments/reviewer-options/" : null);
  const allOnPage = assignable.length > 0 && assignable.every((r) => selected.has(r.id));
  const filtered = Boolean(q || reviewer || exam || state !== "pending");

  function refilter(set: (v: string) => void) {
    return (e: React.ChangeEvent<HTMLSelectElement>) => {
      set(e.target.value);
      setPage(1);
      setSelected(new Set());
    };
  }

  function toggle(id: number) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function togglePage() {
    setSelected((s) => {
      const next = new Set(s);
      for (const r of assignable) {
        if (allOnPage) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search answer sheets"
          placeholder="Learner name or email, or exam title"
        />
        <Select aria-label="Filter by marking state" value={state} onChange={refilter(setState)} className="sm:w-44">
          <option value="pending">Not yet marked</option>
          <option value="unassigned">Not assigned</option>
          <option value="assigned">Being marked</option>
          <option value="completed">Marked</option>
          <option value="all">All</option>
        </Select>
        <Select aria-label="Filter by reviewer" value={reviewer} onChange={refilter(setReviewer)} className="sm:w-52">
          <option value="">Any reviewer</option>
          <option value="me">Assigned to me</option>
          <option value="none">No reviewer</option>
          {reviewers.data?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name || r.email}
            </option>
          ))}
        </Select>
        {exam && (
          <Button variant="outline" onClick={() => refilter(setExam)({ target: { value: "" } } as React.ChangeEvent<HTMLSelectElement>)}>
            Show every exam
          </Button>
        )}
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal/30 bg-teal-50 px-4 py-2 text-sm" aria-live="polite">
          <span className="font-medium text-navy">
            {selected.size} answer sheet{selected.size === 1 ? "" : "s"} selected
          </span>
          <Button size="sm" onClick={() => setAssigning(true)} disabled={selected.size > MAX_ASSIGN}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Assign reviewer
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
          {selected.size > MAX_ASSIGN && <span className="text-danger">Choose at most {MAX_ASSIGN}.</span>}
        </div>
      )}

      {error && <LoadError message={error} onRetry={reload} />}

      {!data && !error ? (
        <TableSkeleton />
      ) : data && data.results.length === 0 ? (
        <EmptyState
          icon={FileCheck2}
          title={filtered ? "No answer sheets match these filters" : "Nothing to mark"}
          description={filtered ? undefined : "Answer sheets from written exams appear here once learners submit them."}
        />
      ) : data ? (
        <Card className="overflow-hidden">
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className={theadClass}>
                <tr>
                  {assignable.length > 0 && (
                    <th scope="col" className={`${th} w-10`}>
                      <Checkbox checked={allOnPage} onChange={togglePage} aria-label="Select every unmarked sheet on this page" />
                    </th>
                  )}
                  <th scope="col" className={th}>Learner</th>
                  <th scope="col" className={th}>Exam</th>
                  <th scope="col" className={th}>State</th>
                  <th scope="col" className={th}>Reviewer</th>
                  <th scope="col" className={`${th} text-right`}>Marks</th>
                  <th scope="col" className={th}>Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.results.map((r) => {
                  const pickable = r.abilities.assign && r.state !== "completed";
                  return (
                    <tr key={r.id}>
                      {assignable.length > 0 && (
                        <td className="px-4 py-3">
                          {pickable && (
                            <Checkbox
                              checked={selected.has(r.id)}
                              onChange={() => toggle(r.id)}
                              aria-label={`Select the sheet of ${r.learner.full_name || "this learner"}`}
                            />
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <Link href={`/admin/assessments/reviews/${r.id}`} className="font-medium text-navy hover:text-teal-700">
                          {r.learner.full_name || r.learner.email || `Learner #${r.learner.id}`}
                        </Link>
                        {r.learner.email && r.learner.full_name && <p className="text-xs text-muted">{r.learner.email}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-navy">{r.exam.title}</p>
                        <p className="text-xs text-muted">
                          Attempt {r.attempt.number}
                          {r.sheet
                            ? ` · ${r.sheet.render_status === "ready" ? `${r.sheet.page_count} page${r.sheet.page_count === 1 ? "" : "s"}` : r.sheet.render_status === "failed" ? "pages could not be prepared" : "preparing pages"}`
                            : " · no sheet uploaded"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={REVIEW_STATE[r.state].tone}>{REVIEW_STATE[r.state].label}</Badge>
                      </td>
                      <td className="px-4 py-3 text-muted">{r.reviewer ? r.reviewer.full_name || r.reviewer.email : "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.state === "completed" ? `${formatMarks(r.attempt.score)} / ${formatMarks(r.attempt.max_score)}` : `— / ${formatMarks(r.attempt.max_score)}`}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">{formatDateTime(r.attempt.ended_at ?? r.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager
            data={data}
            onPage={(p) => {
              setPage(p);
            }}
          />
        </Card>
      ) : null}

      {assigning && (
        <AssignDialog
          reviewIds={[...selected]}
          reviewers={reviewers.data}
          reviewersError={reviewers.error}
          onClose={() => setAssigning(false)}
          onDone={() => {
            setAssigning(false);
            setSelected(new Set());
            reload();
            reviewers.reload();
          }}
        />
      )}
    </div>
  );
}

function AssignDialog({
  reviewIds,
  reviewers,
  reviewersError,
  onClose,
  onDone,
}: {
  reviewIds: number[];
  reviewers: ReviewerOption[] | undefined | null;
  reviewersError: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = reviewIds.length;

  async function submit() {
    if (target === "") {
      setError("Choose a reviewer.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await api.post<{ updated: number }>("/admin/assessments/reviews/assign/", {
        reviews: reviewIds,
        reviewer: target === "none" ? null : Number(target),
      });
      toast.success(
        target === "none"
          ? `Took the reviewer off ${res.updated} sheet${res.updated === 1 ? "" : "s"}.`
          : `Assigned ${res.updated} sheet${res.updated === 1 ? "" : "s"}. The reviewer has been notified.`,
      );
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !saving && onClose()}
      title={`Assign ${count} answer sheet${count === 1 ? "" : "s"}`}
      description="The reviewer sees only the sheets assigned to them. Sheets already being marked by someone else move to this reviewer."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={saving} disabled={!reviewers}>
            Assign
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {reviewersError && <Alert tone="danger">{reviewersError}</Alert>}
        {reviewers && reviewers.length === 0 && (
          <Alert tone="info">Nobody can mark answer sheets yet. Give someone the Instructor, Teaching Assistant or Exam Coordinator role from Users.</Alert>
        )}
        <Field label="Reviewer" htmlFor="assign-reviewer" hint="The number in brackets is how many unmarked sheets they already have.">
          <Select id="assign-reviewer" value={target} onChange={(e) => setTarget(e.target.value)} disabled={!reviewers}>
            <option value="">{reviewers ? "Choose a reviewer" : "Loading reviewers…"}</option>
            <option value="none">Nobody (take the reviewer off)</option>
            {reviewers?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.full_name || r.email} ({r.pending})
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
