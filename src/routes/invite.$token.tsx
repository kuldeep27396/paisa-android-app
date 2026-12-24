import { createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";

import { LegalPage } from "@/components/LegalPage";
import { Button } from "@/components/ui/button";
import { APP_SCHEME, PLAY_URL } from "@/lib/site";
import { api } from "@/services/api";

const title = "You're invited to Paisa";
const description = "Open this invite in Paisa to split expenses and settle up with the person who sent it.";

export const Route = createFileRoute("/invite/$token")({
  loader: ({ params }) => api.getInvite(params.token),
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Invite,
  errorComponent: InviteError,
  notFoundComponent: () => <InviteBody heading="This invite could not be found" detail="Ask the person who sent it for a new link." token={null} />,
});

function InviteError(_props: ErrorComponentProps) {
  return <InviteBody heading="This invite could not be opened" detail="Check your connection and open the link again, or ask for a new one." token={null} />;
}

function Invite() {
  const preview = Route.useLoaderData();
  const { token } = Route.useParams();
  if (!preview) {
    return <InviteBody heading="You've been invited to Paisa" detail="Open the invite in the app to see who it is from and to accept it. Invites stop working after a while, so if the app says it has expired, ask for a new link." token={token} />;
  }
  const heading = preview.kind === "group" && preview.groupName ? `Join "${preview.groupName}" on Paisa` : `${preview.inviterName} invited you to Paisa`;
  const detail =
    preview.kind === "group"
      ? `${preview.inviterName} invited you to this group${preview.memberCount ? `, which has ${preview.memberCount} ${preview.memberCount === 1 ? "person" : "people"} in it` : ""}. If your name is already in the group, you can take over your place when you join.`
      : `${preview.inviterName} wants to split expenses and settle up with you.`;
  return <InviteBody heading={heading} detail={detail} token={token} />;
}

function InviteBody({ heading, detail, token }: { heading: string; detail: string; token: string | null }) {
  return (
    <LegalPage title="Invite">
      <div className="space-y-6">
        <div className="space-y-3">
          <h2 className="text-xl font-semibold text-foreground">{heading}</h2>
          <p className="text-base leading-7 text-foreground/85">{detail}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          {token ? (
            <Button asChild className="h-11">
              <a href={`${APP_SCHEME}://invite/${encodeURIComponent(token)}`}>Open in Paisa</a>
            </Button>
          ) : null}
          <Button asChild variant="secondary" className="h-11">
            <a href={PLAY_URL}>Get Paisa for Android</a>
          </Button>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          You sign in, or create an account, inside the app. Accepting an invite lets the person who sent it see your name, your @username and your UPI ID if you have added one.
        </p>
      </div>
    </LegalPage>
  );
}
