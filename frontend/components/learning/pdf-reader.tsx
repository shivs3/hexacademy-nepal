"use client";

import {
  ArrowLeftRight,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  ScrollText,
  Sun,
  SunDim,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";
import type { LessonResource } from "@/types/learning";

/**
 * Reads a lesson PDF from page images the server prepared (the original PDF never reaches the
 * browser, ADR-055). Reading aids: zoom and fit-to-page, one page at a time or continuous
 * scrolling, page jump, light / sepia / night page tones, full screen, swipe on touch screens,
 * and it reopens at the page the learner last read (remembered in this browser only).
 */

const POLL_MS = 6000;
const MAX_POLLS = 50; // about five minutes, then the learner can reload
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const SWIPE_PX = 60;
const PREFS_KEY = "hexa:pdf-reader";

type Mode = "page" | "scroll";
type Tone = "light" | "sepia" | "night";
type Fit = "width" | "page";
type Prefs = { mode: Mode; tone: Tone; fit: Fit };

const TONES: { value: Tone; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light pages", icon: Sun },
  { value: "sepia", label: "Sepia pages (softer on the eyes)", icon: SunDim },
  { value: "night", label: "Night pages (dark background)", icon: Moon },
];
const TONE_FILTER: Record<Tone, string | undefined> = {
  light: undefined,
  sepia: "sepia(0.45) contrast(0.95) brightness(0.98)",
  night: "invert(0.92) hue-rotate(180deg) contrast(0.9)",
};
const TONE_BACKGROUND: Record<Tone, string> = { light: "bg-page", sepia: "bg-[#efe6d2]", night: "bg-[#14181d]" };

export const noSave = {
  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  onDragStart: (e: React.DragEvent) => e.preventDefault(),
};

function read<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or storage blocked: the reader still works, it just won't remember.
  }
}

