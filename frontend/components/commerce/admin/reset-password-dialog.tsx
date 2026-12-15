"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api/client";
import { ApiError, errorMessage } from "@/lib/api/errors";

type Mode = "generate" | "type";
type Result = { detail: string; password: string | null };

/**
 * Staff set a new password for someone who is locked out. The server either generates one
 * (shown here once, never stored in readable form) or checks the typed one against the same
 * rules as sign-up. The learner is signed out everywhere and can change it from their profile.
 */
export function ResetPasswordDialog({
  open,
  onOpenChange,
  userId,
  email,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: number;
  email: string;
}) {
  const [mode, setMode] = useState<Mode>("generate");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  function close(next: boolean) {
    if (next || busy) return;
    onOpenChange(false);
    setMode("generate");
    setPassword("");
    setError(null);
    setFieldError(undefined);
    setResult(null);
    setCopied(false);
  }

  async function submit() {
    setError(null);
    setFieldError(undefined);
    if (mode === "type" && !password) {
      setFieldError("Type a password, or let the system generate one.");
      return;
    }
    setBusy(true);
    try {
      setResult(await api.post<Result>(`/admin/users/${userId}/set-password/`, mode === "type" ? { password } : {}));
      setPassword("");
    } catch (err) {
      const field = err instanceof ApiError ? err.fieldErrors().password : undefined;
      if (field) setFieldError(field);
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!result?.password) return;
    try {
      await navigator.clipboard.writeText(result.password);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the password and copy it by hand.");
    }
  }

  const footer = result ? (
    <Button onClick={() => close(false)}>Done</Button>
  ) : (
    <>
      <Button variant="outline" onClick={() => close(false)} disabled={busy}>
        Cancel
      </Button>
      <Button variant="danger" onClick={submit} loading={busy}>
        Reset password
      </Button>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title="Reset password"
      description={`Set a new password for ${email}. They are signed out on every device.`}
      footer={footer}
    >
      {result ? (
        <div className="flex flex-col gap-3 text-sm">
          <Alert tone="success">{result.detail}</Alert>
          {result.password ? (
            <>
              <p className="text-ink">New password (shown only this once):</p>
              <div className="flex items-center gap-2">
                <code
                  data-testid="new-password"
                  className="flex-1 select-all rounded-[var(--radius-control)] border border-line bg-page px-3 py-2 font-mono text-base tracking-wide text-navy"
                >
                  {result.password}
                </code>
                <Button size="sm" variant="outline" onClick={copy}>
                  {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
            </>
          ) : null}
          <p className="text-muted">
            Share it privately (not in a group chat) and ask them to change it from their profile after signing in.
          </p>
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          {error && <Alert tone="danger">{error}</Alert>}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium text-navy">New password</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="pw-mode" checked={mode === "generate"} onChange={() => setMode("generate")} />
              Generate a strong password
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="pw-mode" checked={mode === "type"} onChange={() => setMode("type")} />
              Type one myself
            </label>
          </fieldset>
          {mode === "type" && (
            <Field
              label="Password"
              htmlFor="staff-new-password"
              error={fieldError}
              hint="At least 10 characters; not too common or too close to their name or email."
              required
            >
              <Input
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          {mode === "generate" && fieldError && <Alert tone="danger">{fieldError}</Alert>}
        </div>
      )}
    </Dialog>
  );
}
