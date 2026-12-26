import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { buildSampleDb } from "../sample-data";
import {
  adoptBook,
  adoptRestoredBook,
  collectBookReceipts,
  freshBook,
  GUEST_OWNER,
  hasBookRecords,
  legacyOwner,
  ownerOf,
  removableReceipts,
  swapBooks,
} from "./books";
import { emptyDb, type Db } from "./db";
import { todayIso } from "./utils/date";

export { GUEST_OWNER };

// One book per owner (an account id, or "guest"), each under its own key, plus a small index of
// which owners exist and which book is open. Saves go through one queue so overlapping writes can
// never land out of order, and every successful save also lands in that owner's "last good" copy:
// an unreadable book is left exactly as it is, never overwritten with an empty one.

const LEGACY_KEY = "paisa.db.v1";
const INDEX_KEY = "paisa.db.owners.v1";
const bookKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.v1`;
const goodKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.good.v1`;

export type BookRead =
  | { kind: "found"; book: Db }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "damaged"; raw: string };

export type ActivateResult = { ok: true } | { ok: false; reason: "failed" | "damaged" };

let db: Db = emptyDb(GUEST_OWNER);
let activeOwner = GUEST_OWNER;
let hydrated = false;
/** A made-up book shown instead of the saved one, for store screenshots. Held in memory only. */
let sample: Db | null = null;
const cache = new Map<string, Db>();
const known = new Set<string>([GUEST_OWNER]);
const listeners = new Set<() => void>();

let saveChain: Promise<void> = Promise.resolve();
let saveFailed = false;
let readFailed: { owner: string; sessionOwner?: string | null; mode: "hydrate" | "switch" | "attachGuest" | "swapGuest" } | null = null;
let unreadable: { owner: string; raw: string } | null = null;
let hasGood = false;
let indexReadable = true;
const suppressedOwners = new Set<string>();

export interface SaveStatus {
  /** The last save could not be written. Changes are still shown, and retrying writes them again. */
  failed: boolean;
  /** The saved book could not be parsed. Nothing overwrites it until the person chooses below. */
  unreadable: boolean;
  /** Reading storage failed (transient error). Retry opening re-reads without writing a blank snapshot. */
  readFailed: boolean;
  /** A valid last-good copy of this book (belonging to this owner) exists to restore. */
  hasGood: boolean;
}

let saveStatus: SaveStatus = { failed: false, unreadable: false, readFailed: false, hasGood: false };
function refreshSaveStatus(): void {
  const next = {
    failed: saveFailed,
    unreadable: unreadable !== null,
    readFailed: readFailed !== null,
    hasGood,
  };
  if (
    next.failed !== saveStatus.failed ||
    next.unreadable !== saveStatus.unreadable ||
    next.readFailed !== saveStatus.readFailed ||
    next.hasGood !== saveStatus.hasGood
  ) {
    saveStatus = next;
  }
}

function emit() {
  refreshSaveStatus();
  for (const listener of listeners) listener();
}

export function subscribeDb(listener: () => void) {
  return subscribe(listener);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function parseBook(raw: string): Db | null {
  try {
    const parsed = JSON.parse(raw) as Db;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.people) || !Array.isArray(parsed.expenses)) return null;
    return { ...emptyDb(), ...parsed, settings: { ...emptyDb().settings, ...parsed.settings } };
  } catch {
    return null;
  }
}

function parseOwnerBook(raw: string, owner: string): Db | null {
  const parsed = parseBook(raw);
  if (!parsed) return null;
  if (parsed.ownerId && parsed.ownerId !== owner) return null;
  return { ...parsed, ownerId: owner };
}

function canWriteOwner(owner: string): boolean {
  if (unreadable?.owner === owner) return false;
  if (readFailed?.owner === owner) return false;
  if (suppressedOwners.has(owner)) return false;
  return true;
}

/** Writes one snapshot after every earlier one. A failure is remembered and shown; the last good copy stays put. */
function persist(owner: string, snapshot: Db): void {
  if (!canWriteOwner(owner)) return;
  const raw = JSON.stringify(snapshot);
  saveChain = saveChain
    .then(async () => {
      if (!canWriteOwner(owner)) return;
      try {
        await AsyncStorage.setItem(goodKey(owner), raw);
        await AsyncStorage.setItem(bookKey(owner), raw);
        hasGood = true;
        if (saveFailed) {
          saveFailed = false;
          emit();
        }
      } catch {
        saveFailed = true;
        emit();
      }
    })
    .catch(() => {});
}

