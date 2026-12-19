import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { listHref, pageNumber, pageWindow, Pagination } from "./pagination";

describe("pageWindow", () => {
  it("shows every page when there are few", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(2, 4)).toEqual([1, 2, 3, 4]);
  });
  it("keeps first, last and neighbours with gaps", () => {
    expect(pageWindow(1, 10)).toEqual([1, 2, null, 10]);
    expect(pageWindow(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
    expect(pageWindow(10, 10)).toEqual([1, null, 9, 10]);
    expect(pageWindow(3, 10)).toEqual([1, 2, 3, 4, null, 10]); // a one-page gap shows the page, not "…"
  });
});

describe("listHref and pageNumber", () => {
  it("drops empty values and page 1, keeps filters", () => {
    expect(listHref("/dashboard/exams", { search: "nrb", state: undefined, page: "1" })).toBe("/dashboard/exams?search=nrb");
    expect(listHref("/dashboard/exams", { scope: "all", page: "3", apage: "1" })).toBe("/dashboard/exams?scope=all&page=3");
    expect(listHref("/dashboard/courses", {})).toBe("/dashboard/courses");
  });
  it("falls back to page 1 for bad input", () => {
    expect(pageNumber(undefined)).toBe(1);
    expect(pageNumber("abc")).toBe(1);
    expect(pageNumber("-2")).toBe(1);
    expect(pageNumber("4")).toBe(4);
  });
});

describe("Pagination", () => {
  it("renders nothing for a single page", () => {
    const { container } = render(<Pagination page={1} totalPages={1} hrefFor={(p) => `?page=${p}`} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("links every visible page, marks the current one and keeps filters", () => {
    render(<Pagination page={2} totalPages={5} hrefFor={(p) => `/dashboard/courses?progress=completed&page=${p}`} />);
    expect(screen.getByText("2").closest("[aria-current]")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Page 5" })).toHaveAttribute("href", "/dashboard/courses?progress=completed&page=5");
    expect(screen.getByRole("link", { name: "← Previous" })).toHaveAttribute("href", "/dashboard/courses?progress=completed&page=1");
    expect(screen.getByRole("link", { name: "Next →" })).toHaveAttribute("href", "/dashboard/courses?progress=completed&page=3");
  });
  it("disables Next on the last page", () => {
    render(<Pagination page={3} totalPages={3} hrefFor={(p) => `?page=${p}`} />);
    expect(screen.queryByRole("link", { name: "Next →" })).not.toBeInTheDocument();
    expect(screen.getByText("Next →")).toHaveAttribute("aria-disabled", "true");
  });
});
