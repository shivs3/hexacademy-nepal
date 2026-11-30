"use client";

import { Mail } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Alert, Badge, Skeleton } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { useApiResource } from "@/hooks/use-api-resource";
import { api } from "@/lib/api/client";
import { errorMessage } from "@/lib/api/errors";
import type { EmailDeliveryStatus } from "@/types/accounts";

const SECURITY: Record<string, string> = { ssl: "SSL", starttls: "STARTTLS", none: "no encryption" };

/**
 * Super administrators: is account email (verification, password reset) actually delivered?
 * The mail server is connected on the server itself, so the password never passes through here.
 */
export function EmailDeliveryCard() {
  const { data, error, reload } = useApiResource<EmailDeliveryStatus>("/admin/email/");
  const [busy, setBusy] = useState<"test" | "bulk" | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const toast = useToast();

  async function run(kind: "test" | "bulk") {
    setBusy(kind);
    try {
      const path = kind === "test" ? "/admin/email/test/" : "/admin/email/send-verification/";
      toast.success((await api.post<{ detail: string }>(path)).detail);
      setConfirmBulk(false);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton className="h-28" />;

  const unverified = data.unverified_users;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center gap-2">
        <Mail className="h-5 w-5 text-teal-700" aria-hidden="true" />
        <CardTitle>Account email</CardTitle>
        {data.delivers ? <Badge tone="success">Connected</Badge> : <Badge tone="warning">Not connected</Badge>}
        <Badge tone={data.verification_required ? "teal" : "neutral"}>
          Verification {data.verification_required ? "required" : "optional"}
        </Badge>
      </CardHeader>
      <CardBody className="flex flex-col gap-4">
        {data.delivers ? (
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted">Mail server</dt>
            <dd className="break-all text-ink">
              {data.backend === "smtp" ? `${data.host}:${data.port} (${SECURITY[data.security] ?? data.security})` : data.backend}
            </dd>
            <dt className="text-muted">Sent from</dt>
            <dd className="break-all text-ink">{data.from_email}</dd>
          </dl>
        ) : (
          <Alert tone="warning">
            No mail server is connected, so verification and password-reset emails are not delivered. A server
            administrator connects one with <code>infrastructure/scripts/configure-smtp.sh</code>.
          </Alert>
        )}
        <p className="text-sm text-ink">
          {unverified === 0
            ? "Every active account has a verified email."
            : `${unverified} active ${unverified === 1 ? "account has" : "accounts have"} not verified ${unverified === 1 ? "its" : "their"} email yet.`}
          {!data.verification_required && unverified > 0 && " Send them a link before making verification required."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!data.delivers} loading={busy === "test"} onClick={() => run("test")}>
            Send me a test email
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!data.delivers || unverified === 0}
            onClick={() => setConfirmBulk(true)}
          >
            Email a verification link to unverified accounts
          </Button>
        </div>
      </CardBody>
      <ConfirmDialog
        open={confirmBulk}
        onOpenChange={setConfirmBulk}
        title="Send verification links"
        description={`Each of the ${unverified} active, unverified ${unverified === 1 ? "account" : "accounts"} gets one email with a fresh link. Send a test email to yourself first.`}
        confirmLabel="Send links"
        loading={busy === "bulk"}
        onConfirm={() => run("bulk")}
      />
    </Card>
  );
}