export function PdfPageViewer({ lessonId, file }: { lessonId: number; file: LessonResource }) {
  const router = useRouter();
  const pages = file.pages;
  const total = pages.length;
  const lastPageKey = `${PREFS_KEY}:page:${file.id}`;

  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<Mode>("page");
  const [tone, setTone] = useState<Tone>("light");
  const [fit, setFit] = useState<Fit>("width");
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState(false);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const [polls, setPolls] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const scrollTarget = useRef<number | null>(null);
  const restored = useRef(false);

  // While the server prepares the pages, look again every few seconds.
  const preparing = file.status === "pending";
  useEffect(() => {
    if (!preparing || polls >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      setPolls((n) => n + 1);
      router.refresh();
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [preparing, polls, router]);

  // Restore reading preferences and the last page read, once the pages exist.
  useEffect(() => {
    if (restored.current || total === 0) return;
    restored.current = true;
    const prefs = read<Partial<Prefs>>(PREFS_KEY);
    /* eslint-disable react-hooks/set-state-in-effect -- browser storage is only readable after mount */
    if (prefs?.mode === "page" || prefs?.mode === "scroll") setMode(prefs.mode);
    if (prefs?.tone && prefs.tone in TONE_FILTER) setTone(prefs.tone);
    if (prefs?.fit === "width" || prefs?.fit === "page") setFit(prefs.fit);
    const last = read<number>(lastPageKey);
    if (typeof last === "number" && last > 1 && last <= total) {
      setIndex(last - 1);
      setResumedAt(last);
      scrollTarget.current = last - 1;
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [total, lastPageKey]);

  useEffect(() => {
    if (restored.current) write(PREFS_KEY, { mode, tone, fit });
  }, [mode, tone, fit]);

  const current = Math.min(index, Math.max(total - 1, 0));
  useEffect(() => {
    if (restored.current && total > 0) write(lastPageKey, current + 1);
  }, [current, total, lastPageKey]);

  // In continuous mode, bring a requested page into view after the layout settles.
  useEffect(() => {
    if (mode !== "scroll" || scrollTarget.current === null) return;
    const el = pageRefs.current[scrollTarget.current];
    scrollTarget.current = null;
    el?.scrollIntoView?.({ block: "start" });
  });

  const goTo = useCallback(
    (target: number) => {
      const next = Math.max(0, Math.min(total - 1, target));
      setIndex(next);
      setResumedAt(null);
      if (mode === "scroll") scrollTarget.current = next;
    },
    [total, mode],
  );

  const changeZoom = useCallback((direction: 1 | -1) => {
    setFit("width");
    setZoom((z) => {
      const i = ZOOMS.findIndex((level) => level >= z - 0.001);
      return ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i === -1 ? ZOOMS.length - 1 : i) + direction))];
    });
  }, []);

  // Full screen where the browser allows it; otherwise (for example iPhone Safari) a focus view.
  const toggleFocus = useCallback(async () => {
    if (focus) {
      if (document.fullscreenElement) await document.exitFullscreen?.().catch(() => {});
      setFocus(false);
      return;
    }
    scrollTarget.current = current;
    setFocus(true);
    try {
      await rootRef.current?.requestFullscreen?.();
    } catch {
      // The focus view alone is fine.
    }
  }, [focus, current]);

  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFocus(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Track which page is on screen while scrolling continuously.
  const frame = useRef(0);
  const onScroll = () => {
    if (mode !== "scroll") return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      let visible = 0;
      pageRefs.current.forEach((el, i) => {
        if (el && el.getBoundingClientRect().top <= line) visible = i;
      });
      setIndex(visible);
    });
  };

  // Swipe left / right to turn pages, only when the page isn't zoomed past the screen width.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swipe = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      touch.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const start = touch.current;
      const t = e.changedTouches[0];
      touch.current = null;
      if (!start || !t || mode !== "page" || zoom > 1) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) goTo(current + (dx < 0 ? 1 : -1));
    },
  };

  if (file.status === "failed") {
    return (
      <Alert tone="danger" title="This file can't be shown right now">
        The pages could not be prepared. Your instructor has been shown the problem; please check back later.
      </Alert>
    );
  }
  const page = pages[current];
  if (preparing || !page) {
    return (
      <div className="flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-page p-6 text-sm text-muted" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {polls >= MAX_POLLS ? "This file is still being prepared. Reload the page in a few minutes." : "Preparing the pages… this can take a minute."}
      </div>
    );
  }

  const src = (n: number) => `/api/v1/lessons/${lessonId}/resources/${file.id}/pages/${n}/`;
  // Fit page: as wide as fits the screen height (minus the toolbars), never wider than the reader.
  const pageWidth = (p: { width: number; height: number }) =>
    fit === "page" ? `min(100%, calc((100dvh - ${focus ? "4.5rem" : "11rem"}) * ${p.width} / ${p.height}))` : `${zoom * 100}%`;

  function onKeyDown(e: React.KeyboardEvent) {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const keys: Record<string, () => void> = {
      ArrowRight: () => goTo(current + 1),
      ArrowLeft: () => goTo(current - 1),
      Home: () => goTo(0),
      End: () => goTo(total - 1),
      "+": () => changeZoom(1),
      "=": () => changeZoom(1),
      "-": () => changeZoom(-1),
      "0": () => {
        setFit("width");
        setZoom(1);
      },
      f: () => void toggleFocus(),
      Escape: () => focus && void toggleFocus(),
    };
    if (mode === "page") {
      keys.PageDown = keys.ArrowRight;
      keys.PageUp = keys.ArrowLeft;
    }
    const action = keys[e.key];
    if (action && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      action();
    }
  }

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex flex-col border border-line bg-white",
        focus ? "fixed inset-0 z-50 h-dvh w-screen" : "rounded-[var(--radius-card)]",
      )}
      tabIndex={0}
      aria-label={`${file.title}, page ${page.number} of ${total}. Use the left and right arrow keys to turn pages, plus and minus to zoom, F for full screen.`}
      onKeyDown={onKeyDown}
    >
      <Toolbar
        number={page.number}
        total={total}
        onGo={(n) => goTo(n - 1)}
        zoomLabel={fit === "page" ? "Fit page" : `${Math.round(zoom * 100)}%`}
        canZoomOut={fit === "page" || zoom > ZOOMS[0]}
        canZoomIn={fit === "page" || zoom < ZOOMS[ZOOMS.length - 1]}
        onZoom={changeZoom}
        fit={fit}
        onFit={() => {
          setFit(fit === "page" ? "width" : "page");
          setZoom(1);
        }}
        mode={mode}
        onMode={() => {
          scrollTarget.current = current;
          setMode(mode === "page" ? "scroll" : "page");
        }}
        tone={tone}
        onTone={setTone}
        focus={focus}
        onFocus={() => void toggleFocus()}
      />
      {resumedAt && (
        <p className="flex flex-wrap items-center gap-x-2 border-t border-line bg-teal-50 px-3 py-1.5 text-sm text-teal-800">
          Continuing from page {resumedAt}, where you left off.
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => goTo(0)}>
            Start from page 1
          </button>
        </p>
      )}
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        className={cn(
          "select-none border-y border-line",
          TONE_BACKGROUND[tone],
          focus ? "min-h-0 flex-1 overflow-auto" : mode === "scroll" ? "max-h-[85vh] overflow-auto" : "overflow-x-auto",
        )}
        data-testid="pdf-pages"
        {...swipe}
      >
        {mode === "page" ? (
          <PageImage
            key={page.number}
            src={src(page.number)}
            page={page}
            alt={`${file.title}, page ${page.number}`}
            width={pageWidth(page)}
            filter={TONE_FILTER[tone]}
            prefetch={page.number < total ? src(page.number + 1) : undefined}
          />
        ) : (
          <div className="flex flex-col gap-3 py-3">
            {pages.map((p, i) => (
              <div
                key={p.number}
                ref={(el) => {
                  pageRefs.current[i] = el;
                }}
                className="scroll-mt-3"
              >
                <PageImage
                  src={src(p.number)}
                  page={p}
                  alt={`${file.title}, page ${p.number}`}
                  width={pageWidth(p)}
                  filter={TONE_FILTER[tone]}
                  lazy={Math.abs(i - current) > 1}
                />
              </div>
            ))}
          </div>
        )}
      </div>
      {mode === "page" && (
        <Pager number={page.number} total={total} onPrevious={() => goTo(current - 1)} onNext={() => goTo(current + 1)} />
      )}
    </div>
  );
}

