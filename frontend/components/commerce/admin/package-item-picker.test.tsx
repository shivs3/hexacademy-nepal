import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PackageOption } from "@/types/packages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/cms/admin/rich-text-editor", () => ({ RichTextEditor: () => null }));

const { ItemPicker } = await import("./package-editor");

const option = (id: number, title: string, category: string): PackageOption => ({
  id, title, category, price: "100.00", status: "published", detail: "Published",
});  // prettier-ignore

const OPTIONS = [
  option(1, "NRB mock 1", "NRB › Paper I"),
  option(2, "NRB mock 2", "NRB › Paper I"),
  option(3, "Loksewa mock", "Loksewa"),
  option(4, "Loose exam", ""),
];

function Harness({ onChange }: { onChange: (v: number[]) => void }) {
  const [value, setValue] = useState<number[]>([]);
  return (
    <ItemPicker
      id="exams"
      label="Exams"
      options={OPTIONS}
      loading={false}
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
}

describe("ItemPicker", () => {
  it("filters by category and adds every ticked item at once", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "NRB › Paper I" } });
    expect(screen.queryByText("Loksewa mock")).toBeNull();
    fireEvent.click(screen.getByLabelText("Select all 2 shown"));
    fireEvent.click(screen.getByRole("button", { name: "Add selected (2)" }));
    expect(onChange).toHaveBeenLastCalledWith([1, 2]);
    expect(screen.getByText(/No exams match/)).toBeInTheDocument();
  });

  it("adds individually ticked items and can remove all", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByLabelText(/Loksewa mock/));
    fireEvent.click(screen.getByLabelText(/Loose exam/));
    fireEvent.click(screen.getByRole("button", { name: "Add selected (2)" }));
    expect(onChange).toHaveBeenLastCalledWith([3, 4]);
    fireEvent.click(screen.getByRole("button", { name: "Remove all" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
