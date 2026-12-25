import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { buildSampleDb } from "../sample-data";
import { adoptBook, adoptRestoredBook, freshBook, GUEST_OWNER, hasBookRecords, legacyOwner, ownerOf, swapBooks } from "./books";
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
let unreadable: { owner: string; raw: string } | null = null;
let hasGood = false;

export interface SaveStatus {
  /** The last save could not be written. Changes are still shown, and retrying writes them again. */
  failed: boolean;
  /** The saved book could not be read. Nothing overwrites it until the person chooses below. */
  unreadable: boolean;
  /** A last-good copy of this book exists to restore. */
  hasGood: boolean;
}

let saveStatus: SaveStatus = { failed: false, unreadable: false, hasGood: false };
function refreshSaveStatus(): void {
  const next = { failed: saveFailed, unreadable: unreadable !== null, hasGood };
  if (next.failed !== saveStatus.failed || next.unreadable !== saveStatus.unreadable || next.hasGood !== saveStatus.hasGood) saveStatus = next;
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

/** Writes one snapshot after every earlier one. A failure is remembered and shown; the last good copy stays put. */
function persist(owner: string, snapshot: Db): void {
  if (unreadable?.owner === owner) return;
  const raw = JSON.stringify(snapshot);
  saveChain = saveChain
    .then(async () => {
      if (unreadable?.owner === owner) return;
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
  try {
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify({ activeOwner, owners: [...known] }));
  } catch {
    // The books themselves are saved per owner; a lost index is rebuilt from the sign-in on next open.
  }
}

/** The saved book for an owner, from memory or storage. Null when there is none, or when it cannot be read (see `unreadable`). */
async function loadOwner(owner: string): Promise<Db | null> {
  const hit = cache.get(owner);
  if (hit) return hit;
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(bookKey(owner));
  } catch {
    raw = null;
  }
  if (!raw) return null;
  const parsed = parseBook(raw);
  if (!parsed) {
    unreadable = { owner, raw };
    try {
      hasGood = (await AsyncStorage.getItem(goodKey(owner))) !== null;
    } catch {
      hasGood = false;
    }
    return null;
  }
  if (parsed.ownerId && parsed.ownerId !== owner) {
    // A copy left under the wrong key by an interrupted switch: it belongs to its own book, not this one.
    cache.set(parsed.ownerId, { ...parsed });
    known.add(parsed.ownerId);
    return null;
  }
  const owned = { ...parsed, ownerId: owner };
  cache.set(owner, owned);
  known.add(owner);
  return owned;
}

/** Reads the saved book for the signed-in person (or the guest book). Runs once, before the first screen. */
export async function hydrate(sessionOwner?: string | null): Promise<void> {
  if (hydrated) return;
  try {
    let indexActive: string | null = null;
    let hadIndex = false;
    try {
      const rawIndex = await AsyncStorage.getItem(INDEX_KEY);
      if (rawIndex) {
        hadIndex = true;
        const index = JSON.parse(rawIndex) as { activeOwner?: string; owners?: string[] };
        if (typeof index.activeOwner === "string") indexActive = index.activeOwner;
        for (const owner of index.owners ?? []) known.add(owner);
      }
    } catch {
      // No usable index: the legacy book (or a fresh one) decides below.
    }
    const target = sessionOwner ?? indexActive ?? GUEST_OWNER;
    let loaded = await loadOwner(target);
    if (!loaded && !unreadable && !hadIndex) {
      // A phone upgrading from the single-book version: its book keeps the owner it was last used under.
      const legacyRaw = await AsyncStorage.getItem(LEGACY_KEY).catch(() => null);
      if (legacyRaw) {
        const parsed = parseBook(legacyRaw);
        if (!parsed) {
          unreadable = { owner: target, raw: legacyRaw };
        } else {
          const lOwner = legacyOwner(parsed, sessionOwner ?? null);
          const owned = { ...parsed, ownerId: lOwner };
          cache.set(lOwner, owned);
          known.add(lOwner);
          if (lOwner === target) loaded = owned;
          else loaded = (await loadOwner(target)) ?? freshBook(target, owned);
          try {
            await AsyncStorage.setItem(goodKey(lOwner), JSON.stringify(owned));
          } catch {
            // Kept in memory either way; the legacy copy on disk is untouched.
          }
        }
      }
    }
    activeOwner = target;
    db = unreadable ? (cache.get(target) ?? freshBook(target)) : (loaded ?? freshBook(target));
    cache.set(target, db);
    known.add(target);
    // Land the book under its owner key now: a migrated legacy book and a fresh book exist only in
    // memory until this write. Unreadable books are skipped by `persist` itself.
    persist(activeOwner, db);
    await saveChain;
    await persistIndex();
  } catch {
    // Storage itself refused: open on an empty guest book in memory rather than block the app.
    // Saves queue as usual and surface through the save status if they keep failing.
  }
  hydrated = true;
  emit();
}

export const getDb = (): Db => sample ?? db;
export const isSampleMode = (): boolean => sample !== null;
export function useSampleMode(): boolean {
  return useSyncExternalStore(subscribe, isSampleMode, isSampleMode);
}

/** Opened by a link carrying `sample-data=1`; `=0` or a restart turns it off. Nothing saved is touched. */
export function setSampleMode(on: boolean): void {
  if (on === (sample !== null)) return;
  sample = on ? buildSampleDb(todayIso()) : null;
  emit();
}

/** Applies one change. A rule that says no throws, and nothing is saved. */
export function act(change: (current: Db) => Db): void {
  if (sample) {
    sample = change(sample);
    emit();
    return;
  }
  const next = change(db);
  if (next === db) return;
  db = next;
  cache.set(activeOwner, db);
  emit();
  persist(activeOwner, db);
}

/** Like `act`, for changes that also hand something back (the new expense, the new person). */
export function actWith<T>(change: (current: Db) => { db: Db } & T): T {
  const result = change(getDb());
  act(() => result.db);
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
export async function activateBook(owner: string, mode: "switch" | "attachGuest" | "swapGuest" = "switch"): Promise<void> {
  if (sample) return;
  const current = ownerOf(db);
  if (mode === "switch" && current === owner) {
    activeOwner = owner;
    return;
  }
  cache.set(current, db);
  known.add(current);
  persist(current, db);
  if (mode === "attachGuest" && current === GUEST_OWNER) {
    const adopted = adoptBook(db, owner);
    const freshGuest = freshBook(GUEST_OWNER, db);
    cache.set(owner, adopted);
    cache.set(GUEST_OWNER, freshGuest);
    known.add(owner);
    db = adopted;
    activeOwner = owner;
    if (unreadable?.owner === GUEST_OWNER) unreadable = null;
    persist(GUEST_OWNER, freshGuest);
    persist(owner, adopted);
  } else if (mode === "swapGuest" && current === GUEST_OWNER) {
    const swapped = swapBooks(db, await loadOwner(owner), owner);
    cache.set(owner, swapped.account);
    cache.set(GUEST_OWNER, swapped.guest);
    known.add(owner);
    db = swapped.account;
    activeOwner = owner;
    persist(owner, swapped.account);
    persist(GUEST_OWNER, swapped.guest);
  } else {
    const existing = await loadOwner(owner);
    db = existing ?? freshBook(owner, db);
    activeOwner = owner;
    cache.set(owner, db);
    known.add(owner);
    persist(owner, db);
  }
  await saveChain;
  await persistIndex();
  emit();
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
  persist(activeOwner, adopted);
  emit();
}

// ───────── saving health: failures are shown, unreadable books are never overwritten ─────────

export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(subscribe, () => saveStatus, () => saveStatus);
}

/** Writes the open book again now. */
export function retrySave(): void {
  if (sample) return;
  saveFailed = false;
  persist(activeOwner, db);
  emit();
}

/** The unreadable saved text, for offering it back to the person as a file. */
export const damagedSaveRaw = (): string | null => unreadable?.raw ?? null;

/** Opens the last good copy instead of the unreadable book. The damaged text stays untouched until this is chosen. */
export async function restoreLastGood(): Promise<boolean> {
  if (sample) return false;
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(goodKey(activeOwner));
  } catch {
    raw = null;
  }
  const parsed = raw ? parseBook(raw) : null;
  if (!parsed) return false;
  db = { ...parsed, ownerId: activeOwner };
  cache.set(activeOwner, db);
  unreadable = null;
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
  persist(activeOwner, db);
  emit();
}
