import Link from "next/link";

import { cn } from "@/lib/utils";

/** Page numbers to show: always the first and last, the current one and its neighbours, gaps as null. */
export function pageWindow(page: number, total: number): (number | null)[] {
  const keep = new Set([1, total, page - 1, page, page + 1].filter((n) => n >= 1 && n <= total));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] > 1) out.push(n - sorted[i - 1] === 2 ? n - 1 : null);
    out.push(n);
  });
  return out;
}

const item =
  "inline-flex h-9 min-w-9 items-center justify-center rounded-[var(--radius-control)] border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal";

/** Numbered page links that keep the page's filters (`hrefFor` builds each URL). */
export function Pagination({
  page,
  totalPages,
  hrefFor,
  label = "Pagination",
  className,
}: {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
  label?: string;
  className?: string;
}) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label={label} className={cn("flex flex-wrap items-center justify-center gap-2", className)}>
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} rel="prev" className={cn(item, "border-line bg-white text-teal-700 hover:bg-teal-50")}>
          ← Previous
        </Link>
      ) : (
        <span aria-disabled="true" className={cn(item, "cursor-default border-line bg-page text-muted")}>
          ← Previous
        </span>
      )}
      {pageWindow(page, totalPages).map((n, i) =>
        n === null ? (
          <span key={`gap-${i}`} className="px-1 text-muted" aria-hidden="true">
            …
          </span>
        ) : n === page ? (
          <span key={n} aria-current="page" className={cn(item, "border-navy bg-navy text-white")}>
            <span className="sr-only">Page </span>
            {n}
          </span>
        ) : (
          <Link
            key={n}
            href={hrefFor(n)}
            aria-label={`Page ${n}`}
            className={cn(item, "border-line bg-white text-navy hover:bg-teal-50")}
          >
            {n}
          </Link>
        ),
      )}
      {page < totalPages ? (
        <Link href={hrefFor(page + 1)} rel="next" className={cn(item, "border-line bg-white text-teal-700 hover:bg-teal-50")}>
          Next →
        </Link>
      ) : (
        <span aria-disabled="true" className={cn(item, "cursor-default border-line bg-page text-muted")}>
          Next →
        </span>
      )}
    </nav>
  );
}

/** URL for a list page: keeps non-empty params, drops page=1. */
export function listHref(path: string, params: Record<string, string | undefined>) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v && !(k.endsWith("page") && v === "1")) qs.set(k, v);
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export function pageNumber(value: string | undefined): number {
  const n = Number.parseInt(value ?? "1", 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}
