import { createFileRoute } from "@tanstack/react-router";

import { LegalPage, Sections } from "@/components/LegalPage";
import { TERMS, TERMS_UPDATED } from "@/lib/terms";

const title = "Paisa terms of use";
const description = "The terms for using Paisa: what the app is, how payments and balances work, and what you are responsible for.";

export const Route = createFileRoute("/terms")({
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
  component: Terms,
});

function Terms() {
  return (
    <LegalPage title="Terms of use" updated={TERMS_UPDATED}>
      <Sections sections={TERMS} />
    </LegalPage>
  );
}
