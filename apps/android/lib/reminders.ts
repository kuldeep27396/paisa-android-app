import { defineNotifications } from "@/lib/os/notifications";

/** The two kinds of reminder Paisa plans on the phone. Loaded only where the phone can show them. */
export const notes = defineNotifications({
  owed: { label: "Money owed to you", hiddenPreview: "Payment reminder" },
  month: { label: "Month summary", interruption: "passive", hiddenPreview: "Your month in Paisa" },
});
