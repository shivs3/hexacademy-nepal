import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ReviewSummary, ReviewerOption } from "@/types/assessments";

function review(id: number, over: Partial<ReviewSummary> = {}): ReviewSummary {
  return {
    id,
    state: "unassigned",
    attempt: { id: 100 + id, number: 1, status: "submitted", ended_at: "2026-12-01T10:00:00Z", score: null, max_score: "20.00", passed: null },
    exam: { id: 9, title: "Engineering drawing", slug: "drawing" },
    learner: { id: 50 + id, full_name: `Learner ${id}`, email: `l${id}@example.com` },
    reviewer: null,
    assigned_at: null,
    completed_at: null,
    sheet: { page_count: 3, render_status: "ready", size_bytes: 1000, optimized_bytes: 500 },
    abilities: { assign: true, mark: true, reopen: true },
    created_at: "2026-12-01T10:00:00Z",
    ...over,
  };
}

const rows = [review(1), review(2), review(3, { state: "completed", attempt: { ...review(3).attempt, score: "15.00" } })];
const reviewers: ReviewerOption[] = [{ id: 7, full_name: "Ram Instructor", email: "ram@example.com", pending: 4 }];
let gets: unknown[][] = [];
let posts: unknown[][] = [];
vi.mock("@/lib/api/client", () => ({
  api: {
    get: (...args: unknown[]) => {
      gets.push(args);
      const path = args[0] as string;
      return Promise.resolve(
        path.startsWith("/admin/assessments/reviewer-options/") ? reviewers : { count: rows.length, next: null, previous: null, results: rows },
      );
    },
    post: (...args: unknown[]) => {
      posts.push(args);
      return Promise.resolve({ updated: 2 });
    },
  },
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: () => {}, error: () => {} }) }));

import { ReviewsQueue } from "./reviews-queue";

describe("ReviewsQueue", () => {
  beforeEach(() => {
    gets = [];
    posts = [];
  });

  it("starts from the filters in the address", async () => {
    render(<ReviewsQueue initialReviewer="me" initialState="pending" initialExam="9" />);
    await screen.findByText("Learner 1");
    const first = gets.find((g) => (g[0] as string).startsWith("/admin/assessments/reviews/"));
    expect(first?.[1]).toMatchObject({ query: { reviewer: "me", exam: "9", state: "pending" } });
  });

  it("assigns the selected unmarked sheets to one reviewer", async () => {
    render(<ReviewsQueue initialReviewer="" initialState="all" initialExam="" />);
    await screen.findByText("Learner 1");
    // Marked sheets cannot be picked.
    expect(screen.queryByLabelText("Select the sheet of Learner 3")).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Select every unmarked sheet on this page"));
    expect(screen.getByText("2 answer sheets selected")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Assign reviewer/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByLabelText(/Reviewer/), "7");
    await userEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual(["/admin/assessments/reviews/assign/", { reviews: [1, 2], reviewer: 7 }]);
  });
});
