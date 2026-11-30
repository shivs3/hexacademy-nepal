import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MyAccessProvider, OwnedOr } from "./my-access";

const price = <span>NPR 500</span>;

describe("OwnedOr", () => {
  it("shows the price to visitors and to people who don't hold the item", () => {
    const { rerender } = render(<OwnedOr kind="exam" slug="nrb-mock">{price}</OwnedOr>);
    expect(screen.getByText("NPR 500")).toBeInTheDocument();
    rerender(
      <MyAccessProvider access={{ courses: [], exams: ["other"] }}>
        <OwnedOr kind="exam" slug="nrb-mock">{price}</OwnedOr>
      </MyAccessProvider>,
    );
    expect(screen.getByText("NPR 500")).toBeInTheDocument();
  });

  it("replaces the price with a way in for assigned courses and exams", () => {
    render(
      <MyAccessProvider access={{ courses: ["python"], exams: ["nrb-mock"] }}>
        <OwnedOr kind="exam" slug="nrb-mock">{price}</OwnedOr>
        <OwnedOr kind="course" slug="python">{price}</OwnedOr>
      </MyAccessProvider>,
    );
    expect(screen.queryByText("NPR 500")).not.toBeInTheDocument();
    expect(screen.getByText("In your account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open exam →" })).toHaveAttribute("href", "/dashboard/exams/nrb-mock");
    expect(screen.getByText("Enrolled")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue learning →" })).toHaveAttribute("href", "/learn/python");
  });
});
