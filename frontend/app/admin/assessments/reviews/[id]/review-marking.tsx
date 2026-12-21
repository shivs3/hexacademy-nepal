"use client";

import { ArrowLeft, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { RichText } from "@/components/cms/rich-text";
import { LoadError, TableSkeleton } from "@/components/cms/admin/list-parts";
import { SheetPages } from "@/components/exams/written/sheet-pages";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Alert, Badge } from "@/components/ui/feedback";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useApiResource } from "@/hooks/use-api-resource";
import { api } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import { formatMarks } from "@/lib/assessments";
import { formatDateTime } from "@/lib/utils";
import type { ReviewDetail, ReviewQuestion } from "@/types/assessments";

import { REVIEW_STATE } from "../reviews-queue";

type Draft = Record<number, { marks: string; feedback: string }>;

/** A problem with one question's marks, or null. Empty is allowed for a draft. */
export function markProblem(value: string, max: string): string | null {
  const v = value.trim();
  if (v === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return "Use a number with at most two decimals.";
  if (Number(v) > Number(max)) return `At most ${formatMarks(max)}.`;
  return null;
}

function draftOf(review: ReviewDetail): Draft {
  return Object.fromEntries(review.questions.map((q) => [q.id, { marks: q.awarded_marks ?? "", feedback: q.feedback }]));
}

export function ReviewMarking({ reviewId }: { reviewId: number }) {
  const toast = useToast();
  const { data, error, reload, setData } = useApiResource<ReviewDetail>(`/admin/assessments/reviews/${reviewId}/`);
  const [draft, setDraft] = useState<Draft>({});
  const [overall, setOverall] = useState("");
  const [busy, setBusy] = useState<null | "save" | "complete" | "reopen" | "render">(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<null | "complete" | "reopen">(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  // Take the server's marks whenever a fresh copy arrives (load, save, reopen).
  const stamp = data ? `${data.id}:${data.state}:${data.completed_at ?? ""}:${data.questions.map((q) => q.awarded_marks).join(",")}` : null;
  if (data && stamp !== loadedId) {
    setDraft(draftOf(data));
    setOverall(data.feedback);
    setLoadedId(stamp);
  }

  const questions = useMemo(() => [...(data?.questions ?? [])].sort((a, b) => a.position - b.position), [data]);
  const editable = Boolean(data?.abilities.mark && data.state !== "completed");
  const problems = Object.fromEntries(questions.map((q) => [q.id, markProblem(draft[q.id]?.marks ?? "", q.marks)]));
  const hasProblem = Object.values(problems).some(Boolean);
  const missing = questions.filter((q) => (draft[q.id]?.marks ?? "").trim() === "");
  const total = questions.reduce((sum, q) => sum + (Number(draft[q.id]?.marks) || 0), 0);
  const max = questions.reduce((sum, q) => sum + Number(q.marks), 0);

  function body() {
    return {
      marks: questions.map((q) => {
        const m = (draft[q.id]?.marks ?? "").trim();
        return { question: q.id, awarded_marks: m === "" ? null : m, feedback: draft[q.id]?.feedback ?? "" };
      }),
      feedback: overall,
    };
  }

  async function run(kind: "save" | "complete" | "reopen" | "render") {
    setBusy(kind);
    setActionError(null);
    try {
      const path = `/admin/assessments/reviews/${reviewId}/`;
      const fresh =
        kind === "save"
          ? await api.put<ReviewDetail>(`${path}marks/`, body())
          : kind === "complete"
            ? await api.post<ReviewDetail>(`${path}complete/`, body())
            : await api.post<ReviewDetail>(`${path}${kind}/`);
      setData(fresh);
      setConfirming(null);
      toast.success(
        kind === "save"
          ? "Marks saved as a draft."
          : kind === "complete"
            ? "Marking finished. The learner can see the result when the exam's results are published."
            : kind === "reopen"
              ? "Reopened. You can change the marks again."
              : "Preparing the pages again.",
      );
    } catch (err) {
      setActionError(errorMessage(err));
      setConfirming(null);
    } finally {
      setBusy(null);
    }
  }

  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <TableSkeleton rows={6} />;

  const sheet = data.answer_sheet;
  const learner = data.learner.full_name || data.learner.email || `Learner #${data.learner.id}`;
  const state = REVIEW_STATE[data.state];

  function setField(id: number, field: "marks" | "feedback", value: string) {
    setDraft((d) => ({ ...d, [id]: { ...(d[id] ?? { marks: "", feedback: "" }), [field]: value } }));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/admin/assessments/reviews" className="flex items-center gap-1 text-sm text-teal-700 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All answer sheets
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={state.tone}>{state.label}</Badge>
          {data.reviewer && <span className="text-sm text-muted">Reviewer: {data.reviewer.full_name || data.reviewer.email}</span>}
        </div>
      </div>

      <div>
        <h1 className="text-2xl font-semibold text-navy">{learner}</h1>
        <p className="text-sm text-muted">
          {data.exam.title} · attempt {data.attempt.number} · submitted {formatDateTime(data.attempt.ended_at)}
          {data.learner.email && data.learner.full_name ? ` · ${data.learner.email}` : ""}
        </p>
      </div>

      {actionError && <Alert tone="danger">{actionError}</Alert>}
      {!data.abilities.mark && data.state !== "completed" && (
        <Alert tone="info">
          {data.reviewer ? "This sheet is assigned to someone else. You can read it but not mark it." : "Assign a reviewer from the list of answer sheets before marking."}
        </Alert>
      )}
      {data.state === "completed" && (
        <Alert tone="success">
          Marked {formatDateTime(data.completed_at)}: {formatMarks(data.attempt.score)} / {formatMarks(data.attempt.max_score)}
          {data.attempt.passed === null ? "" : data.attempt.passed ? " (passed)" : " (not passed)"}.
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="flex flex-col gap-3 p-4 lg:sticky lg:top-20 lg:self-start">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-navy">Answer sheet</h2>
            {sheet && (
              <a
                href={`/api/v1/admin/assessments/reviews/${reviewId}/original/`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-sm text-teal-700 hover:underline"
              >
                Original PDF
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
          {!sheet ? (
            <Alert tone="warning">The learner submitted without uploading an answer sheet. Give 0 for each question.</Alert>
          ) : sheet.render_status === "pending" ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              The pages are being prepared. Refresh in a moment, or open the original PDF.
            </p>
          ) : sheet.render_status === "failed" ? (
            <Alert tone="warning">
              <span className="flex flex-wrap items-center justify-between gap-2">
                {sheet.render_error || "The pages could not be prepared."} The original PDF is still available.
                <Button size="sm" variant="outline" onClick={() => void run("render")} loading={busy === "render"}>
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Try again
                </Button>
              </span>
            </Alert>
          ) : (
            <SheetPages sheet={sheet} pagesUrl={`/api/v1/admin/assessments/reviews/${reviewId}/pages/`} layout="single" />
          )}
        </Card>

        <div className="flex flex-col gap-4">
          {questions.map((q, i) => (
            <QuestionMarks
              key={q.id}
              index={i}
              question={q}
              value={draft[q.id] ?? { marks: "", feedback: "" }}
              problem={problems[q.id]}
              editable={editable}
              onChange={(field, value) => setField(q.id, field, value)}
            />
          ))}

          <Card className="flex flex-col gap-3 p-4">
            <label htmlFor="overall-feedback" className="font-semibold text-navy">
              Comments for the learner
            </label>
            <Textarea
              id="overall-feedback"
              rows={4}
              maxLength={5000}
              value={overall}
              onChange={(e) => setOverall(e.target.value)}
              disabled={!editable}
              placeholder="Optional. Shown with the result."
            />
            <p className="text-sm text-navy">
              Total: <span className="font-semibold tabular-nums">{formatMarks(total.toFixed(2))}</span> / {formatMarks(max.toFixed(2))}
              {missing.length > 0 && editable && <span className="text-muted"> · {missing.length} question{missing.length === 1 ? "" : "s"} not marked yet</span>}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              {editable && (
                <>
                  <Button variant="outline" onClick={() => void run("save")} loading={busy === "save"} disabled={busy !== null || hasProblem}>
                    Save draft
                  </Button>
                  <Button onClick={() => setConfirming("complete")} disabled={busy !== null || hasProblem || missing.length > 0}>
                    Finish marking
                  </Button>
                </>
              )}
              {data.state === "completed" && data.abilities.reopen && (
                <Button variant="outline" onClick={() => setConfirming("reopen")} disabled={busy !== null}>
                  Reopen marking
                </Button>
              )}
            </div>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirming === "complete"}
        onOpenChange={(o) => !o && setConfirming(null)}
        title="Finish marking?"
        description={`${learner} gets ${formatMarks(total.toFixed(2))} / ${formatMarks(max.toFixed(2))}. The score is recorded and shown to the learner when the exam's results are published.`}
        confirmLabel="Finish marking"
        loading={busy === "complete"}
        onConfirm={() => void run("complete")}
      />
      <ConfirmDialog
        open={confirming === "reopen"}
        onOpenChange={(o) => !o && setConfirming(null)}
        title="Reopen this answer sheet?"
        description="The result goes back to “being marked” until the sheet is finished again. A certificate that was already issued is not withdrawn."
        confirmLabel="Reopen"
        loading={busy === "reopen"}
        onConfirm={() => void run("reopen")}
      />
    </div>
  );
}

function QuestionMarks({
  index,
  question,
  value,
  problem,
  editable,
  onChange,
}: {
  index: number;
  question: ReviewQuestion;
  value: { marks: string; feedback: string };
  problem: string | null;
  editable: boolean;
  onChange: (field: "marks" | "feedback", value: string) => void;
}) {
  const id = `q-${question.id}`;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold uppercase tracking-wide text-muted">Question {index + 1}</span>
        <span className="text-muted">
          {question.topic ? `${question.topic} · ` : ""}out of {formatMarks(question.marks)}
        </span>
      </div>
      <RichText html={question.content.prompt} className="text-navy" />
      {question.content.image && (
        // eslint-disable-next-line @next/next/no-img-element -- media is served from object storage with its own sizing
        <img src={question.content.image.url} alt={question.content.image.alt} className="max-h-60 rounded-lg border border-line" />
      )}
      {question.marking_guide && (
        <details className="rounded-md border border-line bg-page p-3 text-sm">
          <summary className="cursor-pointer font-medium text-teal-700">Marking guide</summary>
          <RichText html={question.marking_guide} className="mt-2" />
        </details>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-marks`} className="text-sm font-medium text-navy">
          Marks
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-marks`}
            inputMode="decimal"
            className="w-24"
            value={value.marks}
            onChange={(e) => onChange("marks", e.target.value)}
            disabled={!editable}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
          />
          <span className="text-sm text-muted">/ {formatMarks(question.marks)}</span>
        </div>
        {problem && (
          <p id={`${id}-problem`} className="text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-feedback`} className="text-sm font-medium text-navy">
          Comment on this answer
        </label>
        <Textarea
          id={`${id}-feedback`}
          rows={2}
          maxLength={5000}
          value={value.feedback}
          onChange={(e) => onChange("feedback", e.target.value)}
          disabled={!editable}
          placeholder="Optional"
        />
      </div>
    </Card>
  );
}
