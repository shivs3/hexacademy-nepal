import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SectionDataMap } from "@/types/cms";
import type { PackageCard } from "@/types/packages";

import { PackageSliderSection } from "./package-slider";

function pkg(id: number, extra: Partial<PackageCard> = {}): PackageCard {
  return {
    id,
    slug: `pack-${id}`,
    title: `Pack ${id}`,
    summary: `Summary ${id}`,
    badge: "",
    image: null,
    currency: "NPR",
    price: "2500.00",
    current_price: "2500.00",
    offer_ends_at: null,
    separate_value: null,
    course_count: 1,
    exam_count: 1,
    courses: [{ slug: `course-${id}`, title: `Course ${id}` }],
    exams: [{ slug: `exam-${id}`, title: `Exam ${id}` }],
    ...extra,
  };
}

function data(packages: PackageCard[], extra: Partial<SectionDataMap["package_slider"]> = {}): SectionDataMap["package_slider"] {
  return { heading: "Offer packages", intro: "", source: "slider", autoplay: true, interval: 5, packages, ...extra };
}

let reduced = false;

beforeEach(() => {
  reduced = false;
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("reduce") ? reduced : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PackageSliderSection", () => {
  it("renders nothing without packages", () => {
    const { container } = render(<PackageSliderSection data={data([])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the offer, its contents and links to checkout", () => {
    render(<PackageSliderSection data={data([pkg(1, { current_price: "1999.00", separate_value: "3000.00", badge: "New year" })])} />);
    expect(screen.getByText("Pack 1")).toBeInTheDocument();
    expect(screen.getByText("New year")).toBeInTheDocument();
    expect(screen.getByText("Course 1")).toBeInTheDocument();
    expect(screen.getByText(/if bought separately/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Get this package" })).toHaveAttribute("href", "/checkout?package=pack-1");
    // One slide: no carousel controls.
    expect(screen.queryByRole("button", { name: "Next package" })).not.toBeInTheDocument();
  });

  it("moves with next, previous, the slide picker and arrow keys", () => {
    render(<PackageSliderSection data={data([pkg(1), pkg(2), pkg(3)])} />);
    expect(screen.getByText("Pack 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next package" }));
    expect(screen.getByText("Pack 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous package" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous package" }));
    expect(screen.getByText("Pack 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pack 2 \(2 of 3\)/ }));
    expect(screen.getByRole("button", { name: /Pack 2 \(2 of 3\)/ })).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(screen.getByRole("region", { name: "Offer packages" }), { key: "ArrowRight" });
    expect(screen.getByText("Pack 3")).toBeInTheDocument();
  });

  it("advances on its own and stops when paused", () => {
    render(<PackageSliderSection data={data([pkg(1), pkg(2)])} />);
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByText("Pack 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop automatic slide show" }));
    act(() => vi.advanceTimersByTime(20000));
    expect(screen.getByText("Pack 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start automatic slide show" })).toBeInTheDocument();
  });

  it("never moves on its own under reduced motion", () => {
    reduced = true;
    render(<PackageSliderSection data={data([pkg(1), pkg(2)])} />);
    act(() => vi.advanceTimersByTime(30000));
    expect(screen.getByText("Pack 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /automatic slide show/ })).not.toBeInTheDocument();
  });
});
