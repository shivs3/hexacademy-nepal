import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/errors";

let posts: unknown[][] = [];
let respond: () => Promise<unknown> = () => Promise.resolve(undefined);
vi.mock("@/lib/api/client", () => ({
  api: {
    post: (...args: unknown[]) => {
      posts.push(args);
      return respond();
    },
  },
}));

import { ResetPasswordDialog } from "./reset-password-dialog";

function renderDialog() {
  const onOpenChange = vi.fn();
  render(<ResetPasswordDialog open onOpenChange={onOpenChange} userId={42} email="sunita@example.com" />);
  return onOpenChange;
}

describe("ResetPasswordDialog", () => {
  beforeEach(() => {
    posts = [];
  });

  it("asks the server to generate a password and shows it once", async () => {
    respond = () => Promise.resolve({ detail: "Password changed for sunita@example.com.", password: "Abc23defGhjk5mnp" });
    const onOpenChange = renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));

    expect(posts).toEqual([["/admin/users/42/set-password/", {}]]);
    expect(await screen.findByTestId("new-password")).toHaveTextContent("Abc23defGhjk5mnp");
    expect(screen.getByText(/shown only this once/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends a typed password and shows the server's validation message", async () => {
    respond = () =>
      Promise.reject(
        new ApiError(400, "validation_error", "Invalid input.", { password: ["This password is too common."] }),
      );
    renderDialog();
    await userEvent.click(screen.getByLabelText("Type one myself"));
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(screen.getByText(/Type a password/)).toBeInTheDocument();
    expect(posts).toEqual([]);

    await userEvent.type(screen.getByLabelText(/^Password/), "password123");
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(posts).toEqual([["/admin/users/42/set-password/", { password: "password123" }]]);
    expect(await screen.findByText("This password is too common.")).toBeInTheDocument();
  });

  it("does not show a password when staff typed it themselves", async () => {
    respond = () => Promise.resolve({ detail: "Password changed for sunita@example.com.", password: null });
    renderDialog();
    await userEvent.click(screen.getByLabelText("Type one myself"));
    await userEvent.type(screen.getByLabelText(/^Password/), "Lalitpur-Garden-77");
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
    expect(screen.queryByTestId("new-password")).not.toBeInTheDocument();
  });

  it("shows a refusal from the server", async () => {
    respond = () =>
      Promise.reject(new ApiError(403, "permission_denied", "Only a super administrator can reset the password of a staff account."));
    renderDialog();
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByText(/Only a super administrator/)).toBeInTheDocument();
  });
});
