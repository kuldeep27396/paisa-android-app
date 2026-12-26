import { DRIVE_RETURN_PATH } from "@/lib/device/drive";
import { resolveIncomingPath } from "@/lib/paisa/authFlow";

/** Return addresses from Google Drive and sign-in OAuth are not screens; route them safely. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return resolveIncomingPath(path, DRIVE_RETURN_PATH);
}
