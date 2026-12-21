import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/errors";
import type { AnswerSheet, Attempt } from "@/types/assessments";

let puts: unknown[][] = [];
let putResult: () => Promise<unknown> = () => Promise.resolve(undefined);
vi.mock("@/lib/api/client", () => ({
  api: {
    get: () => Promise.resolve(null),
    put: (...args: unknown[]) => {
      puts.push(args);
      return putResult();
    },
  },
}));

import { markProblem } from "@/app/admin/assessments/reviews/[id]/review-marking";
import { writtenPhase } from "@/components/exams/player/written-player";

import { AnswerSheetUpload, MAX_SHEET_MB, sheetFileProblem } from "./answer-sheet-upload";

const pdf = (size = 10, name = "answers.pdf", type = "application/pdf") => {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
};

const sheet: AnswerSheet = {
  original_name: "answers.pdf",
  size_bytes: 2_000_000,
  optimized_bytes: 500_000,
  page_count: 2,
  render_status: "ready",
  render_error: "",
  uploaded_at: "2026-12-01T10:00:00Z",
  pages: [
    { number: 1, width: 1200, height: 1700 },
    { number: 2, width: 1200, height: 1700 },
  ],
};

describe("sheetFileProblem", () => {
  it("accepts a PDF within the limit", () => {
    expect(sheetFileProblem(pdf())).toBeNull();
    expect(sheetFileProblem(pdf(10, "SCAN.PDF", ""))).toBeNull();
  });
  it("refuses other files, empty files and large files", () => {
    expect(sheetFileProblem(pdf(10, "photo.jpg", "image/jpeg"))).toMatch(/single PDF/);
    expect(sheetFileProblem(pdf(0))).toMatch(/empty/);
    expect(sheetFileProblem(pdf(MAX_SHEET_MB * 1024 * 1024 + 1))).toMatch(/at most 25 MB/);
  });
});

describe("writtenPhase", () => {
  const now = Date.parse("2026-12-01T10:00:00Z");
  it("is writing until the writing time ends, then upload", () => {
    expect(writtenPhase("2026-12-01T10:05:00Z", 0, now)).toBe("writing");
    expect(writtenPhase("2026-12-01T09:59:00Z", 0, now)).toBe("upload");
    expect(writtenPhase(null, 0, now)).toBe("upload");
  });
});

describe("markProblem", () => {
  it("allows blank drafts and marks within range", () => {
    expect(markProblem("", "5.00")).toBeNull();
    expect(markProblem("3.5", "5.00")).toBeNull();
    expect(markProblem("5", "5.00")).toBeNull();
  });
  it("refuses marks over the maximum or badly written", () => {
    expect(markProblem("5.5", "5.00")).toMatch(/At most 5/);
    expect(markProblem("-1", "5.00")).toMatch(/number/);
    expect(markProblem("1.234", "5.00")).toMatch(/two decimals/);
    expect(markProblem("abc", "5.00")).toMatch(/number/);
  });
});

describe("AnswerSheetUpload", () => {
  beforeEach(() => {
    puts = [];
  });

  it("uploads the chosen PDF and reports the new sheet", async () => {
    putResult = () => Promise.resolve({ answer_sheet: sheet } as Partial<Attempt>);
    const onChange = vi.fn();
    const { container } = render(<AnswerSheetUpload attemptId={5} sheet={null} onChange={onChange} onClosed={() => {}} />);
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, pdf());
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(sheet));
    expect(puts[0][0]).toBe("/attempts/5/answer-sheet/");
    expect((puts[0][1] as FormData).get("file")).toBeInstanceOf(File);
  });

  it("checks the file before sending it", async () => {
    const { container } = render(<AnswerSheetUpload attemptId={5} sheet={null} onChange={() => {}} onClosed={() => {}} />);
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, pdf(10, "a.png", "image/png"), {
      applyAccept: false,
    });
    expect(await screen.findByText(/single PDF/)).toBeInTheDocument();
    expect(puts).toHaveLength(0);
  });

  it("moves on when the server says time is up", async () => {
    putResult = () => Promise.reject(new ApiError(409, "attempt_closed", "Time is up."));
    const onClosed = vi.fn();
    const { container } = render(<AnswerSheetUpload attemptId={5} sheet={null} onChange={() => {}} onClosed={onClosed} />);
    await userEvent.upload(container.querySelector("input[type=file]") as HTMLInputElement, pdf());
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
  });

  it("shows an uploaded sheet with its optimised size and pages", () => {
    render(<AnswerSheetUpload attemptId={5} sheet={sheet} onChange={() => {}} onClosed={() => {}} />);
    expect(screen.getByText(/2 pages, optimised to/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Replace PDF/ })).toBeEnabled();
    expect(screen.getByText("Check your pages (2)")).toBeInTheDocument();
  });
});
