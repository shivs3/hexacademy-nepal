import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EmailDeliveryStatus } from "@/types/accounts";

let status: EmailDeliveryStatus;
let posts: string[] = [];
vi.mock("@/lib/api/client", () => ({
  api: {
    get: () => Promise.resolve(status),
    post: (path: string) => {
      posts.push(path);
      return Promise.resolve({ detail: "ok" });
    },
  },
}));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: () => {}, error: () => {} }) }));

import { EmailDeliveryCard } from "./email-delivery-card";

const connected: EmailDeliveryStatus = {
  delivers: true,
  backend: "smtp",
  host: "smtp.example.com",
  port: 465,
  security: "ssl",
  from_email: "Hexacademy Nepal <no-reply@example.com>",
  verification_required: false,
  unverified_users: 7,
};

describe("EmailDeliveryCard", () => {
  beforeEach(() => {
    posts = [];
  });

  it("explains that nothing is delivered and disables sending when no mail server is connected", async () => {
    status = { ...connected, delivers: false, backend: "console", host: "", port: null, security: "" };
    render(<EmailDeliveryCard />);
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText(/configure-smtp.sh/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send me a test email" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /verification link to unverified/ })).toBeDisabled();
  });

  it("shows the server and sends verification links only after confirmation", async () => {
    status = connected;
    render(<EmailDeliveryCard />);
    expect(await screen.findByText("smtp.example.com:465 (SSL)")).toBeInTheDocument();
    expect(screen.getByText(/7 active accounts have not verified/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Send me a test email" }));
    expect(posts).toEqual(["/admin/email/test/"]);

    await userEvent.click(screen.getByRole("button", { name: /verification link to unverified/ }));
    expect(posts).toHaveLength(1);
    await userEvent.click(await screen.findByRole("button", { name: "Send links" }));
    expect(posts).toEqual(["/admin/email/test/", "/admin/email/send-verification/"]);
  });
});
