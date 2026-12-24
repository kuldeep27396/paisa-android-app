import { createFileRoute, redirect } from "@tanstack/react-router";

// The address first given to Google Play. It keeps working and lands on the policy's current address.
export const Route = createFileRoute("/privacy")({
  beforeLoad: () => {
    throw redirect({ to: "/privacy-policy", statusCode: 301 });
  },
});