async function persistIndex(): Promise<void> {
  if (!indexReadable) return;
  try {
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify({ activeOwner, owners: [...known] }));
  } catch {
    // The books themselves are saved per owner; a lost index is rebuilt from the sign-in on next open.
  }
}

async function readGoodCopy(owner: string): Promise<Db | null> {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(goodKey(owner));
  } catch {
    return null;
  }
  return raw ? parseOwnerBook(raw, owner) : null;
}

async function checkHasGood(owner: string): Promise<boolean> {
  return (await readGoodCopy(owner)) !== null;
}

/** Reads an owner's book from memory or storage, distinguishing missing, failed, damaged and valid states. */
async function loadOwner(owner: string, opts: { bypassCache?: boolean } = {}): Promise<BookRead> {
  if (!opts.bypassCache) {
    const hit = cache.get(owner);
    if (hit && !suppressedOwners.has(owner)) return { kind: "found", book: hit };
  }
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(bookKey(owner));
  } catch {
    return { kind: "failed" };
  }
  if (raw === null) return { kind: "missing" };
  const parsed = parseBook(raw);
  if (!parsed) return { kind: "damaged", raw };
  if (parsed.ownerId && parsed.ownerId !== owner) {
    // A copy left under the wrong key by an interrupted switch: it belongs to its own book, not this one.
    cache.set(parsed.ownerId, { ...parsed });
    known.add(parsed.ownerId);
    return { kind: "missing" };
  }
  const owned = { ...parsed, ownerId: owner };
  cache.set(owner, owned);
  known.add(owner);
  suppressedOwners.delete(owner);
  return { kind: "found", book: owned };
}

/** Reads the saved book for the signed-in person (or the guest book). Runs once, before the first screen. */
export async function hydrate(sessionOwner?: string | null): Promise<void> {
  if (hydrated) return;
  const fallbackTarget = sessionOwner ?? GUEST_OWNER;
  try {
    let indexActive: string | null = null;
    let hadIndex = false;
    try {
      const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
      indexReadable = true;
      if (rawIndex) {
        hadIndex = true;
        const index = JSON.parse(rawIndex) as { activeOwner?: string; owners?: string[] };
        if (typeof index.activeOwner === "string") indexActive = index.activeOwner;
        for (const owner of index.owners ?? []) known.add(owner);
      }
    } catch {
      // Do not guess absence or overwrite any book when the index cannot be read.
      indexReadable = false;
      activeOwner = fallbackTarget;
      db = freshBook(fallbackTarget);
      suppressedOwners.add(fallbackTarget);
      readFailed = { owner: fallbackTarget, sessionOwner: sessionOwner ?? null, mode: "hydrate" };
      hydrated = true;
      emit();
      return;
    }

    const target = sessionOwner ?? indexActive ?? GUEST_OWNER;
    const loaded = await loadOwner(target, { bypassCache: true });
    if (loaded.kind === "failed") {
      activeOwner = target;
      db = freshBook(target);
      suppressedOwners.add(target);
      readFailed = { owner: target, sessionOwner: sessionOwner ?? null, mode: "hydrate" };
      hydrated = true;
      emit();
      return;
    }
    if (loaded.kind === "damaged") {
      activeOwner = target;
      db = cache.get(target) ?? freshBook(target);
      unreadable = { owner: target, raw: loaded.raw };
      hasGood = await checkHasGood(target);
      hydrated = true;
      emit();
      return;
    }

    let resolved: Db | null = loaded.kind === "found" ? loaded.book : null;
    let migrated = false;
    if (!resolved && !hadIndex) {
      // A phone upgrading from the single-book version: its book keeps the owner it was last used under.
      let legacyRaw: string | null;
      try {
        legacyRaw = await AsyncStorage.getItem(LEGACY_KEY);
      } catch {
        activeOwner = target;
        db = freshBook(target);
        suppressedOwners.add(target);
        readFailed = { owner: target, sessionOwner: sessionOwner ?? null, mode: "hydrate" };
        hydrated = true;
        emit();
        return;
      }
      if (legacyRaw !== null) {
        const parsed = parseBook(legacyRaw);
        if (!parsed) {
          activeOwner = target;
          db = freshBook(target);
          unreadable = { owner: target, raw: legacyRaw };
          hasGood = await checkHasGood(target);
          hydrated = true;
          emit();
          return;
        }
        const lOwner = legacyOwner(parsed, sessionOwner ?? null);
        const owned = { ...parsed, ownerId: lOwner };
        cache.set(lOwner, owned);
        known.add(lOwner);
        if (lOwner === target) {
          resolved = owned;
          migrated = true;
        } else {
          resolved = freshBook(target, owned);
          migrated = true;
        }
        try {
          await AsyncStorage.setItem(goodKey(lOwner), JSON.stringify(owned));
        } catch {
          // Kept in memory either way; the legacy copy on disk is untouched.
        }
      }
    }

    unreadable = null;
    readFailed = null;
    hasGood = false;
    suppressedOwners.delete(target);
    activeOwner = target;
    const createdFresh = resolved === null;
    db = resolved ?? freshBook(target);
    cache.set(target, db);
    known.add(target);
    // Avoid spurious writes when opening an existing valid book.
    if (migrated || createdFresh) {
      persist(activeOwner, db);
      await saveChain;
      await persistIndex();
    }
  } catch {
    activeOwner = fallbackTarget;
    db = freshBook(fallbackTarget);
    suppressedOwners.add(fallbackTarget);
    readFailed = { owner: fallbackTarget, sessionOwner: sessionOwner ?? null, mode: "hydrate" };
  }
  hydrated = true;
  emit();
}

