import { BookOpen, ClipboardCheck, Package as PackageIcon } from "lucide-react";
import Link from "next/link";

import { MediaImage } from "@/components/cms/media-image";
import { formatPrice } from "@/lib/catalog";
import { cn, formatDate } from "@/lib/utils";
import type { PackageCard as PackageCardData } from "@/types/packages";

export function packageContents(pkg: Pick<PackageCardData, "course_count" | "exam_count">): string {
  const parts = [];
  if (pkg.course_count) parts.push(`${pkg.course_count} ${pkg.course_count === 1 ? "course" : "courses"}`);
  if (pkg.exam_count) parts.push(`${pkg.exam_count} ${pkg.exam_count === 1 ? "exam" : "exams"}`);
  return parts.join(" + ");
}

/** Price, the struck-through list price while an offer runs, and what the items cost separately. */
export function PackagePrice({ pkg, size = "md", inverted }: { pkg: PackageCardData; size?: "md" | "lg"; inverted?: boolean }) {
  const onOffer = pkg.current_price !== pkg.price;
  const muted = inverted ? "text-white/75" : "text-muted";
  return (
    <div className="space-y-1">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className={cn("font-bold", inverted ? "text-white" : "text-navy", size === "lg" ? "text-3xl" : "text-xl")}>
          {formatPrice(pkg.current_price, pkg.currency)}
        </span>
        {onOffer && (
          <span className={cn("line-through", muted)}>
            <span className="sr-only">Regular price </span>
            {formatPrice(pkg.price, pkg.currency)}
          </span>
        )}
      </p>
      {pkg.separate_value && (
        <p className={cn("text-sm", muted)}>{formatPrice(pkg.separate_value, pkg.currency)} if bought separately</p>
      )}
      {pkg.offer_ends_at && <p className={cn("text-sm", muted)}>Offer ends {formatDate(pkg.offer_ends_at)}</p>}
    </div>
  );
}

/** A package in a grid or list: links to its detail page. */
export function PackageCard({ pkg, headingLevel = "h3" }: { pkg: PackageCardData; headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-white transition-shadow hover:shadow-md">
      {pkg.image ? (
        <div className="aspect-[16/9] overflow-hidden bg-page">
          <MediaImage image={pkg.image} alt="" className="h-full object-cover" sizes="(min-width: 1024px) 33vw, 100vw" />
        </div>
      ) : (
        <div className="flex aspect-[16/9] items-center justify-center bg-gradient-to-br from-navy to-teal-700" aria-hidden="true">
          <PackageIcon className="h-10 w-10 text-white/70" />
        </div>
      )}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-2">
          {pkg.badge && <span className="rounded-full bg-mint-50 px-2.5 py-0.5 text-xs font-semibold text-mint-800">{pkg.badge}</span>}
          <span className="text-xs font-semibold uppercase tracking-wide text-teal-700">{packageContents(pkg)}</span>
        </div>
        <H className="mt-2 text-lg font-semibold leading-snug">
          <Link href={`/packages/${pkg.slug}`} className="after:absolute after:inset-0 group-hover:text-teal-700">
            {pkg.title}
          </Link>
        </H>
        {pkg.summary && <p className="mt-2 line-clamp-2 text-sm text-muted">{pkg.summary}</p>}
        <div className="mt-auto pt-4">
          <PackagePrice pkg={pkg} />
        </div>
      </div>
    </article>
  );
}

/** The list of what a package contains (plain text: it sits inside slides and cards). */
export function PackageItemList({ pkg, inverted, limit }: { pkg: PackageCardData; inverted?: boolean; limit?: number }) {
  const items = [
    ...pkg.courses.map((c) => ({ ...c, Icon: BookOpen, kind: "Course" })),
    ...pkg.exams.map((e) => ({ ...e, Icon: ClipboardCheck, kind: "Exam" })),
  ];
  const shown = limit ? items.slice(0, limit) : items;
  const more = items.length - shown.length;
  return (
    <ul className={cn("space-y-1.5 text-sm", inverted ? "text-white/90" : "text-body")}>
      {shown.map(({ slug, title, Icon, kind }) => (
        <li key={`${kind}-${slug}`} className="flex items-start gap-2">
          <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", inverted ? "text-mint" : "text-teal-700")} aria-hidden="true" />
          <span>
            <span className="sr-only">{kind}: </span>
            {title}
          </span>
        </li>
      ))}
      {more > 0 && <li className={inverted ? "text-white/70" : "text-muted"}>and {more} more</li>}
    </ul>
  );
}
