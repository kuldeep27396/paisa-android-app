import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { LegalPage } from "@/components/LegalPage";
import { APP_NAME, CONTACT_EMAIL } from "@/lib/site";
import { api, type VerifyOutcome } from "@/services/api";

const title = "Confirm your Paisa email";
const description = "Confirm the email address on your Paisa account from the link we emailed you.";

export const Route = createFileRoute("/verify-email/$token")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: VerifyEmail,
});

function VerifyEmail() {
  const { token } = Route.useParams();
  const [status, setStatus] = useState<VerifyOutcome | "sending" | "failed">("sending");
  useEffect(() => {
    let current = true;
    api.verifyEmail(token).then(
      (outcome) => current && setStatus(outcome),
      () => current && setStatus("failed"),
    );
    return () => {
      current = false;
    };
  }, [token]);

  return (
    <LegalPage title="Confirm your email">
      {status === "done" ? (
        <p
          role="status"
          className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground"
        >
          Your email address is confirmed. You can close this page and go back to {APP_NAME}.
        </p>
      ) : status === "expired" ? (
        <p
          role="alert"
          className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground"
        >
          This link has expired or was already used. Open {APP_NAME}, go to Settings and tap
          "Confirm your email" again for a new one.
        </p>
      ) : status === "no-server" ? (
        <p
          role="alert"
          className="rounded-lg bg-secondary px-4 py-3 text-base leading-7 text-foreground"
        >
          Email cannot be confirmed here yet. Write to {CONTACT_EMAIL} for help.
        </p>
      ) : (
        <p className="text-base leading-7 text-foreground">
          {status === "failed"
            ? "The email could not be confirmed. Try the link again in a moment."
            : "One moment…"}
        </p>
      )}
    </LegalPage>
  );
}