export const getDb = (): Db => sample ?? db;
export const isSampleMode = (): boolean => sample !== null;
export const isBookReady = (): boolean => hydrated && readFailed === null && unreadable === null;
export const getSaveStatus = (): SaveStatus => saveStatus;

export function useSampleMode(): boolean {
  return useSyncExternalStore(subscribe, isSampleMode, isSampleMode);
}

/** Opened by a link carrying `sample-data=1`; `=0` or a restart turns it off. Nothing saved is touched. */
export function setSampleMode(on: boolean): void {
  if (on === (sample !== null)) return;
  sample = on ? buildSampleDb(todayIso()) : null;
  emit();
}

/** Applies one change. A rule that says no throws, and nothing is saved. Returns false when the open book cannot be written, so nothing was saved. */
export function act(change: (current: Db) => Db): boolean {
  if (sample) {
    sample = change(sample);
    emit();
    return true;
  }
  if (!canWriteOwner(activeOwner)) return false;
  const next = change(db);
  if (next === db) return true;
  db = next;
  cache.set(activeOwner, db);
  emit();
  persist(activeOwner, db);
  return true;
}

/** Like `act`, for changes that also hand something back (the new expense, the new person). Throws instead of reporting a save that was never written. */
export function actWith<T>(change: (current: Db) => { db: Db } & T): T {
  const result = change(getDb());
  if (!act(() => result.db)) throw new Error('Your records could not be saved just now. Try again.');
  return result;
}

export function useDb(): Db {
  return useSyncExternalStore(subscribe, getDb, getDb);
}

export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, () => hydrated, () => hydrated);
}

// ───────── whose book is open ─────────

export const currentBookOwner = (): string => ownerOf(getDb());
export const hasCurrentBookRecords = (): boolean => hasBookRecords(getDb());
/** A book for this owner was saved on this phone before (so signing in opens it rather than asking about the guest book). */
export const storedBookExists = (owner: string): boolean => known.has(owner);

/**
 * Opens another owner's book, preserving the one that is open. "switch" opens the saved book (or
 * starts fresh); "attachGuest" makes the guest book that owner's; "swapGuest" trades the guest
 * book with the owner's saved book. The last two are only offered after the person chose them.
 */
