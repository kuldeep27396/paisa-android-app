import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

import { LegalPage } from "@/components/LegalPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { APP_NAME, CONTACT_EMAIL } from "@/lib/site";
import { api } from "@/services/api";

const title = "Choose a new Paisa password";
const description = "Set a new password for your Paisa account from the link we emailed you.";
const MIN_PASSWORD = 8;

export const Route = createFileRoute("/reset-password/$token")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPassword,
});

type Status = "idle" | "sending" | "done" | "expired" | "no-server" | "failed";

function ResetPassword() {
  const { token } = Route.useParams();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.length < MIN_PASSWORD) return setError(`A password needs at least ${MIN_PASSWORD} characters.`);
    if (password !== again) return setError("The two passwords are not the same.");
    setError(null);
    setStatus("sending");
    try {
      setStatus(await api.resetPassword(token, password));
    } catch {
      setStatus("failed");
    }
  };

  return (
    <LegalPage title="Choose a new password">
      {status === "done" ? (
        <p role="status" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          Your password has been changed. Open {APP_NAME} on your phone and sign in with the new one. Other phones that were signed in will ask you to sign in again.
        </p>
      ) : status === "expired" ? (
        <p role="alert" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          This link has expired or was already used. Open {APP_NAME}, go to Sign in and tap "Forgot password?" to get a new one.
        </p>
      ) : status === "no-server" ? (
        <p role="alert" className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
          Passwords cannot be changed here yet. Write to {CONTACT_EMAIL} for help.
        </p>
      ) : (
        <form onSubmit={submit} noValidate className="max-w-md space-y-5">
          <p className="text-base leading-7 text-foreground/85">Pick a new password for your {APP_NAME} account. The link in your email works once, for 30 minutes.</p>
          <div className="space-y-2">
            <Label htmlFor="password">New password</Label>
            <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-11" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="again">New password again</Label>
            <Input id="again" type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} className="h-11" />
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          {status === "failed" ? (
            <p role="alert" className="text-sm text-destructive">
              The password could not be changed. Try again, or write to {CONTACT_EMAIL}.
            </p>
          ) : null}
          <Button type="submit" disabled={status === "sending"} className="h-11">
            {status === "sending" ? "Saving…" : "Save new password"}
          </Button>
        </form>
      )}
    </LegalPage>
  );
}
