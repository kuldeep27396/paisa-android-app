import { hasBookRecords } from '../books';
import type { Db } from '../db';

/** Owner-bound metadata for an optional phone-to-Google Drive connection. */
export interface OwnedDriveMeta {
  /** The Paisa owner id (or "guest") that connected this Drive, or null for legacy pre-owner state. */
  ownerId: string | null;
  email: string | null;
  deciding: boolean;
}

const safeOwnerKey = (ownerId: string): string => ownerId.replace(/[^a-zA-Z0-9_-]/g, '_');

/** Owner-scoped storage keys so credentials, passphrases and metadata never cross accounts. */
export function driveKeysForOwner(ownerId: string): { stateKey: string; signInKey: string; passphraseKey: string } {
  const suffix = safeOwnerKey(ownerId);
  return {
    stateKey: `paisa.drive.v2.${suffix}`,
    signInKey: `paisa.drive.signin.${suffix}`,
    passphraseKey: `paisa.drive.passphrase.${suffix}`,
  };
}

/** True for Drive metadata saved before owner binding existed; must reconnect explicitly. */
export const isLegacyDriveState = (state: Pick<OwnedDriveMeta, 'ownerId'> | null): boolean =>
  state !== null && state.ownerId === null;

/** Exposes Drive connection metadata only when it belongs to the active owner. */
export function driveStateForOwner<T extends OwnedDriveMeta>(state: T | null, activeOwner: string): T | null {
  if (!state) return null;
  return state.ownerId === activeOwner ? state : null;
}

/** Automatic Drive backups only run for a ready, non-sample, owner-matched book with no pending restore choice. */
export function canAutoBackupDrive<T extends OwnedDriveMeta>(
  state: T | null,
  activeOwner: string,
  db: Db,
  ready: boolean,
  sampleMode: boolean,
): boolean {
  if (!ready || sampleMode || !state) return false;
  if (state.ownerId !== activeOwner) return false;
  if (state.deciding) return false;
  return hasBookRecords(db);
}

/** Returns true only when an async Drive result still belongs to the same active owner and session generation. */
export const isDriveAttemptCurrent = (
  startedOwner: string,
  startedGeneration: number,
  currentOwner: string,
  currentGeneration: number,
  sampleMode: boolean,
): boolean => !sampleMode && startedOwner === currentOwner && startedGeneration === currentGeneration;