export async function activateBook(
  owner: string,
  mode: "switch" | "attachGuest" | "swapGuest" = "switch",
  opts: { hideOnFailure?: boolean } = {},
): Promise<ActivateResult> {
  if (sample) return { ok: true };
  const current = activeOwner;
  if (mode === "switch" && current === owner && readFailed === null && unreadable === null) {
    return { ok: true };
  }

  // Drain any pending write for the departing owner before reading the next (never re-write an unchanged book).
  if (canWriteOwner(current)) {
    cache.set(current, db);
    known.add(current);
    await saveChain;
  }

  if (mode === "attachGuest" && current === GUEST_OWNER) {
    if (!canWriteOwner(GUEST_OWNER)) return { ok: false, reason: unreadable ? "damaged" : "failed" };
    const existingTarget = await loadOwner(owner, { bypassCache: true });
    if (existingTarget.kind === "failed") return { ok: false, reason: "failed" };
    const adopted = adoptBook(db, owner);
    const freshGuest = freshBook(GUEST_OWNER, db);
    suppressedOwners.delete(owner);
    suppressedOwners.delete(GUEST_OWNER);
    unreadable = null;
    readFailed = null;
    hasGood = false;
    cache.set(owner, adopted);
    cache.set(GUEST_OWNER, freshGuest);
    known.add(owner);
    db = adopted;
    activeOwner = owner;
    persist(GUEST_OWNER, freshGuest);
    persist(owner, adopted);
    await saveChain;
    await persistIndex();
    emit();
    return { ok: true };
  }

  if (mode === "swapGuest" && current === GUEST_OWNER) {
    if (!canWriteOwner(GUEST_OWNER)) return { ok: false, reason: unreadable ? "damaged" : "failed" };
    const targetRead = await loadOwner(owner, { bypassCache: true });
    if (targetRead.kind === "failed") return { ok: false, reason: "failed" };
    if (targetRead.kind === "damaged") return { ok: false, reason: "damaged" };
    const swapped = swapBooks(db, targetRead.kind === "found" ? targetRead.book : null, owner);
    suppressedOwners.delete(owner);
    suppressedOwners.delete(GUEST_OWNER);
    unreadable = null;
    readFailed = null;
    hasGood = false;
    cache.set(owner, swapped.account);
    cache.set(GUEST_OWNER, swapped.guest);
    known.add(owner);
    db = swapped.account;
    activeOwner = owner;
    persist(owner, swapped.account);
    persist(GUEST_OWNER, swapped.guest);
    await saveChain;
    await persistIndex();
    emit();
    return { ok: true };
  }

  const targetRead = await loadOwner(owner, { bypassCache: true });
  if (targetRead.kind === "failed") {
    if (opts.hideOnFailure) {
      db = freshBook(owner);
      activeOwner = owner;
      suppressedOwners.add(owner);
      readFailed = { owner, mode: "switch" };
      emit();
    }
    return { ok: false, reason: "failed" };
  }
  if (targetRead.kind === "damaged") {
    if (opts.hideOnFailure) {
      db = freshBook(owner);
      activeOwner = owner;
      unreadable = { owner, raw: targetRead.raw };
      hasGood = await checkHasGood(owner);
      emit();
    }
    return { ok: false, reason: "damaged" };
  }

  unreadable = null;
  readFailed = null;
  hasGood = false;
  suppressedOwners.delete(owner);
  const createdFresh = targetRead.kind === "missing";
  db = targetRead.kind === "found" ? targetRead.book : freshBook(owner, db);
  activeOwner = owner;
  cache.set(owner, db);
  known.add(owner);
  if (createdFresh) {
    persist(owner, db);
    await saveChain;
    await persistIndex();
  } else {
    await persistIndex();
  }
  emit();
  return { ok: true };
}

export interface DeleteOwnerResult {
  ok: boolean;
  /** Filenames proven unreferenced by any surviving primary, recovery, cache or legacy book. */
  removableReceipts: string[];
  /** True when every surviving book was readable and included in the receipt inventory. */
  inventoryComplete: boolean;
  /** True when an owned legacy copy was cleared too. */
  legacyCleared: boolean;
}

/**
 * Explicitly deletes one owner's saved primary, recovery, cache and index entries (and legacy copy
 * only if it belongs to that owner). Never writes the cleared snapshot as the guest book.
 */
