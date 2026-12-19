import { BookOpen } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EnrolledCourseCard } from "@/components/learning/enrolled-course-card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/feedback";
import { listHref, pageNumber, Pagination } from "@/components/ui/pagination";
import { serverGet } from "@/lib/api/server";
import type { Paginated } from "@/types/accounts";
import type { MyEnrollment } from "@/types/learning";

export const metadata: Metadata = { title: "My courses" };

const PAGE_SIZE = 12;
const PROGRESS = { not_started: "Not started", in_progress: "In progress", completed: "Completed" };
const ORDERINGS = { recent: "Recently studied", enrolled: "Recently enrolled", title: "Title (A–Z)" };
const selectClass =
  "h-10 rounded-[var(--radius-control)] border border-line bg-white px-3 text-sm text-body focus-visible:outline-2 focus-visible:outline-teal";

type Filters = { search?: string; progress?: string; ordering?: string; page?: string };

function clean(raw: Filters): Filters {
  return {
    search: raw.search?.trim().slice(0, 100) || undefined,
    progress: raw.progress && raw.progress in PROGRESS ? raw.progress : undefined,
    ordering: raw.ordering && raw.ordering in ORDERINGS && raw.ordering !== "recent" ? raw.ordering : undefined,
  };
}

export default async function MyCoursesPage({ searchParams }: { searchParams: Promise<Filters> }) {
  const raw = await searchParams;
  const filters = clean(raw);
  const page = pageNumber(raw.page);
  const enrollments = await serverGet<Paginated<MyEnrollment>>("/me/enrollments/", {
    ...filters,
    page,
    page_size: PAGE_SIZE,
  }).catch((err: { status?: number }) => {
    if (err.status === 404) return null; // beyond the last page
    throw err;
  });
  const filtered = Boolean(filters.search || filters.progress);
  const href = (p: number) => listHref("/dashboard/courses", { ...filters, page: String(p) });

  return (
    <>
      <PageHeader title="My courses" description="Every course you are enrolled in. Search, filter or page through them." />

      <form
        method="get"
        action="/dashboard/courses"
        className="mb-6 grid gap-3 rounded-[var(--radius-card)] border border-line bg-white p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]"
      >
        <label className="flex flex-col gap-1 text-sm font-medium text-navy sm:col-span-2 lg:col-span-1">
          Search
          <input
            type="search"
            name="search"
            defaultValue={filters.search}
            placeholder="Course title"
            maxLength={100}
            className={`${selectClass} placeholder:text-muted`}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-navy">
          Progress
          <select name="progress" defaultValue={filters.progress ?? ""} className={selectClass}>
            <option value="">All courses</option>
            {Object.entries(PROGRESS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-navy">
          Sort by
          <select name="ordering" defaultValue={filters.ordering ?? "recent"} className={selectClass}>
            {Object.entries(ORDERINGS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end gap-2">
          <Button type="submit">Apply</Button>
          {(filtered || filters.ordering) && (
            <Button asChild variant="ghost">
              <Link href="/dashboard/courses">Clear</Link>
            </Button>
          )}
        </div>
      </form>

      {!enrollments || enrollments.results.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={
            filtered ? "No courses match these filters" : page > 1 ? "No more courses" : "You are not enrolled in any courses yet"
          }
          description={filtered ? "Try a different search or clear the filters." : "Browse the catalog to find a course."}
          action={
            <Button asChild variant="outline">
              <Link href={filtered || page > 1 ? "/dashboard/courses" : "/courses"}>
                {filtered ? "Clear filters" : page > 1 ? "Back to first page" : "Browse courses"}
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <p className="mb-4 text-sm text-muted" aria-live="polite">
            {enrollments.count} {enrollments.count === 1 ? "course" : "courses"}
            {enrollments.total_pages > 1 && ` · page ${enrollments.page} of ${enrollments.total_pages}`}
          </p>
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {enrollments.results.map((enrollment) => (
              <li key={enrollment.id}>
                <EnrolledCourseCard enrollment={enrollment} />
              </li>
            ))}
          </ul>
          <Pagination className="mt-8" page={enrollments.page} totalPages={enrollments.total_pages} hrefFor={href} />
        </>
      )}
    </>
  );
}
