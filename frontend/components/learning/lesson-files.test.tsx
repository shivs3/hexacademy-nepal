import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import type { LessonResource } from "@/types/learning";

import { LessonFiles } from "./lesson-files";

const pdf = (over: Partial<LessonResource> = {}): LessonResource => ({
  id: 7,
  title: "Week 1 notes",
  kind: "file",
  url: "",
  viewer: "pdf",
  status: "ready",
  pages: [1, 2, 3].map((number) => ({ number, width: 1600, height: 2263 })),
  ...over,
});

describe("LessonFiles", () => {
  beforeEach(() => localStorage.clear());

  it("shows one PDF page at a time and turns pages", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const page = () => screen.getByRole("img", { name: /Week 1 notes, page/ });
    expect(page()).toHaveAttribute("src", "/api/v1/lessons/3/resources/7/pages/1/");
    expect(screen.getAllByText("1")[0].parentElement).toHaveTextContent("Page 1 of 3");
    expect(screen.getAllByRole("button", { name: /previous/i })[0]).toBeDisabled();

    await userEvent.click(screen.getAllByRole("button", { name: /next/i })[0]);
    expect(page()).toHaveAttribute("src", "/api/v1/lessons/3/resources/7/pages/2/");

    fireEvent.keyDown(screen.getByLabelText(/Use the left and right arrow keys/), { key: "ArrowRight" });
    expect(page()).toHaveAttribute("src", "/api/v1/lessons/3/resources/7/pages/3/");
    expect(screen.getAllByRole("button", { name: /next/i })[0]).toBeDisabled();
  });

  it("offers no download and blocks the context menu", () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    const img = screen.getByRole("img", { name: /page 1/ });
    expect(img).toHaveAttribute("draggable", "false");
    expect(fireEvent.contextMenu(img)).toBe(false); // default prevented
  });

  it("says the file is being prepared while pages are rendered", () => {
    render(<LessonFiles lessonId={3} files={[pdf({ status: "pending", pages: [] })]} />);
    expect(screen.getByRole("status")).toHaveTextContent(/Preparing the pages/);
  });

  it("switches between several files", async () => {
    const code: LessonResource = { ...pdf({ id: 8, title: "Example code", viewer: "text", pages: [] }) };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("print('hi')", { headers: { "X-Truncated": "0" } })));
    render(<LessonFiles lessonId={3} files={[pdf(), code]} />);
    await userEvent.click(screen.getByRole("tab", { name: /Example code/ }));
    expect(await screen.findByText("print('hi')")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/v1/lessons/3/resources/8/view/", expect.objectContaining({ credentials: "same-origin" }));
    vi.unstubAllGlobals();
  });

  it("zooms, fits the whole page and resets with the zero key", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const box = () => screen.getByRole("img", { name: /page 1/ }).parentElement as HTMLElement;
    expect(box().style.width).toBe("100%");
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(box().style.width).toBe("125%");
    expect(screen.getByText("125%")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(box().style.width).toBe("75%");
    await userEvent.click(screen.getByRole("button", { name: /Fit whole page/ }));
    expect(screen.getByText("Fit page")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText(/arrow keys/), { key: "0" });
    expect(box().style.width).toBe("100%");
  });

  it("jumps to a typed page number and ignores numbers out of range", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const input = screen.getByRole("spinbutton", { name: "Go to page" });
    await userEvent.clear(input);
    await userEvent.type(input, "3{Enter}");
    expect(screen.getByRole("img", { name: /page 3/ })).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, "9{Enter}");
    expect(screen.getByRole("img", { name: /page 3/ })).toBeInTheDocument();
    expect(input).toHaveValue(3);
  });

  it("reopens at the page last read and offers to start over", async () => {
    const first = render(<LessonFiles lessonId={3} files={[pdf()]} />);
    await userEvent.click(screen.getAllByRole("button", { name: /next/i })[0]);
    first.unmount();

    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    expect(screen.getByRole("img", { name: /page 2/ })).toBeInTheDocument();
    expect(screen.getByText(/Continuing from page 2/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Start from page 1" }));
    expect(screen.getByRole("img", { name: /page 1/ })).toBeInTheDocument();
  });

  it("scrolls through every page continuously and remembers the choice", async () => {
    const first = render(<LessonFiles lessonId={3} files={[pdf()]} />);
    await userEvent.click(screen.getByRole("button", { name: "Scroll through all pages" }));
    expect(screen.getAllByRole("img", { name: /Week 1 notes, page/ })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Previous" })).not.toBeInTheDocument();
    first.unmount();

    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    expect(screen.getAllByRole("img", { name: /Week 1 notes, page/ })).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Show one page at a time" })).toBeInTheDocument();
  });

  it("switches the page tone", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const night = screen.getByRole("button", { name: /Night pages/ });
    expect(night).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(night);
    expect(night).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: /page 1/ }).style.filter).toContain("invert");
  });

  it("turns pages with a swipe", () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const pages = screen.getByTestId("pdf-pages");
    fireEvent.touchStart(pages, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchEnd(pages, { changedTouches: [{ clientX: 150, clientY: 110 }] });
    expect(screen.getByRole("img", { name: /page 2/ })).toBeInTheDocument();
    fireEvent.touchStart(pages, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(pages, { changedTouches: [{ clientX: 120, clientY: 300 }] }); // a scroll, not a swipe
    expect(screen.getByRole("img", { name: /page 2/ })).toBeInTheDocument();
  });

  it("opens a full-screen focus view and leaves it with Escape", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const reader = screen.getByLabelText(/arrow keys/);
    await userEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(reader).toHaveClass("fixed");
    fireEvent.keyDown(reader, { key: "Escape" });
    expect(await screen.findByRole("button", { name: "Full screen" })).toBeInTheDocument();
    expect(reader).not.toHaveClass("fixed");
  });

  it("hides the files while the window is in the background", async () => {
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    const reader = () => screen.getByLabelText(/arrow keys/).closest("[aria-hidden], .print\\:hidden") as HTMLElement;
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(screen.getByRole("status")).toHaveTextContent(/hidden while this window isn't in use/);
    expect(reader()).toHaveClass("invisible");
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(reader()).not.toHaveClass("invisible");
  });

  it("briefly hides the files on Print Screen and blocks printing", () => {
    vi.useFakeTimers();
    render(<LessonFiles lessonId={3} files={[pdf()]} />);
    fireEvent.keyUp(window, { key: "PrintScreen" });
    expect(screen.getByRole("status")).toHaveTextContent(/Screenshots of lesson files aren't allowed/);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    expect(fireEvent.keyDown(window, { key: "p", ctrlKey: true })).toBe(false); // print prevented
    expect(screen.getByRole("status")).toHaveTextContent(/can't be printed/);
    vi.useRealTimers();
  });
});