export async function deleteOwnerBook(owner: string): Promise<DeleteOwnerResult> {
  if (sample) return { ok: true, removableReceipts: [], inventoryComplete: true, legacyCleared: false };
  await saveChain;

  const departingFiles = new Set<string>();
  const survivingFiles = new Set<string>();
  let inventoryComplete = true;

  // Capture departing owner's receipts from cache, primary and recovery copy.
  if (cache.has(owner)) {
    for (const f of collectBookReceipts(cache.get(owner))) departingFiles.add(f);
  }
  try {
    const rawPrimary = await AsyncStorage.getItem(bookKey(owner));
    if (rawPrimary) {
      const parsed = parseBook(rawPrimary);
      if (parsed && (!parsed.ownerId || parsed.ownerId === owner)) {
        for (const f of collectBookReceipts(parsed)) departingFiles.add(f);
      } else {
        inventoryComplete = false;
      }
    }
  } catch {
    inventoryComplete = false;
  }
  try {
    const rawGood = await AsyncStorage.getItem(goodKey(owner));
    if (rawGood) {
      const parsed = parseBook(rawGood);
      if (parsed && (!parsed.ownerId || parsed.ownerId === owner)) {
        for (const f of collectBookReceipts(parsed)) departingFiles.add(f);
      } else {
        inventoryComplete = false;
      }
    }
  } catch {
    inventoryComplete = false;
  }

  // Check legacy key ownership and receipts.
  let clearLegacy = false;
  try {
    const legacyRaw = await AsyncStorage.getItem(LEGACY_KEY);
    if (legacyRaw) {
      const parsed = parseBook(legacyRaw);
      if (!parsed) {
        inventoryComplete = false;
      } else if (legacyOwner(parsed, null) === owner) {
        clearLegacy = true;
        for (const f of collectBookReceipts(parsed)) departingFiles.add(f);
      } else {
        for (const f of collectBookReceipts(parsed)) survivingFiles.add(f);
      }
    }
  } catch {
    inventoryComplete = false;
  }

  // Include every surviving owner's cache, primary and recovery copy in the reference inventory.
  const ownersToCheck = new Set<string>(known);
  try {
    const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
    if (rawIndex) {
      const idx = JSON.parse(rawIndex) as { owners?: string[] };
      for (const id of idx.owners ?? []) ownersToCheck.add(id);
    }
  } catch {
    inventoryComplete = false;
  }

  for (const other of ownersToCheck) {
    if (other === owner) continue;
    if (cache.has(other)) {
      for (const f of collectBookReceipts(cache.get(other))) survivingFiles.add(f);
    }
    for (const key of [bookKey(other), goodKey(other)]) {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (!raw) continue;
        const parsed = parseBook(raw);
        if (!parsed) {
          inventoryComplete = false;
          continue;
        }
        for (const f of collectBookReceipts(parsed)) survivingFiles.add(f);
      } catch {
        inventoryComplete = false;
      }
    }
  }

  // Remove only the departing owner's keys (plus legacy if owned by this exact owner).
  let removeFailed = false;
  for (const key of [bookKey(owner), goodKey(owner)]) {
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      removeFailed = true;
    }
  }
  let legacyCleared = false;
  if (clearLegacy) {
    try {
      await AsyncStorage.removeItem(LEGACY_KEY);
      legacyCleared = true;
    } catch {
      removeFailed = true;
    }
  }
  if (removeFailed) {
    return { ok: false, removableReceipts: [], inventoryComplete: false, legacyCleared };
  }

  // Update in-memory state and index without writing the deleted book as guest.
  cache.delete(owner);
  suppressedOwners.delete(owner);
  if (owner !== GUEST_OWNER) known.delete(owner);
  if (unreadable?.owner === owner) {
    unreadable = null;
    hasGood = false;
  }
  if (readFailed?.owner === owner) readFailed = null;

  if (owner === GUEST_OWNER) {
    db = freshBook(GUEST_OWNER);
    activeOwner = GUEST_OWNER;
    cache.set(GUEST_OWNER, db);
    known.add(GUEST_OWNER);
    await persistIndex();
  } else {
    const guestRead = await loadOwner(GUEST_OWNER, { bypassCache: true });
    if (guestRead.kind === "found") {
      db = guestRead.book;
      activeOwner = GUEST_OWNER;
      cache.set(GUEST_OWNER, db);
      suppressedOwners.delete(GUEST_OWNER);
    } else if (guestRead.kind === "missing") {
      db = freshBook(GUEST_OWNER);
      activeOwner = GUEST_OWNER;
      cache.set(GUEST_OWNER, db);
      suppressedOwners.delete(GUEST_OWNER);
    } else if (guestRead.kind === "damaged") {
      db = freshBook(GUEST_OWNER);
      activeOwner = GUEST_OWNER;
      unreadable = { owner: GUEST_OWNER, raw: guestRead.raw };
      hasGood = await checkHasGood(GUEST_OWNER);
    } else {
      db = freshBook(GUEST_OWNER);
      activeOwner = GUEST_OWNER;
      suppressedOwners.add(GUEST_OWNER);
      readFailed = { owner: GUEST_OWNER, mode: "switch" };
    }
    await persistIndex();
  }

  emit();
  return {
    ok: true,
    removableReceipts: removableReceipts(departingFiles, survivingFiles, inventoryComplete),
    inventoryComplete,
    legacyCleared,
  };
}

