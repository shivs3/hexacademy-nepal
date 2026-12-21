import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { requireStaff } from "@/lib/auth";
import { canOpenReviews } from "@/lib/permissions";

import { ReviewMarking } from "./review-marking";

export const metadata: Metadata = { title: "Mark answer sheet" };

type Props = { params: Promise<{ id: string }> };

export default async function ReviewPage({ params }: Props) {
  const user = await requireStaff();
  if (!canOpenReviews(user)) redirect("/admin");
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  // What this person may do with the sheet comes from the API's `abilities`.
  return <ReviewMarking reviewId={Number(id)} />;
}
