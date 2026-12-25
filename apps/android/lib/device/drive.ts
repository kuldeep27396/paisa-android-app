import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { writeBackup } from "@/lib/paisa/backup/backup";
import { hasBookRecords } from "@/lib/paisa/books";
import { GOOGLE_CLIENT_ID } from "@/lib/paisa/drive/config";
import { driveAccount, latestDriveBackup, readFromDrive, saveToDrive, type DriveApi } from "@/lib/paisa/drive/drive";
import { DriveError, type DriveProblem, type Fetch } from "@/lib/paisa/drive/errors";
import { endSignIn, finishSignIn, newSignInAttempt, readSignInReturn, renewAccess, signInUrl, type Access } from "@/lib/paisa/drive/oauth";
import {
  canAutoBackupDrive,
  driveKeysForOwner,
  driveStateForOwner,
  isDriveAttemptCurrent,
} from "@/lib/paisa/drive/owner";
import { bookFingerprint, driveBackupDue, markBackedUp } from "@/lib/paisa/extras";
import { act, currentBookOwner, getDb, isBookReady, isSampleMode, subscribeDb } from "@/lib/paisa/store";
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

const LEGACY_STATE_KEY = "paisa.drive.v1";

export interface DriveState {
  ownerId: string | null;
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

const byOwner = new Map<string, DriveState>();
const accessByOwner = new Map<string, Access>();
let legacyNeedsReconnect = false;
let busy = false;
let generation = 0;
let lastObservedOwner: string | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// Invalidate in-flight Drive operations whenever the active book owner changes.
subscribeDb(() => {
  const owner = currentBookOwner();
  if (lastObservedOwner !== null && owner !== lastObservedOwner) {
    generation++;
    notify();
  }
  lastObservedOwner = owner;
});

const snapshot = (): DriveState | null => {
  if (isSampleMode()) return null;
  const owner = currentBookOwner();
  return driveStateForOwner(byOwner.get(owner) ?? null, owner);
};

const legacySnapshot = (): boolean => !isSampleMode() && legacyNeedsReconnect && snapshot() === null;

function setOwnerState(owner: string, next: DriveState | null) {
  if (next) byOwner.set(owner, next);
  else byOwner.delete(owner);
  const { stateKey } = driveKeysForOwner(owner);
  void (next ? AsyncStorage.setItem(stateKey, JSON.stringify(next)) : AsyncStorage.removeItem(stateKey)).catch(() => {});
  notify();
}

/** Null while Drive backup is off for the active owner. */
export function useDrive(): DriveState | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** True when pre-owner Drive metadata was found; automatic writes stay paused until the user reconnects. */
export function useLegacyDrivePaused(): boolean {
  return useSyncExternalStore(subscribe, legacySnapshot, legacySnapshot);
}

export async function hydrateDrive(): Promise<void> {
  if (!driveAvailable) return;
  const owner = currentBookOwner();
  lastObservedOwner = owner;
  try {
    const { stateKey } = driveKeysForOwner(owner);
    const raw = await AsyncStorage.getItem(stateKey);
    if (raw) {
      const parsed = JSON.parse(raw) as DriveState;
      if (parsed && parsed.ownerId === owner) {
        byOwner.set(owner, parsed);
      }
    }
    const legacyRaw = await AsyncStorage.getItem(LEGACY_STATE_KEY);
    if (legacyRaw) {
      // Legacy unbound Drive state is never silently assigned to an owner and never auto-writes.
      legacyNeedsReconnect = true;
    }
    notify();
  } catch {
    // Unreadable: Drive backup shows as off and can be turned on again.
  }
}

const fetcher: Fetch = (url, init) => fetch(url, init);

async function api(owner: string): Promise<DriveApi> {
  if (!SecureStore) throw new DriveError("failed");
  const { signInKey } = driveKeysForOwner(owner);
  let access = accessByOwner.get(owner) ?? null;
  if (!access || access.expiresAt <= Date.now()) {
    const refreshToken = await SecureStore.getItemAsync(signInKey);
    if (!refreshToken) throw new DriveError("signed-out");
    access = await renewAccess(fetcher, { clientId: GOOGLE_CLIENT_ID, refreshToken, now: Date.now() });
    accessByOwner.set(owner, access);
  }
  return { fetch: fetcher, accessToken: access.accessToken };
}

const problemOf = (error: unknown): DriveProblem => (error instanceof DriveError ? error.problem : "failed");

/**
 * Opens Google's sign-in page, then looks for a backup already in that Drive.
 * Strictly bound to the owner active when sign-in began; late results after switching owners are ignored.
 */
export async function connectDrive(passphrase: string | null): Promise<void> {
  if (!driveAvailable || !SecureStore || isSampleMode() || !isBookReady()) throw new DriveError("failed");
  const startedOwner = currentBookOwner();
  const startedGen = generation;
  const stillHere = () => isDriveAttemptCurrent(startedOwner, startedGen, currentBookOwner(), generation, isSampleMode());
  const keys = driveKeysForOwner(startedOwner);

  const attempt = newSignInAttempt(randomBytes);
  const returnTo = redirectUri();
  const result = await WebBrowser.openAuthSessionAsync(signInUrl({ clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, attempt }), returnTo);
  if (result.type !== "success") throw new DriveError("cancelled");
  if (!stillHere()) return;

  const code = readSignInReturn(result.url, attempt);
  const signedIn = await finishSignIn(fetcher, { clientId: GOOGLE_CLIENT_ID, redirectUri: returnTo, code, attempt, now: Date.now() });
  if (!stillHere()) {
    await endSignIn(fetcher, signedIn.refreshToken).catch(() => {});
    return;
  }

  await SecureStore.setItemAsync(keys.signInKey, signedIn.refreshToken);
  if (passphrase !== null) await SecureStore.setItemAsync(keys.passphraseKey, passphrase);
  accessByOwner.set(startedOwner, signedIn);

  const drive: DriveApi = { fetch: fetcher, accessToken: signedIn.accessToken };
  const [email, found] = await Promise.all([driveAccount(drive), latestDriveBackup(drive)]);
  if (!stillHere()) return;

  const existing = byOwner.get(startedOwner) ?? null;
  const sameDrive = existing !== null && existing.ownerId === startedOwner && existing.email === email;
  legacyNeedsReconnect = false;
  await AsyncStorage.removeItem(LEGACY_STATE_KEY).catch(() => {});
  setOwnerState(startedOwner, {
    ownerId: startedOwner,
    email,
    folderId: found?.folderId ?? null,
    fileId: found?.fileId ?? null,
    lastAt: sameDrive ? (existing?.lastAt ?? null) : null,
    lastFingerprint: sameDrive ? (existing?.lastFingerprint ?? null) : null,
    foundAt: found?.savedAt ?? null,
    deciding: found !== null && !(sameDrive && existing?.lastAt),
    problem: null,
  });
}

/** Saves the active owner's book to "Paisa Backups", locked with that owner's saved passphrase. */
export async function backupToDrive(): Promise<void> {
  if (!SecureStore || isSampleMode() || !isBookReady()) throw new DriveError("failed");
  const startedOwner = currentBookOwner();
  const startedGen = generation;
  const current = driveStateForOwner(byOwner.get(startedOwner) ?? null, startedOwner);
  if (!current) throw new DriveError("failed");
  if (busy) return;
  busy = true;
  const stillHere = () => isDriveAttemptCurrent(startedOwner, startedGen, currentBookOwner(), generation, isSampleMode());
  try {
    const { passphraseKey } = driveKeysForOwner(startedOwner);
    const passphrase = await SecureStore.getItemAsync(passphraseKey);
    if (!stillHere()) return;
    if (!passphrase) throw new DriveError("signed-out");
    const db = getDb();
    if (!hasBookRecords(db)) throw new DriveError("failed");
    const at = nowIso();
    const text = await writeBackup(db, { exportedAt: at, passphrase, randomBytes });
    if (!stillHere()) return;
    const spot = await saveToDrive(await api(startedOwner), current, text);
    if (!stillHere()) return;
    setOwnerState(startedOwner, {
      ...current,
      ...spot,
      ownerId: startedOwner,
      lastAt: at,
      lastFingerprint: bookFingerprint(db),
      foundAt: at,
      deciding: false,
      problem: null,
    });
    act((latest) => markBackedUp(latest, at));
  } catch (error) {
    if (stillHere()) {
      setOwnerState(startedOwner, { ...current, problem: problemOf(error) });
    }
    throw error;
  } finally {
    busy = false;
  }
}

/** Run when the app opens or comes back: refreshes only the active owner's Drive backup when eligible. */
export async function dailyDriveBackup(): Promise<void> {
  if (!driveAvailable || isSampleMode() || !isBookReady()) return;
  const owner = currentBookOwner();
  const current = byOwner.get(owner) ?? null;
  if (!canAutoBackupDrive(current, owner, getDb(), isBookReady(), isSampleMode())) return;
  if (!current || !driveBackupDue(getDb(), { at: current.lastAt, fingerprint: current.lastFingerprint }, nowIso())) return;
  try {
    await backupToDrive();
  } catch {
    // Kept in `problem` and shown on the backup screen; the next open tries again.
  }
}

/** The active owner's backup file text and saved passphrase. */
export async function fetchDriveBackup(): Promise<{ text: string; passphrase: string | null }> {
  if (!SecureStore || isSampleMode() || !isBookReady()) throw new DriveError("failed");
  const startedOwner = currentBookOwner();
  const startedGen = generation;
  const current = driveStateForOwner(byOwner.get(startedOwner) ?? null, startedOwner);
  if (!current) throw new DriveError("failed");
  const drive = await api(startedOwner);
  const found = current.fileId ? current : await latestDriveBackup(drive);
  if (!isDriveAttemptCurrent(startedOwner, startedGen, currentBookOwner(), generation, isSampleMode())) {
    throw new DriveError("cancelled");
  }
  if (!found?.fileId) throw new DriveError("no-backup");
  const text = await readFromDrive(drive, found.fileId);
  const passphrase = await SecureStore.getItemAsync(driveKeysForOwner(startedOwner).passphraseKey);
  if (!isDriveAttemptCurrent(startedOwner, startedGen, currentBookOwner(), generation, isSampleMode())) {
    throw new DriveError("cancelled");
  }
  return { text, passphrase };
}

/** After a restore from Drive: this phone now holds what Drive holds for the active owner. */
export function noteDriveRestored(): void {
  if (isSampleMode() || !isBookReady()) return;
  const owner = currentBookOwner();
  const current = driveStateForOwner(byOwner.get(owner) ?? null, owner);
  if (!current) return;
  setOwnerState(owner, {
    ...current,
    deciding: false,
    lastAt: current.foundAt ?? nowIso(),
    lastFingerprint: bookFingerprint(getDb()),
    problem: null,
  });
}

/** Stops backing up for the active owner and forgets only that owner's sign-in on this phone. */
export async function disconnectDrive(): Promise<void> {
  const owner = currentBookOwner();
  generation++;
  const keys = driveKeysForOwner(owner);
  const refreshToken = await SecureStore?.getItemAsync(keys.signInKey).catch(() => null);
  accessByOwner.delete(owner);
  setOwnerState(owner, null);
  await SecureStore?.deleteItemAsync(keys.signInKey).catch(() => {});
  await SecureStore?.deleteItemAsync(keys.passphraseKey).catch(() => {});
  if (refreshToken) await endSignIn(fetcher, refreshToken).catch(() => {});
}
