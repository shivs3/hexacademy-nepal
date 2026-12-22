import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { AccessRequestForm } from "@/components/commerce/access-request-form";
import { Alert } from "@/components/ui/feedback";
import { serverGetOrNull } from "@/lib/api/server";
import { requireUser } from "@/lib/auth";
import { checkoutHref, examCheckoutHref, packageCheckoutHref } from "@/lib/commerce";
import type { CheckoutItem } from "@/types/access";
import type { LearnerExam } from "@/types/assessments";
import type { PlayerOutline } from "@/types/learning";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ course?: string | string[]; exam?: string | string[]; package?: string | string[] }> };

/**
 * No payment gateway is connected: checkout is a request form. Staff confirm
 * the payment and add the course, exam or every item of a package to the
 * learner's account.
 */
export default async function CheckoutPage({ searchParams }: Props) {
  const params = await searchParams;
  const course = typeof params.course === "string" ? params.course : "";
  const exam = typeof params.exam === "string" ? params.exam : "";
  const pkg = typeof params.package === "string" ? params.package : "";
  if (!course && !exam && !pkg) notFound();
  const user = await requireUser(course ? checkoutHref(course) : exam ? examCheckoutHref(exam) : packageCheckoutHref(pkg));

  const query = course ? { course } : exam ? { exam } : { package: pkg };
  const item = await serverGetOrNull<CheckoutItem>("/checkout/item/", query);
  if (!item) notFound();
  const slug = encodeURIComponent(item.slug);
  let back: { href: string; label: string };

  if (item.kind === "course") {
    back = { href: `/courses/${slug}`, label: item.title };
    if (Number(item.price) <= 0) redirect(back.href);
    const outline = await serverGetOrNull<PlayerOutline>(`/me/courses/${slug}/`);
    if (outline?.enrollment_id) redirect(`/learn/${slug}`);
  } else if (item.kind === "package") {
    back = { href: `/packages/${slug}`, label: item.title };
  } else {
    back = { href: `/dashboard/exams/${slug}`, label: item.title };
    const detail = await serverGetOrNull<LearnerExam>(`/exams/${slug}/`);
    if (!detail || detail.is_free || detail.has_access) redirect(back.href);
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted">
        <Link href={back.href} className="hover:text-teal-700">
          ← {back.label}
        </Link>
      </nav>
      <h1 className="mb-6 text-2xl font-semibold text-navy sm:text-3xl">Checkout</h1>
      {item.kind === "package" && item.has_everything && !item.pending_request ? (
        <Alert tone="success">
          You already have every course and exam in this package.{" "}
          <Link href="/dashboard" className="font-medium underline">
            Go to your dashboard
          </Link>
        </Alert>
      ) : (
        <AccessRequestForm item={item} defaultName={user.full_name} />
      )}
    </div>
  );
}
