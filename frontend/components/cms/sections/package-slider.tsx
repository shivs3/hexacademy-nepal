"use client";

import { ChevronLeft, ChevronRight, Package as PackageIcon, Pause, Play } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { MediaImage } from "@/components/cms/media-image";
import { PackageItemList, PackagePrice, packageContents } from "@/components/commerce/package-card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SectionDataMap } from "@/types/cms";

import { type HeadingLevel, SectionContainer, SectionHeading } from "./shared";

function usePrefersReducedMotion(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true, // on the server, assume reduced motion so nothing moves before hydration
  );
}

/**
 * The home page carousel of offer packages. It follows the WAI-ARIA carousel pattern:
 * previous/next buttons, a slide picker, and a pause control. Autoplay stops while the
 * pointer or keyboard focus is inside, after the visitor picks a slide, and entirely
 * when the visitor asks for reduced motion.
 */
export function PackageSliderSection({ data, level = "h2" }: { data: SectionDataMap["package_slider"]; level?: HeadingLevel }) {
  const slides = data.packages;
  const [index, setIndex] = React.useState(0);
  const [paused, setPaused] = React.useState(false);
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const baseId = React.useId();

  const count = slides.length;
  const current = count ? Math.min(index, count - 1) : 0;
  const rotating = data.autoplay && count > 1 && !paused && !reducedMotion;
  const running = rotating && !hovered && !focused;
  const intervalMs = Math.min(20, Math.max(3, data.interval || 6)) * 1000;

  React.useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => setIndex((i) => (i + 1) % count), intervalMs);
    return () => window.clearTimeout(timer);
  }, [running, current, count, intervalMs]);

  if (count === 0) return null;

  const go = (next: number) => setIndex((next + count) % count);
  const pick = (next: number) => {
    setPaused(true); // a visitor who chooses a slide wants it to stay
    go(next);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      pick(current + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      pick(current - 1);
    }
  };

  const slide = slides[current];
  const H = level === "h1" ? "h2" : "h3";

  return (
    <SectionContainer>
      <SectionHeading heading={data.heading} intro={data.intro} level={level} />
      <div
        role="region"
        aria-roledescription="carousel"
        aria-label={data.heading || "Offer packages"}
        className="relative"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
        }}
        onKeyDown={onKeyDown}
      >
        <div aria-live={running ? "off" : "polite"}>
          <div
            key={slide.id}
            id={`${baseId}-slide`}
            role="group"
            aria-roledescription="slide"
            aria-label={`${current + 1} of ${count}`}
            className={cn(
              "grid overflow-hidden rounded-[var(--radius-card)] bg-navy text-white md:grid-cols-[1.1fr_1fr]",
              !reducedMotion && "motion-safe:animate-[fade-in_300ms_ease-out]",
            )}
          >
            <div className="relative min-h-56 bg-navy-900 md:order-2">
              {slide.image ? (
                <MediaImage image={slide.image} alt="" className="absolute inset-0 h-full object-cover" sizes="(min-width: 768px) 50vw, 100vw" />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-navy to-teal-700" aria-hidden="true">
                  <PackageIcon className="h-16 w-16 text-white/60" />
                </div>
              )}
            </div>
            <div className="flex flex-col gap-4 p-6 sm:p-10">
              <div className="flex flex-wrap items-center gap-2">
                {slide.badge && <span className="rounded-full bg-mint px-3 py-1 text-xs font-semibold text-navy">{slide.badge}</span>}
                <span className="text-xs font-semibold uppercase tracking-wide text-white/75">{packageContents(slide)}</span>
              </div>
              <H className="text-2xl font-bold leading-tight text-white sm:text-3xl">{slide.title}</H>
              {slide.summary && <p className="text-white/80">{slide.summary}</p>}
              <PackageItemList pkg={slide} inverted limit={5} />
              <PackagePrice pkg={slide} size="lg" inverted />
              <div className="mt-auto flex flex-wrap gap-3 pt-2">
                <Link href={`/checkout?package=${encodeURIComponent(slide.slug)}`} className={cn(buttonVariants({ size: "lg" }), "bg-white text-navy hover:bg-white/90")}>
                  Get this package
                </Link>
                <Link
                  href={`/packages/${slide.slug}`}
                  className={cn(buttonVariants({ variant: "outline", size: "lg" }), "border-white/40 bg-transparent text-white hover:bg-white/10")}
                >
                  See what&rsquo;s included
                </Link>
              </div>
            </div>
          </div>
        </div>

        {count > 1 && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {data.autoplay && !reducedMotion && (
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-teal"
                aria-label={rotating ? "Stop automatic slide show" : "Start automatic slide show"}
              >
                {rotating ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => pick(current - 1)}
              aria-controls={`${baseId}-slide`}
              aria-label="Previous package"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-teal"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-1" role="group" aria-label="Choose a package">
              {slides.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => pick(i)}
                  aria-label={`${s.title} (${i + 1} of ${count})`}
                  aria-current={i === current ? "true" : undefined}
                  className="flex h-8 w-8 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-teal"
                >
                  <span className={cn("block h-2.5 rounded-full transition-all", i === current ? "w-6 bg-teal" : "w-2.5 bg-line")} />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => pick(current + 1)}
              aria-controls={`${baseId}-slide`}
              aria-label="Next package"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-teal"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}
        <p className="mt-4 text-center text-sm">
          <Link href="/packages" className="font-medium text-teal-700 hover:underline">
            All packages
          </Link>
        </p>
      </div>
    </SectionContainer>
  );
}
