import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/feedback";
import { requireStaff } from "@/lib/auth";
import { canOpenReviews, hasAnyPerm } from "@/lib/permissions";

import { ReviewsQueue } from "./reviews-queue";

export const metadata: Metadata = { title: "Marking" };

type Props = { searchParams: Promise<{ reviewer?: string; state?: string; exam?: string }> };

const STATES = ["pending", "unassigned", "assigned", "completed", "all"];

export default async function ReviewsPage({ searchParams }: Props) {
  const user = await requireStaff();
  if (!canOpenReviews(user)) redirect("/admin");
  const params = await searchParams;
  const assigner = hasAnyPerm(user, ["assessments.manage_exams", "assessments.author_course_assessments"]);
  return (
    <>
      <PageHeader
        title="Marking"
        description={
          assigner
            ? "Answer sheets from written exams. Assign them to reviewers, or mark them yourself."
            : "Answer sheets assigned to you. Open one to read the pages and give marks."
        }
      />
      <ReviewsQueue
        initialReviewer={params.reviewer === "me" || params.reviewer === "none" || /^\d+$/.test(params.reviewer ?? "") ? params.reviewer! : ""}
        initialState={STATES.includes(params.state ?? "") ? params.state! : "pending"}
        initialExam={/^\d+$/.test(params.exam ?? "") ? params.exam! : ""}
      />
    </>
  );
}
