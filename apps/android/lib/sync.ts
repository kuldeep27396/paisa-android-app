import { useCallback, useState, useSyncExternalStore } from "react";

import { linkFriend, mergeIncomingPayments } from "@/lib/paisa/social";
import { act, getDb, isSampleMode, subscribeDb, useDb } from "@/lib/paisa/store";
import { mergePulled } from "@/lib/paisa/sync/pull";
import { idempotencyKeyFor, markSynced, pendingEntities, syncStates, type SyncState } from "@/lib/paisa/sync/sync";
import { api, newIdempotencyKey } from "@/services/api";

import { isOnline, subscribeOnline, useOnline } from "./device/online";
import { getSession, useSession } from "./session";

// Sends what changed on this phone to the server, one record at a time, and brings back what changed there,
// whenever there is a sign-in and a connection.

let syncing: ReadonlySet<string> = new Set();
let running = false;
let failed = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export async function runSync(): Promise<void> {
  const userId = getSession()?.user.id;
  if (running || !userId || !isOnline() || isSampleMode()) return;
  running = true;
  failed = false;
  try {
    for (;;) {
      const next = pendingEntities(getDb())[0];
      if (!next || getSession()?.user.id !== userId) break;
      syncing = new Set([next.key]);
      emit();
      const keyed = idempotencyKeyFor(getDb(), next, newIdempotencyKey);
      act(() => keyed.db);
      await api.pushChange(next, keyed.key);
      // Signed out, or into another account, while the write was on its way: it was not confirmed for the book now open.
      if (getSession()?.user.id !== userId) break;
      act((current) => markSynced(current, next));
    }
  } catch {
    // Left as drafts; the next change, the next time the app opens or the connection returning tries again.
    failed = true;
  } finally {
    syncing = new Set();
    running = false;
    emit();
  }
}

// A server that always answers "there is more" must not keep the phone busy for ever.
const MAX_PAGES = 50;
let pulling: Promise<boolean> | null = null;

/**
 * Brings down everything that changed on the server since the last pull and writes it into the book, a page at a
 * time. A record with an unsent change on this phone is left alone (see `mergePulled`). Resolves false when nothing
 * could be fetched; what is on the phone is untouched then.
 */
export function pullFromServer(): Promise<boolean> {
  if (pulling) return pulling;
  if (!getSession() || !isOnline() || isSampleMode()) return Promise.resolve(false);
  pulling = (async () => {
    const userId = getSession()?.user.id;
    try {
      let complete = false;
      for (let page = 0; page < MAX_PAGES; page++) {
        const prevCursor = getDb().sync?.cursor;
        const pulled = await api.pullSync(prevCursor);
        // Signed out, or signed in as someone else, while the answer was on its way: it is not for this book.
        if (getSession()?.user.id !== userId) return false;
        let pageInvalid = false;
        act((current) => {
          const merged = mergePulled(current, pulled);
          pageInvalid = merged.pageInvalid === true;
          return merged.db;
        });
        if (pageInvalid) return false;
        if (!pulled.has_more) {
          complete = true;
          break;
        }
        // Stop immediately if a server returns a non-advancing cursor to avoid looping forever.
        if (prevCursor !== undefined && pulled.cursor === prevCursor) return false;
      }
      return complete;
    } catch {
      return false;
    }
  })().finally(() => {
    pulling = null;
  });
  return pulling;
}

/** Friends, payments and everything else that changed on the server while the app was closed or in the background. */
export async function refreshFromServer(): Promise<void> {
  const userId = getSession()?.user.id;
  if (!userId || !isOnline() || isSampleMode()) return;
  try {
    const [friends, payments] = await Promise.all([api.listFriends(), api.listIncomingPayments()]);
    // The account changed while these were on their way: they are not for the book now open.
    if (getSession()?.user.id !== userId) return;
    act((current) => mergeIncomingPayments(friends.reduce((db, friend) => linkFriend(db, friend).db, current), payments));
  } catch {
    // Shown the next time it works; nothing on the phone depends on it.
  }
  await pullFromServer();
}

/** Pulling a list down: send what is waiting, then fetch what is new. */
export async function syncNow(): Promise<void> {
  await runSync();
  await refreshFromServer();
}

/** For a list's pull-to-refresh. Signed out, there is nothing to fetch and the spinner goes straight away. */
export function usePullToSync(): { refreshing: boolean; onRefresh: () => void } {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void syncNow().finally(() => setRefreshing(false));
  }, []);
  return { refreshing, onRefresh };
}

let started = false;
/** Called once when the app opens. */
export function startSync(): void {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void runSync(), 600);
  };
  subscribeDb(soon);
  subscribeOnline(soon);
  soon();
}

export interface SyncStatus {
  signedIn: boolean;
  online: boolean;
  /** Changes on this phone the server does not have yet. */
  drafts: number;
  syncing: boolean;
  failed: boolean;
}

const snapshot = () => syncing;

export function useSyncStatus(): SyncStatus {
  const db = useDb();
  const session = useSession();
  const online = useOnline();
  const busy = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { signedIn: session !== null, online, drafts: isSampleMode() ? 0 : pendingEntities(db).length, syncing: busy.size > 0, failed };
}

/** Each expense's and payment's badge. Empty while signed out, when nothing is being sent anywhere. */
export function useSyncStates(): Record<string, SyncState> {
  const db = useDb();
  const session = useSession();
  const busy = useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!session || isSampleMode()) return {};
  return syncStates(db, busy);
}
