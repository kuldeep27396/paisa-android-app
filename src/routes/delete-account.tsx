import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";

import { LegalPage } from "@/components/LegalPage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { APP_NAME, CONTACT_EMAIL, DEVELOPER_NAME } from "@/lib/site";
import { api } from "@/services/api";

const title = "Delete your Paisa account";
const description = "Ask for your Paisa account and its data to be deleted, without needing the app. See what is removed and what is kept.";

export const Route = createFileRoute("/delete-account")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DeleteAccount,
});

type Status = { state: "idle" } | { state: "sending" } | { state: "sent" } | { state: "email"; href: string } | { state: "failed" };

function DeleteAccount() {
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [reason, setReason] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ state: "idle" });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) return setError("Enter the email address of your Paisa account.");
    if (!agreed) return setError("Tick the box to confirm you want the account deleted.");
    setError(null);
    setStatus({ state: "sending" });
    const handle = username.trim().replace(/^@/, "") || null;
    try {
      const outcome = await api.requestAccountDeletion({ email: address, username: handle, reason: reason.trim() || null });
      if (outcome === "sent") return setStatus({ state: "sent" });
      // No server to take the request yet: it goes by email, written out for the person to send.
      const body = `Please delete my ${APP_NAME} account and its data.\n\nAccount email: ${address}\nUsername: ${handle ? `@${handle}` : "not set"}\nReason: ${reason.trim() || "not given"}`;
      setStatus({ state: "email", href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Delete my ${APP_NAME} account`)}&body=${encodeURIComponent(body)}` });
    } catch {
      setStatus({ state: "failed" });
    }
  };

  return (
    <LegalPage title="Delete your account">
      <div className="space-y-10">
        <section>
          <p className="text-base leading-7 text-foreground/85">
            This page is for {APP_NAME}, the Android app by {DEVELOPER_NAME}. Use it to ask for your account and its data to be deleted when you no longer have the app. If you still have it, the quickest way is
            Settings, then "Delete account and all data", which deletes it straight away.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">What is deleted</h2>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-base leading-7 text-foreground/85">
            <li>Your name, email address, @username and UPI ID</li>
            <li>Your personal expenses, the ones in no shared group</li>
            <li>Your friends list and the invites you made</li>
            <li>Any bill photos or payment screenshots held for reading (voice is turned into text on your phone and is never sent)</li>
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">What is kept</h2>
          <p className="mt-3 text-base leading-7 text-foreground/85">
            Expenses and payments in groups you shared stay for the other people in those groups, because they are their records too. Your part of them is shown as "Deleted user" and can no longer be linked to you.
            A record of this request — the email address it named and how it was handled — is kept so we can show it was dealt with. That is the only thing kept about a deleted account, apart from what shared groups retain.
          </p>
          <p className="mt-3 text-base leading-7 text-foreground/85">
            Requests made here are only recorded at first. We check with you by email, at the account's own address, before anything is deleted, and complete confirmed requests within 30 days. Records kept only on your phone are removed by uninstalling the app.
          </p>
        </section>

        <section>
          <h2 className="text-xl font-semibold text-foreground">Ask for deletion</h2>
          {status.state === "sent" ? (
            <p role="status" className="mt-3 rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground">
              Your request has been received. We will write to {email.trim()} to confirm it is you, and delete the account within 30 days.
            </p>
          ) : status.state === "email" ? (
            <div role="status" className="mt-3 space-y-4 rounded-lg bg-secondary px-4 py-4">
              <p className="text-base leading-7 text-foreground">One more step: send the request by email, from the address of your account, so we can tell it is you.</p>
              <Button asChild>
                <a href={status.href}>Open the email to send</a>
              </Button>
              <p className="text-sm leading-6 text-muted-foreground">
                If nothing opens, write to {CONTACT_EMAIL} with your account's email address and the words "Delete my {APP_NAME} account".
              </p>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="mt-4 space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email">Email address of your account</Label>
                <Input id="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="username">Your @username, if you set one</Label>
                <Input id="username" autoCapitalize="none" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className="h-11" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reason">Anything you want to tell us (optional)</Label>
                <Textarea id="reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
              </div>
              <div className="flex items-start gap-3">
                <Checkbox id="agree" checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} className="mt-1" />
                <Label htmlFor="agree" className="text-sm leading-6 font-normal">
                  I want my {APP_NAME} account and the data listed above deleted. I understand this cannot be undone.
                </Label>
              </div>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              {status.state === "failed" ? (
                <p role="alert" className="text-sm text-destructive">
                  The request could not be sent. Try again, or write to {CONTACT_EMAIL}.
                </p>
              ) : null}
              <Button type="submit" variant="destructive" disabled={status.state === "sending"} className="h-11">
                {status.state === "sending" ? "Sending…" : "Request account deletion"}
              </Button>
            </form>
          )}
        </section>
      </div>
    </LegalPage>
  );
}
