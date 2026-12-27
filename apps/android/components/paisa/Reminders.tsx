import { router, type Href } from "expo-router";

import { hasNotifications } from "@/lib/device/modules";
import { useT } from "@/lib/i18n";
import { planReminders } from "@/lib/paisa/extras";
import { useDb, useSampleMode } from "@/lib/paisa/store";

const reminders: typeof import("@/lib/reminders") | null = hasNotifications ? require("@/lib/reminders") : null;

function Planner({ notes }: { notes: (typeof import("@/lib/reminders"))["notes"] }) {
  const db = useDb();
  const tr = useT();
  const planned = planReminders(db, new Date());
  notes.useSchedule(planned.map(({ route, monthStart, ...note }) => ({
    ...note,
    title: note.kind === "month" ? tr(note.title) : note.title,
    body: note.kind === "month" ? tr(note.body) : note.body,
    data: { route, ...(monthStart ? { monthStart } : {}) },
  })));
  const open = (event: { data: Record<string, unknown> }) => {
    const { route, monthStart } = event.data;
    // Only the two places a reminder is ever planned for.
    if (route === "/insights") {
      router.push(typeof monthStart === "string" ? { pathname: "/insights", params: { monthStart } } : "/insights");
    } else if (typeof route === "string" && route.startsWith("/friend/")) router.push(route as Href);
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
