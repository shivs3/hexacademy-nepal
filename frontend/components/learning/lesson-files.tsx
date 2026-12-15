"use client";

import { EyeOff, FileText, Image as ImageIcon, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";
import type { LessonResource } from "@/types/learning";

import { noSave, PdfPageViewer } from "./pdf-reader";
import { type GuardReason, useScreenGuard } from "./screen-guard";

const GUARD_MESSAGE: Record<Exclude<GuardReason, null>, string> = {
  away: "Lesson files are hidden while this window isn't in use.",
  capture: "Screenshots of lesson files aren't allowed.",
  print: "Lesson files can't be printed.",
};

/**
 * Lesson files are read in the page: PDFs in a reader built on page images the
 * server prepared (see pdf-reader.tsx), images and text inline. There is no download link, and
 * the original PDF never reaches the browser. This stops casual saving, not
 * screenshots.
 */

function base(lessonId: number, resourceId: number) {
  return `/api/v1/lessons/${lessonId}/resources/${resourceId}`;
}

export function LessonFiles({ lessonId, files }: { lessonId: number; files: LessonResource[] }) {
  const [activeId, setActiveId] = useState(files[0]?.id);
  const active = files.find((f) => f.id === activeId) ?? files[0];
  const guard = useScreenGuard();
  if (!active) return null;

  return (
    <div className="relative mt-3">
      <p className="hidden text-sm text-muted print:block">Lesson files can&apos;t be printed.</p>
      <div className={cn("print:hidden", guard.reason && "invisible")} aria-hidden={guard.reason ? true : undefined}>
        {files.length > 1 && (
          <div role="tablist" aria-label="Lesson files" className="mb-4 flex flex-wrap gap-2">
            {files.map((file) => {
              const Icon = file.viewer === "image" ? ImageIcon : FileText;
              const selected = file.id === active.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveId(file.id)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-[var(--radius-control)] border px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal",
                    selected ? "border-teal-700 bg-teal-50 text-teal-800" : "border-line bg-white text-navy hover:bg-teal-50",
                  )}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {file.title}
                </button>
              );
            })}
          </div>
        )}
        {files.length === 1 && <p className="mb-3 text-sm font-medium text-navy">{active.title}</p>}
        <div role={files.length > 1 ? "tabpanel" : undefined}>
          {active.viewer === "pdf" && <PdfPageViewer key={active.id} lessonId={lessonId} file={active} />}
          {active.viewer === "image" && <ImageViewer key={active.id} lessonId={lessonId} file={active} />}
          {active.viewer === "text" && <TextViewer key={active.id} lessonId={lessonId} file={active} />}
        </div>
      </div>
      {guard.reason && (
        <div className="absolute inset-0 flex items-start justify-center rounded-[var(--radius-card)] border border-line bg-page p-6 print:hidden">
          <div className="sticky top-24 flex max-w-sm flex-col items-center gap-3 text-center text-sm text-ink" role="status">
            <EyeOff className="h-6 w-6 text-teal-700" aria-hidden="true" />
            {GUARD_MESSAGE[guard.reason]}
            {guard.reason === "away" && (
              <button type="button" onClick={guard.resume} className="font-medium text-teal-700 underline underline-offset-2">
                Keep reading
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ImageViewer({ lessonId, file }: { lessonId: number; file: LessonResource }) {
  return (
    <div className="relative select-none overflow-hidden rounded-[var(--radius-card)] border border-line bg-page">
      {/* eslint-disable-next-line @next/next/no-img-element -- private, per-learner image */}
      <img
        src={`${base(lessonId, file.id)}/view/`}
        alt={file.title}
        draggable={false}
        className="pointer-events-none mx-auto max-h-[80vh] w-auto max-w-full [-webkit-touch-callout:none]"
        {...noSave}
      />
      <div className="absolute inset-0" {...noSave} />
    </div>
  );
}

type TextState = { status: "loading" } | { status: "error" } | { status: "ready"; text: string; truncated: boolean };

export function TextViewer({ lessonId, file }: { lessonId: number; file: LessonResource }) {
  const [state, setState] = useState<TextState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${base(lessonId, file.id)}/view/`, { credentials: "same-origin", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        setState({ status: "ready", text: await res.text(), truncated: res.headers.get("X-Truncated") === "1" });
      })
      .catch((err: unknown) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [lessonId, file.id]);

  if (state.status === "loading") {
    return (
      <div className="flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-page p-6 text-sm text-muted" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading…
      </div>
    );
  }
  if (state.status === "error") {
    return <Alert tone="danger" title="This file could not be loaded">Reload the page to try again.</Alert>;
  }
  return (
    <div>
      <pre className="max-h-[70vh] overflow-auto rounded-[var(--radius-card)] border border-line bg-navy p-4 font-mono text-sm leading-relaxed text-white">
        <code>{state.text}</code>
      </pre>
      {state.truncated && <p className="mt-2 text-xs text-muted">Only the first part of this file is shown.</p>}
    </div>
  );
}