function PageImage({
  src,
  page,
  alt,
  width,
  filter,
  prefetch,
  lazy = false,
}: {
  src: string;
  page: { number: number; width: number; height: number };
  alt: string;
  width: string;
  filter?: string;
  prefetch?: string;
  lazy?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Fetch the next page ahead so "Next" feels instant.
  useEffect(() => {
    if (!prefetch || !loaded) return;
    const img = new window.Image();
    img.src = prefetch;
  }, [prefetch, loaded]);

  return (
    <div
      className="relative mx-auto max-w-none bg-white shadow-sm"
      style={{ width, aspectRatio: `${page.width} / ${page.height}` }}
    >
      {!loaded && !failed && (
        <div className="absolute inset-0 flex items-center justify-center text-muted" aria-hidden="true">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      )}
      {failed ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted">
          This page could not be loaded.
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- private, per-learner image; next/image would cache it
        <img
          key={attempt}
          src={attempt ? `${src}?retry=${attempt}` : src}
          alt={alt}
          width={page.width}
          height={page.height}
          loading={lazy ? "lazy" : undefined}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className="pointer-events-none h-full w-full object-contain [-webkit-touch-callout:none]"
          style={filter ? { filter } : undefined}
          {...noSave}
        />
      )}
      {/* A transparent layer over the page catches right-clicks and long-presses. */}
      <div className="absolute inset-0" {...noSave} />
    </div>
  );
}

