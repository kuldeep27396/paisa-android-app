import { DRIVE_RETURN_PATH } from "@/lib/device/drive";

/** Google sends the person back to the app after sign-in; that address is not a screen, so stay on the backup screen. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return path.includes(DRIVE_RETURN_PATH) ? "/backup" : path;
}
