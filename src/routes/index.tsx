import { createFileRoute, redirect } from "@tanstack/react-router";

// This website hosts only Paisa's public pages; its front door is the privacy policy.
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/privacy-policy" });
  },
});
