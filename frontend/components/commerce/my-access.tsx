"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useMemo } from "react";

import type { MyAccess } from "@/types/access";

type Owned = { courses: Set<string>; exams: Set<string> };
const MyAccessContext = createContext<Owned | null>(null);

/**
 * Shares, across the public site, which courses and exams the signed-in user
 * already holds (enrolled, bought or assigned by staff). Loaded once per page
 * on the server from `/me/access/`. Only changes what is shown: opening the
 * course or exam is still checked by the backend.
 */
export function MyAccessProvider({ access, children }: { access: MyAccess | null; children: React.ReactNode }) {
  const value = useMemo(() => (access ? { courses: new Set(access.courses), exams: new Set(access.exams) } : null), [access]);
  return <MyAccessContext.Provider value={value}>{children}</MyAccessContext.Provider>;
}

export function useOwns(kind: "course" | "exam", slug: string): boolean {
  const owned = useContext(MyAccessContext);
  return Boolean(owned && (kind === "course" ? owned.courses : owned.exams).has(slug));
}

export function ownedHref(kind: "course" | "exam", slug: string): string {
  return kind === "course" ? `/learn/${encodeURIComponent(slug)}` : `/dashboard/exams/${encodeURIComponent(slug)}`;
}

/**
 * For items the user already holds, replaces the price with "Enrolled" /
 * "In your account" and a direct link to the course player or exam page.
 * The link sits above the card's own stretched link so it stays clickable.
 */
export function OwnedOr({ kind, slug, children }: { kind: "course" | "exam"; slug: string; children: React.ReactNode }) {
  if (!useOwns(kind, slug)) return <>{children}</>;
  return (
    <span className="relative z-10 flex flex-col items-end gap-1">
      <OwnedBadge kind={kind} />
      <Link href={ownedHref(kind, slug)} className="text-sm font-medium text-teal-700 hover:underline">
        {kind === "course" ? "Continue learning →" : "Open exam →"}
      </Link>
    </span>
  );
}

export function OwnedBadge({ kind, className = "" }: { kind: "course" | "exam"; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-success-50 px-2.5 py-1 text-xs font-semibold text-success ${className}`}>
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      {kind === "course" ? "Enrolled" : "In your account"}
    </span>
  );
}
