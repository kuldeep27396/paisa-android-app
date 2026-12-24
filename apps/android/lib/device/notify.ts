import { hasNotifications } from "./modules";

/** False where the phone's reminders are not available (Quick view, or an older build of the app). */
export const remindersSupported = hasNotifications;

/** Shows Android's own prompt the first time. True when Paisa may show reminders. */
export async function askForReminders(): Promise<boolean> {
  if (!hasNotifications) return false;
  const os: typeof import("@/lib/os/notifications") = require("@/lib/os/notifications");
  return os.askNotificationPermission();
}
