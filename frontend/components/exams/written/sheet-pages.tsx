"use client";

import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AnswerSheet } from "@/types/assessments";

/**
 * The optimised page images of an answer sheet. `pagesUrl` is the pages
 * endpoint ending in "/pages/"; the upload time is added so a replaced sheet
 * is never shown from the browser cache.
 */
export function SheetPages({
  sheet,
  pagesUrl,
  layout = "stack",
  className,
}: {
  sheet: AnswerSheet;
  pagesUrl: string;
  /** "stack" lists every page; "single" shows one page with paging and zoom (for marking). */
  layout?: "stack" | "single";
  className?: string;
}) {
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState(1);
  const pages = sheet.pages;
  if (pages.length === 0) return null;
  const src = (n: number) => `${pagesUrl}${n}/?v=${encodeURIComponent(sheet.uploaded_at)}`;

  if (layout === "stack") {
    return (
      <ol className={cn("flex flex-col gap-4", className)}>
        {pages.map((p) => (
          <li key={p.number} className="overflow-hidden rounded-lg border border-line bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element -- private, already optimised page images */}
            <img
              src={src(p.number)}
              alt={`Answer sheet page ${p.number} of ${pages.length}`}
              width={p.width}
              height={p.height}
              loading="lazy"
              className="h-auto w-full"
            />
          </li>
        ))}
      </ol>
    );
  }

  const page = pages[Math.min(current, pages.length - 1)];
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setCurrent((c) => Math.max(0, c - 1))} disabled={current === 0} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <label className="flex items-center gap-1 text-sm text-muted">
            Page
            <select
              value={current}
              onChange={(e) => setCurrent(Number(e.target.value))}
              className="h-8 rounded-md border border-line bg-white px-1 text-sm text-body"
            >
              {pages.map((p, i) => (
                <option key={p.number} value={i}>
                  {p.number}
                </option>
              ))}
            </select>
            of {pages.length}
          </label>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrent((c) => Math.min(pages.length - 1, c + 1))}
            disabled={current >= pages.length - 1}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} disabled={zoom <= 0.5} aria-label="Zoom out">
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="w-12 text-center text-sm tabular-nums text-muted">{Math.round(zoom * 100)}%</span>
          <Button variant="outline" size="sm" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} disabled={zoom >= 3} aria-label="Zoom in">
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="max-h-[75vh] overflow-auto rounded-lg border border-line bg-page">
        {/* eslint-disable-next-line @next/next/no-img-element -- private, already optimised page images */}
        <img
          key={page.number}
          src={src(page.number)}
          alt={`Answer sheet page ${page.number} of ${pages.length}`}
          width={page.width}
          height={page.height}
          style={{ width: `${zoom * 100}%`, maxWidth: "none" }}
          className="mx-auto h-auto"
        />
      </div>
    </div>
  );
}