/** Replaces the open book with a restored backup, under the current owner and with no server marks carried over. */
export function replaceBook(incoming: Db): void {
  if (sample) {
    sample = incoming;
    emit();
    return;
  }
  const adopted = adoptRestoredBook(incoming, db, activeOwner);
  db = adopted;
  cache.set(activeOwner, adopted);
  unreadable = null;
  readFailed = null;
  suppressedOwners.delete(activeOwner);
  persist(activeOwner, adopted);
  emit();
}

// ───────── saving health: failures are shown, unreadable books are never overwritten ─────────

export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(subscribe, () => saveStatus, () => saveStatus);
}

/** Retries reading a book that failed to open. Never writes a blank snapshot over storage. */
export async function retryOpen(): Promise<boolean> {
  if (!readFailed) return true;
  const pending = readFailed;
  if (pending.mode === "hydrate") {
    hydrated = false;
    readFailed = null;
    suppressedOwners.delete(pending.owner);
    await hydrate(pending.sessionOwner ?? pending.owner);
    return readFailed === null;
  }
  const res = await activateBook(pending.owner, pending.mode, { hideOnFailure: true });
  return res.ok;
}

/** Writes the open book again now. Ignored while a book is unreadable or failed to open. */
export function retrySave(): void {
  if (sample || !canWriteOwner(activeOwner)) return;
  saveFailed = false;
  persist(activeOwner, db);
  emit();
}

/** The unreadable saved text for the active owner only, for offering it back as a file. */
export const damagedSaveRaw = (): string | null =>
  unreadable && unreadable.owner === activeOwner ? unreadable.raw : null;

/** Opens the last good copy instead of the unreadable book (only if it belongs to this owner). */
export async function restoreLastGood(): Promise<boolean> {
  if (sample) return false;
  const parsed = await readGoodCopy(activeOwner);
  if (!parsed) return false;
  db = parsed;
  cache.set(activeOwner, db);
  unreadable = null;
  readFailed = null;
  suppressedOwners.delete(activeOwner);
  persist(activeOwner, db);
  emit();
  return true;
}

/** Starts the open book again from empty. Only ever called after the person confirms it. */
export function startFreshBook(): void {
  if (sample) return;
  db = freshBook(activeOwner);
  cache.set(activeOwner, db);
  unreadable = null;
  readFailed = null;
  suppressedOwners.delete(activeOwner);
  persist(activeOwner, db);
  emit();
}

/** Resets in-memory store state for unit tests simulating cold restarts. */
export function resetStoreForTests(): void {
  db = emptyDb(GUEST_OWNER);
  activeOwner = GUEST_OWNER;
  hydrated = false;
  sample = null;
  cache.clear();
  known.clear();
  known.add(GUEST_OWNER);
  saveChain = Promise.resolve();
  saveFailed = false;
  readFailed = null;
  unreadable = null;
  hasGood = false;
  indexReadable = true;
  suppressedOwners.clear();
  saveStatus = { failed: false, unreadable: false, readFailed: false, hasGood: false };
}
