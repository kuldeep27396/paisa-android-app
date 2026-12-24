import { LocalAuth } from "./modules";

/** False in a build of the app that cannot ask for a fingerprint or screen lock. */
export const lockSupported = LocalAuth !== null;

/** True when the phone has a fingerprint, face or screen lock set up. */
export async function phoneHasLock(): Promise<boolean> {
  if (!LocalAuth) return false;
  try {
    return (await LocalAuth.getEnrolledLevelAsync()) !== LocalAuth.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

let asking = false;
let lastAnswerAt = 0;

/** True while the phone's own unlock prompt is up, or has just closed: leaving the app for it is not "going away". */
export const unlockInProgress = (): boolean => asking || Date.now() - lastAnswerAt < 1500;

/** Shows the phone's fingerprint, face or screen-lock prompt. */
export async function askToUnlock(promptMessage: string): Promise<boolean> {
  if (!LocalAuth || asking) return false;
  asking = true;
  try {
    const result = await LocalAuth.authenticateAsync({ promptMessage, disableDeviceFallback: false, cancelLabel: "Cancel" });
    return result.success;
  } catch {
    return false;
  } finally {
    asking = false;
    lastAnswerAt = Date.now();
  }
}
