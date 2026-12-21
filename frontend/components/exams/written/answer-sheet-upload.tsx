"use client";

import { FileUp, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { api } from "@/lib/api/client";
import { errorMessage, isApiError } from "@/lib/api/errors";
import { formatBytes, formatDateTime } from "@/lib/utils";
import type { AnswerSheet, Attempt } from "@/types/assessments";

import { SheetPages } from "./sheet-pages";

/** Matches the server limit (ASSESSMENTS_ANSWER_SHEET_MAX_MB); the server checks again. */
export const MAX_SHEET_MB = 25;
const POLL_MS = 3000;

/** Client-side pre-check so a wrong file fails fast. The server is the authority. */
export function sheetFileProblem(file: File): string | null {
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  if (!isPdf) return "Upload your answers as a single PDF file.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_SHEET_MB * 1024 * 1024) return `Answer sheets must be at most ${MAX_SHEET_MB} MB.`;
  return null;
}

type Props = {
  attemptId: number;
  sheet: AnswerSheet | null;
  disabled?: boolean;
  onChange: (sheet: AnswerSheet | null) => void;
  /** The attempt ended on the server (time up): the parent moves on to the result. */
  onClosed: () => void;
};

export function AnswerSheetUpload({ attemptId, sheet, disabled, onChange, onClosed }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = sheet?.render_status === "pending";

  // While the worker prepares the pages, check back every few seconds.
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const fresh = await api.get<AnswerSheet | null>(`/attempts/${attemptId}/answer-sheet/`);
        if (!stopped && fresh && fresh.render_status !== "pending") onChange(fresh);
      } catch {
        // Keep showing "preparing"; the next tick tries again.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [attemptId, pending, onChange]);

  async function upload(file: File) {
    setError(null);
    const problem = sheetFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    const body = new FormData();
    body.append("file", file);
    setUploading(true);
    try {
      const attempt = await api.put<Attempt>(`/attempts/${attemptId}/answer-sheet/`, body);
      onChange(attempt.answer_sheet);
    } catch (err) {
      if (isApiError(err) && err.code === "attempt_closed") onClosed();
      else setError(errorMessage(err));
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }

  const saved = sheet ? sheet.size_bytes - sheet.optimized_bytes : 0;

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        id={`sheet-${attemptId}`}
        disabled={disabled || uploading}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
        }}
      />

      {sheet ? (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line bg-page p-4">
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium text-navy">{sheet.original_name || "answers.pdf"}</p>
            <p className="text-muted">
              {formatBytes(sheet.size_bytes)} · uploaded {formatDateTime(sheet.uploaded_at)}
            </p>
            {sheet.render_status === "ready" && (
              <p className="text-muted">
                {sheet.page_count} page{sheet.page_count === 1 ? "" : "s"}, optimised to {formatBytes(sheet.optimized_bytes)}
                {saved > 0 && ` (${formatBytes(saved)} smaller)`}
              </p>
            )}
            {pending && (
              <p className="flex items-center gap-1 text-muted" aria-live="polite">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Preparing your pages…
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => input.current?.click()} disabled={disabled || uploading}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            Replace PDF
          </Button>
        </div>
      ) : (
        <label
          htmlFor={`sheet-${attemptId}`}
          className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line bg-page p-8 text-center hover:border-teal has-[:disabled]:cursor-not-allowed"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files?.[0];
            if (file && !disabled && !uploading) void upload(file);
          }}
        >
          {uploading ? <Loader2 className="h-8 w-8 animate-spin text-teal" aria-hidden="true" /> : <FileUp className="h-8 w-8 text-teal" aria-hidden="true" />}
          <span className="font-medium text-navy">{uploading ? "Uploading…" : "Choose your answer PDF"}</span>
          <span className="text-sm text-muted">One PDF with all your pages, at most {MAX_SHEET_MB} MB. You can replace it until time is up.</span>
        </label>
      )}

      {uploading && sheet && (
        <p className="flex items-center gap-1 text-sm text-muted" aria-live="polite">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Uploading the new PDF…
        </p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {sheet?.render_status === "failed" && (
        <Alert tone="warning">
          {sheet.render_error || "We could not prepare the pages of this PDF."} Your file was received; you can upload a clearer copy if you have time.
        </Alert>
      )}
      {sheet?.render_status === "ready" && (
        <details className="rounded-lg border border-line bg-white p-3">
          <summary className="cursor-pointer text-sm font-medium text-teal-700">Check your pages ({sheet.page_count})</summary>
          <SheetPages sheet={sheet} pagesUrl={`/api/v1/attempts/${attemptId}/answer-sheet/pages/`} className="mt-3" />
        </details>
      )}
    </div>
  );
}
