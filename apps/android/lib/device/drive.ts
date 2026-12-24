import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { writeBackup } from "@/lib/paisa/backup/backup";
import { GOOGLE_CLIENT_ID } from "@/lib/paisa/drive/config";
import { driveAccount, latestDriveBackup, readFromDrive, saveToDrive, type DriveApi } from "@/lib/paisa/drive/drive";
import { DriveError, type DriveProblem, type Fetch } from "@/lib/paisa/drive/errors";
import { endSignIn, finishSignIn, newSignInAttempt, readSignInReturn, renewAccess, signInUrl, type Access } from "@/lib/paisa/drive/oauth";
import { bookFingerprint, driveBackupDue, markBackedUp } from "@/lib/paisa/extras";
import { act, getDb, isSampleMode } from "@/lib/paisa/store";
import { nowIso } from "@/lib/paisa/utils/date";

import { randomBytes } from "./files";
import { Crypto, SecureStore } from "./modules";

/** False until the app's Google sign-in ID has been filled in. */
export const driveConfigured = GOOGLE_CLIENT_ID !== "";
/** False in the preview and in a build of the app from before Drive backup was added. */
export const driveInstalled = Platform.OS === "android" && SecureStore !== null && Crypto !== null;
export const driveAvailable = driveConfigured && driveInstalled;

/** Google sends the person back to the app at this address; the app's own package name is its scheme. */
export const DRIVE_RETURN_PATH = "oauth2redirect";
const redirectUri = () => `${Constants.expoConfig?.android?.package ?? ""}:/${DRIVE_RETURN_PATH}`;

const STATE_KEY = "paisa.drive.v1";
const SIGN_IN_KEY = "paisa.drive.signin";
const PASSPHRASE_KEY = "paisa.drive.passphrase";

export interface DriveState {
  email: string | null;
  folderId: string | null;
  fileId: string | null;
  /** When this phone last saved to Drive, and what the book held then. */
  lastAt: string | null;
  lastFingerprint: string | null;
  /** A backup was already in Drive when this phone signed in, and the person has not yet said what to do with it. */
  foundAt: string | null;
  deciding: boolean;
  problem: DriveProblem | null;
}

let state: DriveState | null = null;
let access: Access | null = null;
let busy = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;

function setState(next: DriveState | null) {
  state = next;
  for (const listener of listeners) listener();
  void (next ? AsyncStorage.setItem(STATE_KEY, JSON.stringify(next)) : AsyncStorage.removeItem(STATE_KEY)).catch(() => {});
}

/** Null while Drive backup is off. */
export function useDrive(): DriveState | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export async function hydrateDrive(): Promise<void> {
  if (!driveAvailable) return;
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    if (raw) {
      state = JSON.parse(raw) as DriveState;
      for (const listener of listeners) listener();
    }
  } catch {
    // Unreadable: Drive backup shows as off and can be turned on again.
  }
}

const fetcher: Fetch = (url, init) => fetch(url, init);

async function api(): Promise<DriveApi> {
  if (!SecureStore) throw new DriveError("failed");
  if (!access || access.expiresAt <= Date.now()) {
    const refreshToken = await SecureStore.getItemAsync(SIGN_IN_KEY);
    if (!refreshToken) throw new DriveError("signed-out");
    access = await renewAccess(fetcher, { clientId: GOOGLE_CLIENT_ID, refreshToken, now: Date.now() });
  }
  return { fetch: fetcher, accessToken: access.accessToken };
}

const problemOf = (error: unknown): DriveProblem => (error instanceof DriveError ? error.problem : "failed");

/**
 * Opens Google's sign-in page, then looks for a backup already in that Drive.
 * With a passphrase this turns the backup on; without one it signs in again and keeps the saved passphrase.
 */
