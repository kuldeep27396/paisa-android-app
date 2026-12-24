import { router, type Href } from "expo-router";

import { hasNotifications } from "@/lib/device/modules";
import { planReminders } from "@/lib/paisa/extras";
import { useDb, useSampleMode } from "@/lib/paisa/store";

const reminders: typeof import("@/lib/reminders") | null = hasNotifications ? require("@/lib/reminders") : null;

function Planner({ notes }: { notes: (typeof import("@/lib/reminders"))["notes"] }) {
  const db = useDb();
  const planned = planReminders(db, new Date());
  notes.useSchedule(planned.map((note) => ({ id: note.id, kind: note.kind, title: note.title, body: note.body, at: note.at, data: { route: note.route } })));
  const open = (event: { data: Record<string, unknown> }) => {
    const route = event.data.route;
    // Only the two places a reminder is ever planned for.
    if (typeof route === "string" && (route === "/insights" || route.startsWith("/friend/"))) router.push(route as Href);
  };
  notes.useAction("owed", open);
  notes.useAction("month", open);
  return null;
}

/** Keeps the phone's reminders in step with the book. Draws nothing. The made-up screenshot book plans none. */
export function Reminders() {
  const sample = useSampleMode();
  if (!reminders || sample) return null;
  return <Planner notes={reminders.notes} />;
}
