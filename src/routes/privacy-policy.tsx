import { createFileRoute } from "@tanstack/react-router";

import { LegalPage, Sections } from "@/components/LegalPage";
import { PRIVACY_POLICY, PRIVACY_UPDATED } from "@/lib/privacy-policy";

const title = "Paisa privacy policy";
const description = "What Paisa keeps on your phone, what it keeps on its server once you sign in, who can see it, and how to export or delete it.";

export const Route = createFileRoute("/privacy-policy")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PrivacyPolicy,
});

function PrivacyPolicy() {
  return (
    <LegalPage title="Privacy policy" updated={PRIVACY_UPDATED}>
      <Sections sections={PRIVACY_POLICY} />
    </LegalPage>
  );
}
