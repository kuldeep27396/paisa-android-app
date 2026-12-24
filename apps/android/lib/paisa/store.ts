import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { buildSampleDb } from "../sample-data";
import { emptyDb, type Db } from "./db";
import { todayIso } from "./utils/date";

const KEY = "paisa.db.v1";

let db: Db = emptyDb();
let hydrated = false;
/** A made-up book shown instead of the saved one, for store screenshots. Held in memory only. */
let sample: Db | null = null;
const listeners = new Set<() => void>();

function emit() {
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

/** Reads what was saved on this phone. Runs once, before the first screen. */
export async function hydrate(): Promise<void> {
  if (hydrated) return;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Db;
      if (parsed && parsed.version === 1) db = { ...emptyDb(), ...parsed, settings: { ...emptyDb().settings, ...parsed.settings } };
    }
  } catch {
    // An unreadable save starts fresh rather than blocking the app.
  }
  hydrated = true;
  emit();
}

export const getDb = (): Db => sample ?? db;
export const isSampleMode = (): boolean => sample !== null;
export function useSampleMode(): boolean {
  return useSyncExternalStore(subscribe, isSampleMode, isSampleMode);
}

/** Opened by a link carrying `lovable-sample-data=1`; `=0` or a restart turns it off. Nothing saved is touched. */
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
  emit();
  AsyncStorage.setItem(KEY, JSON.stringify(db)).catch(() => {});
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
