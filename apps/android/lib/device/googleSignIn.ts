import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";

import { GOOGLE_CLIENT_ID } from "@/lib/paisa/drive/config";
import { DriveError } from "@/lib/paisa/drive/errors";
import { finishIdentity, IDENTITY_SCOPE, newSignInAttempt, readSignInReturn, signInUrl } from "@/lib/paisa/drive/oauth";
import { USE_MOCK_API } from "@/services/config";

import { DRIVE_RETURN_PATH, driveAvailable } from "./drive";
import { randomBytes } from "./files";

/** With a real server, Google sign-in needs the app's Google sign-in ID and the installed Android app. The stand-in needs neither. */
export const googleSignInReady = USE_MOCK_API || driveAvailable;

/**
 * Opens Google's sign-in page and returns Google's signed statement of who the person is, for the server to check.
 * Returns null when they back out. The stand-in server takes any value.
 */
export async function googleIdToken(): Promise<string | null> {
  if (USE_MOCK_API) return "mock-google-id-token";
  const returnTo = `${Constants.expoConfig?.android?.package ?? ""}:/${DRIVE_RETURN_PATH}`;
  const attempt = newSignInAttempt(randomBytes);
  const result = await WebBrowser.openAuthSessionAsync(signInUrl({ clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, attempt, scope: IDENTITY_SCOPE }), returnTo);
  if (result.type !== "success") return null;
  try {
    const code = readSignInReturn(result.url, attempt);
    return await finishIdentity((url, init) => fetch(url, init), { clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, code, attempt, now: Date.now() });
  } catch (error) {
    if (error instanceof DriveError && error.problem === "cancelled") return null;
    throw error;
  }
}
