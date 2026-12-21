"use client";

import { Clock, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { RichText } from "@/components/cms/rich-text";
import { AnswerSheetUpload } from "@/components/exams/written/answer-sheet-upload";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api/client";
import { errorMessage, isApiError } from "@/lib/api/errors";
import { clockOffset, formatClock, formatMarks, remainingMs } from "@/lib/assessments";
import { cn, formatDateTime } from "@/lib/utils";
import type { AnswerSheet, Attempt } from "@/types/assessments";

const WARN_AT_MS = 5 * 60 * 1000;

/** Which clock a written attempt shows: writing time, then the upload window. */
export function writtenPhase(writingEndsAt: string | null, offset: number, now: number): "writing" | "upload" {
  if (!writingEndsAt) return "upload";
  return remainingMs(writingEndsAt, offset, now) > 0 ? "writing" : "upload";
}

/**
 * A written (subjective) exam: the learner reads the questions, writes on
 * paper, scans the pages into one PDF and uploads it. The server owns the
 * deadline (writing time plus the upload window) and refuses late uploads;
 * marks come later from a reviewer.
 */
export function WrittenPlayer({ initial }: { initial: Attempt }) {
  const router = useRouter();
  const toast = useToast();
  const attemptId = initial.id;
  const resultsHref = `/dashboard/exams/results/${attemptId}`;
  const questions = useMemo(() => [...initial.questions].sort((a, b) => a.position - b.position), [initial.questions]);

  const [sheet, setSheet] = useState<AnswerSheet | null>(initial.answer_sheet);
  const [deadline, setDeadline] = useState(initial.deadline);
  const [writingEnds, setWritingEnds] = useState(initial.writing_ends_at);
  const [offset, setOffset] = useState(() => clockOffset(initial.server_time));
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const finished = useRef(false);

  const goToResults = useCallback(() => {
    finished.current = true;
    router.replace(resultsHref);
    router.refresh();
  }, [router, resultsHref]);

  const finish = useCallback(
    async (auto: boolean) => {
      if (finished.current) return;
      finished.current = true;
      setFinishing(true);
      setFinishError(null);
      try {
        await api.post(`/attempts/${attemptId}/submit/`);
        if (auto) toast.success("Time is up. Your answer sheet has been submitted.");
        goToResults();
      } catch (err) {
        if (isApiError(err) && (err.status === 404 || err.code === "attempt_closed")) {
          goToResults();
          return;
        }
        finished.current = false;
        setFinishing(false);
        setConfirming(false);
        setFinishError(
          auto
            ? "Time is up, but we could not reach the server. An answer sheet you already uploaded will still be marked. Check your connection and try again."
            : `Could not submit: ${errorMessage(err)}`,
        );
      }
    },
    [attemptId, goToResults, toast],
  );

  const left = remainingMs(deadline, offset, now);
  const phase = writtenPhase(writingEnds, offset, now);
  const shown = phase === "writing" && writingEnds ? remainingMs(writingEnds, offset, now) : left;

  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  useEffect(() => {
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (remainingMs(deadline, offset, t) <= 0 && !finished.current) void finishRef.current(true);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline, offset]);

  useEffect(() => {
    async function resync() {
      if (document.visibilityState !== "visible" || finished.current) return;
      try {
        const fresh = await api.get<Attempt>(`/attempts/${attemptId}/`);
        if (fresh.status !== "in_progress") {
          goToResults();
          return;
        }
        setOffset(clockOffset(fresh.server_time));
        setDeadline(fresh.deadline);
        setWritingEnds(fresh.writing_ends_at);
        setSheet(fresh.answer_sheet);
      } catch {
        // Keep the current estimate.
      }
    }
    document.addEventListener("visibilitychange", resync);
    return () => document.removeEventListener("visibilitychange", resync);
  }, [attemptId, goToResults]);

  const onSheet = useCallback((next: AnswerSheet | null) => setSheet(next), []);
  const onClosed = useCallback(() => {
    toast.error("Time is up, so the answer sheet was not accepted.");
    goToResults();
  }, [goToResults, toast]);

  const locked = finishing || left <= 0;
  const totalMarks = questions.reduce((sum, q) => sum + Number(q.marks), 0);

  return (
    <div className="flex flex-1 flex-col">
      <div className="sticky top-14 z-20 border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-navy">{initial.exam.title}</h1>
            <p className="text-xs text-muted">
              {phase === "writing" ? "Writing time" : "Upload time"} · submit by {formatDateTime(deadline)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <p
              role="timer"
              aria-label={`${phase === "writing" ? "Writing time" : "Time to upload"} left ${formatClock(shown)}`}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-lg font-semibold tabular-nums",
                phase === "upload" && left <= WARN_AT_MS ? "bg-danger-50 text-danger" : "bg-page text-navy",
              )}
            >
              <Clock className="h-4 w-4" aria-hidden="true" />
              {formatClock(shown)}
            </p>
            <Button size="sm" onClick={() => setConfirming(true)} disabled={locked}>
              Submit
            </Button>
          </div>
        </div>
        <p className="sr-only" aria-live="polite">
          {phase === "upload" && shown > 0 && writingEnds && remainingMs(writingEnds, offset, now) > -2000
            ? "Writing time is over. Scan and upload your answers now."
            : ""}
        </p>
      </div>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6">
        {finishError && (
          <Alert tone="danger">
            <span className="flex flex-wrap items-center justify-between gap-3">
              {finishError}
              <Button size="sm" variant="outline" onClick={() => void finish(left <= 0)}>
                Try again
              </Button>
            </span>
          </Alert>
        )}

        <Alert tone={phase === "upload" ? "warning" : "info"}>
          {phase === "writing"
            ? `Write your answers on paper and number each one. When the writing time ends you have ${initial.exam.upload_minutes} minutes to scan every page into one PDF and upload it. You can also upload early.`
            : "Writing time is over. Scan all your pages into one PDF and upload it before the clock reaches zero, then submit."}
        </Alert>

        <section aria-labelledby="written-questions" className="flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="written-questions" className="text-lg font-semibold text-navy">
              Questions
            </h2>
            <p className="text-sm text-muted">
              {questions.length} question{questions.length === 1 ? "" : "s"} · {formatMarks(String(totalMarks))} marks
            </p>
          </div>
          <ol className="flex flex-col gap-4">
            {questions.map((q, i) => (
              <li key={q.id} className="rounded-xl border border-line bg-white p-5 sm:p-6">
                <div className="mb-3 flex items-center justify-between gap-2 text-sm">
                  <span className="font-semibold uppercase tracking-wide text-muted">Question {i + 1}</span>
                  <span className="text-muted">
                    {formatMarks(q.marks)} mark{q.marks === "1.00" ? "" : "s"}
                  </span>
                </div>
                <RichText html={q.content.prompt} className="text-navy" />
                {q.content.image && (
                  // eslint-disable-next-line @next/next/no-img-element -- media is served from object storage with its own sizing
                  <img src={q.content.image.url} alt={q.content.image.alt} className="mt-4 max-h-80 rounded-lg border border-line" />
                )}
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="written-upload" className="rounded-xl border border-line bg-white p-5 sm:p-6">
          <h2 id="written-upload" className="mb-3 text-lg font-semibold text-navy">
            Your answer sheet
          </h2>
          <AnswerSheetUpload attemptId={attemptId} sheet={sheet} disabled={locked} onChange={onSheet} onClosed={onClosed} />
        </section>

        <div className="flex justify-end">
          <Button onClick={() => setConfirming(true)} disabled={locked}>
            Review and submit
          </Button>
        </div>
      </div>

      <Dialog
        open={confirming}
        onOpenChange={(open) => !finishing && setConfirming(open)}
        title="Submit your answer sheet?"
        description="You cannot upload a different PDF after submitting."
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={finishing}>
              Keep working
            </Button>
            <Button onClick={() => void finish(false)} disabled={finishing}>
              {finishing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Submit now
            </Button>
          </>
        }
      >
        {sheet ? (
          <p className="text-sm">
            {sheet.original_name || "Your PDF"} will be sent for marking
            {sheet.render_status === "ready" ? ` (${sheet.page_count} page${sheet.page_count === 1 ? "" : "s"}).` : "."}
          </p>
        ) : (
          <p className="text-sm text-danger">You have not uploaded an answer sheet. Submitting now scores zero.</p>
        )}
      </Dialog>
    </div>
  );
}