function IconButton({ label, pressed, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; pressed?: boolean }) {
  return (
    <Button
      size="icon"
      variant="ghost"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cn("h-8 w-8", pressed && "bg-teal-50 text-teal-800")}
      {...props}
    />
  );
}

function Toolbar(props: {
  number: number;
  total: number;
  onGo: (n: number) => void;
  zoomLabel: string;
  canZoomOut: boolean;
  canZoomIn: boolean;
  onZoom: (direction: 1 | -1) => void;
  fit: Fit;
  onFit: () => void;
  mode: Mode;
  onMode: () => void;
  tone: Tone;
  onTone: (tone: Tone) => void;
  focus: boolean;
  onFocus: () => void;
}) {
  const { number, total } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const submit = () => {
    const n = Number(draft);
    if (draft !== null && Number.isInteger(n) && n >= 1 && n <= total) props.onGo(n);
    setDraft(null);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2 py-1.5" role="toolbar" aria-label="Reading options">
      <div className="flex items-center gap-1">
        <IconButton label="Previous page" onClick={() => props.onGo(number - 1)} disabled={number <= 1}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <label className="flex items-center gap-1.5 text-sm text-muted">
          <span className="sr-only">Go to page</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={total}
            value={draft ?? number}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={submit}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              if (e.key === "Escape") setDraft(null);
            }}
            className="h-8 w-14 rounded-[var(--radius-control)] border border-line bg-white px-1.5 text-center text-sm font-medium text-navy [appearance:textfield] focus-visible:outline-2 focus-visible:outline-teal [&::-webkit-inner-spin-button]:appearance-none"
          />
          <span aria-hidden="true">/ {total}</span>
        </label>
        <IconButton label="Next page" onClick={() => props.onGo(number + 1)} disabled={number >= total}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <IconButton label="Zoom out" onClick={() => props.onZoom(-1)} disabled={!props.canZoomOut}>
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <span className="min-w-[4.25rem] text-center text-sm tabular-nums text-navy" aria-live="polite">
          {props.zoomLabel}
        </span>
        <IconButton label="Zoom in" onClick={() => props.onZoom(1)} disabled={!props.canZoomIn}>
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </IconButton>
        <IconButton label={props.fit === "page" ? "Fit to width" : "Fit whole page on screen"} onClick={props.onFit}>
          {props.fit === "page" ? <ArrowLeftRight className="h-4 w-4" aria-hidden="true" /> : <ArrowUpDown className="h-4 w-4" aria-hidden="true" />}
        </IconButton>

        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <IconButton
          label={props.mode === "page" ? "Scroll through all pages" : "Show one page at a time"}
          onClick={props.onMode}
        >
          {props.mode === "page" ? <ScrollText className="h-4 w-4" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}
        </IconButton>
        {TONES.map(({ value, label, icon: Icon }) => (
          <IconButton key={value} label={label} pressed={props.tone === value} onClick={() => props.onTone(value)}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        ))}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <IconButton label={props.focus ? "Exit full screen" : "Full screen"} onClick={props.onFocus}>
          {props.focus ? <Minimize2 className="h-4 w-4" aria-hidden="true" /> : <Maximize2 className="h-4 w-4" aria-hidden="true" />}
        </IconButton>
      </div>
    </div>
  );
}

function Pager({ number, total, onPrevious, onNext }: { number: number; total: number; onPrevious: () => void; onNext: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2">
      <Button size="sm" variant="outline" onClick={onPrevious} disabled={number <= 1}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        Previous
      </Button>
      <p className="text-sm text-muted" aria-live="polite">
        Page <span className="font-medium text-navy">{number}</span> of {total}
      </p>
      <Button size="sm" variant="outline" onClick={onNext} disabled={number >= total}>
        Next
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