export async function connectDrive(passphrase: string | null): Promise<void> {
  if (!driveAvailable || !SecureStore) throw new DriveError("failed");
  const attempt = newSignInAttempt(randomBytes);
  const returnTo = redirectUri();
  const result = await WebBrowser.openAuthSessionAsync(signInUrl({ clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, attempt }), returnTo);
  if (result.type !== "success") throw new DriveError("cancelled");
  const code = readSignInReturn(result.url, attempt);
  const signedIn = await finishSignIn(fetcher, { clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, code, attempt, now: Date.now() });
  await SecureStore.setItemAsync(SIGN_IN_KEY, signedIn.refreshToken);
  if (passphrase !== null) await SecureStore.setItemAsync(PASSPHRASE_KEY, passphrase);
  access = signedIn;
  const drive: DriveApi = { fetch: fetcher, accessToken: signedIn.accessToken };
  const [email, found] = await Promise.all([driveAccount(drive), latestDriveBackup(drive)]);
  const sameDrive = state !== null && state.email === email;
  setState({
    email,
    folderId: found?.folderId ?? null,
    fileId: found?.fileId ?? null,
    lastAt: sameDrive ? (state?.lastAt ?? null) : null,
    lastFingerprint: sameDrive ? (state?.lastFingerprint ?? null) : null,
    foundAt: found?.savedAt ?? null,
    // Only a backup this phone did not make itself needs a decision.
    deciding: found !== null && !(sameDrive && state?.lastAt),
    problem: null,
  });
}

/** Saves the book to "Paisa Backups" now, locked with the saved passphrase. */
export async function backupToDrive(): Promise<void> {
  if (!state || !SecureStore || isSampleMode()) throw new DriveError("failed");
  if (busy) return;
  busy = true;
  try {
    const passphrase = await SecureStore.getItemAsync(PASSPHRASE_KEY);
    if (!passphrase) throw new DriveError("signed-out");
    const db = getDb();
    // A phone that has not been set up holds nothing, and must not replace a real backup.
    if (!db.settings.onboardingDone) throw new DriveError("failed");
    const at = nowIso();
    const text = await writeBackup(db, { exportedAt: at, passphrase, randomBytes });
    const spot = await saveToDrive(await api(), state, text);
    setState({ ...state, ...spot, lastAt: at, lastFingerprint: bookFingerprint(db), foundAt: at, deciding: false, problem: null });
    act((current) => markBackedUp(current, at));
  } catch (error) {
    if (state) setState({ ...state, problem: problemOf(error) });
    throw error;
  } finally {
    busy = false;
  }
}

/** Run when the app opens or comes back: refreshes the Drive backup when a day has passed and something changed. */
export async function dailyDriveBackup(): Promise<void> {
  if (!driveAvailable || !state || state.deciding || isSampleMode()) return;
  if (!driveBackupDue(getDb(), { at: state.lastAt, fingerprint: state.lastFingerprint }, nowIso())) return;
  try {
    await backupToDrive();
  } catch {
    // Kept in `problem` and shown on the backup screen; the next open tries again.
  }
}

/** The backup file's text and the saved passphrase to try on it. */
export async function fetchDriveBackup(): Promise<{ text: string; passphrase: string | null }> {
  if (!state || !SecureStore) throw new DriveError("failed");
  const drive = await api();
  const found = state.fileId ? state : await latestDriveBackup(drive);
  if (!found?.fileId) throw new DriveError("no-backup");
  return { text: await readFromDrive(drive, found.fileId), passphrase: await SecureStore.getItemAsync(PASSPHRASE_KEY) };
}

/** After a restore from Drive: this phone now holds what Drive holds, so nothing is due. */
export function noteDriveRestored(): void {
  if (!state) return;
  setState({ ...state, deciding: false, lastAt: state.foundAt ?? nowIso(), lastFingerprint: bookFingerprint(getDb()), problem: null });
}

/** Stops backing up and forgets the sign-in on this phone. The file already in Drive is left where it is. */
export async function disconnectDrive(): Promise<void> {
  const refreshToken = await SecureStore?.getItemAsync(SIGN_IN_KEY).catch(() => null);
  access = null;
  setState(null);
  await SecureStore?.deleteItemAsync(SIGN_IN_KEY).catch(() => {});
  await SecureStore?.deleteItemAsync(PASSPHRASE_KEY).catch(() => {});
  if (refreshToken) await endSignIn(fetcher, refreshToken).catch(() => {});
}
