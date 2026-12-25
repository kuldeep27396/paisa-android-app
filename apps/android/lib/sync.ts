import { useCallback, useState, useSyncExternalStore } from "react";

import { linkFriend, mergeIncomingPayments } from "@/lib/paisa/social";
import { act, getDb, isBookReady, isSampleMode, subscribeDb, useDb } from "@/lib/paisa/store";
import { mergePulled } from "@/lib/paisa/sync/pull";
import { classifyPushError, retryDelayMs, selectRunnableEntities } from "@/lib/paisa/sync/queue";
import { idempotencyKeyFor, markSynced, pendingEntities, syncStates, type SyncState } from "@/lib/paisa/sync/sync";
import { ApiError, api, newIdempotencyKey } from "@/services/api";

import { isOnline, subscribeOnline, useOnline } from "./device/online";
import { getSession, useSession } from "./session";

// Sends what changed on this phone to the server, one record at a time, and brings back what changed there,
// whenever there is a sign-in and a connection. One permanently invalid record never blocks unrelated writes.

let syncing: ReadonlySet<string> = new Set();
let activeRun: Promise<void> | null = null;
let failed = false;
let runGeneration = 0;
let lastUserId: string | null = null;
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

// Track session switches so an in-flight sync from an older session never writes into the new book.
function syncGenerationFor(userId: string): number {
  if (lastUserId !== userId) {
    lastUserId = userId;
    runGeneration++;
  }
  return runGeneration;
}

export function runSync(options: { join?: boolean } = {}): Promise<void> {
  if (activeRun) return options.join ? activeRun : Promise.resolve();
  const userId = getSession()?.user.id;
  if (!userId || !isOnline() || isSampleMode() || !isBookReady()) return Promise.resolve();
  const gen = syncGenerationFor(userId);
  const stillCurrent = () => getSession()?.user.id === userId && runGeneration === gen && !isSampleMode() && isBookReady();

  activeRun = (async () => {
    failed = false;
    const attempted = new Set<string>();
    try {
      for (;;) {
        if (!stillCurrent()) break;
        const db = getDb();
        const runnable = selectRunnableEntities(pendingEntities(db), db.sync?.issues, attempted, Date.now());
        const next = runnable[0];
        if (!next) break;
        const token = `${next.key}@${next.version}`;
        attempted.add(token);
        syncing = new Set([next.key]);
        emit();
        const keyed = idempotencyKeyFor(db, next, newIdempotencyKey);
        if (keyed.db !== db) act(() => keyed.db);
        try {
          const expectedRevision = db.sync?.revisions?.[next.key];
          const res = await api.pushChange(next, keyed.key, expectedRevision);
          if (!stillCurrent()) break;
          if (res && res.kept === "server") {
            // Another device holds a newer revision; leave draft intact for pull/review and mark conflict.
            act((current) => {
              const sync = current.sync ?? { synced: {}, keys: {} };
              return {
                ...current,
                sync: {
                  ...sync,
                  revisions: res.revision ? { ...(sync.revisions ?? {}), [next.key]: res.revision } : sync.revisions,
                  issues: {
                    ...(sync.issues ?? {}),
                    [next.key]: { version: next.version, kind: "conflict", reason: "Changed on another device. Refresh to review.", attempts: 1, nextRetryAt: 0 },
                  },
                },
              };
            });
            continue;
          }
          act((current) => {
            const updated = markSynced(current, next);
            if (!res || typeof res.revision !== "number") return updated;
            const sync = updated.sync ?? { synced: {}, keys: {} };
            return { ...updated, sync: { ...sync, revisions: { ...(sync.revisions ?? {}), [next.key]: res.revision } } };
          });
        } catch (error) {
          if (!stillCurrent()) break;
          failed = true;
          const problem = error instanceof ApiError ? error.problem : "offline";
          const reason = error instanceof Error ? error.message : "Could not sync this change.";
          const classified = classifyPushError(problem, reason);
          if (classified.scope === "account") {
            // Pause the whole account on expired sign-in or missing terms acceptance.
            break;
          }
          act((current) => {
            const sync = current.sync ?? { synced: {}, keys: {} };
            const prev = sync.issues?.[next.key];
            const attempts = prev && prev.version === next.version ? prev.attempts + 1 : 1;
            const nextRetryAt = classified.kind === "retryable" ? Date.now() + retryDelayMs(attempts, Math.random()) : 0;
            return {
              ...current,
              sync: {
                ...sync,
                issues: {
                  ...(sync.issues ?? {}),
                  [next.key]: { version: next.version, kind: classified.kind, reason: classified.reason, attempts, nextRetryAt },
                },
              },
            };
          });
        }
      }
    } finally {
      syncing = new Set();
      activeRun = null;
      emit();
    }
  })();
  return activeRun;
}

// A server that always answers "there is more" must not keep the phone busy for ever.
const MAX_PAGES = 50;
let pulling: Promise<boolean> | null = null;

/**
 * Brings down everything that changed on the server since the last pull and writes it into the book, a page at a
 * time. A record with an unsent change on this phone is left alone (see `mergePulled`). Resolves false when nothing
 * could be fetched or the pull did not finish; what is on the phone is untouched then.
 */
export function pullFromServer(options: { fromStart?: boolean } = {}): Promise<boolean> {
  if (pulling) return pulling;
  const userId = getSession()?.user.id;
  if (!userId || !isOnline() || isSampleMode() || !isBookReady()) return Promise.resolve(false);
  const gen = syncGenerationFor(userId);
  const stillCurrent = () => getSession()?.user.id === userId && runGeneration === gen && !isSampleMode() && isBookReady();

  pulling = (async () => {
    try {
      let since = options.fromStart ? undefined : getDb().sync?.cursor;
      let complete = false;
      for (let page = 0; page < MAX_PAGES; page++) {
        const pulled = await api.pullSync(since);
        if (!stillCurrent()) return false;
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
        if (since !== undefined && pulled.cursor === since) return false;
        since = pulled.cursor;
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

/** Owner-safe full reconciliation preserving unsent edits, local-only fields and receipt references. */
export const reconcileFromServer = (): Promise<boolean> => pullFromServer({ fromStart: true });

/** Friends, payments and everything else that changed on the server while the app was closed or in the background. */
export async function refreshFromServer(): Promise<void> {
  const userId = getSession()?.user.id;
  if (!userId || !isOnline() || isSampleMode() || !isBookReady()) return;
  const gen = syncGenerationFor(userId);
  const stillCurrent = () => getSession()?.user.id === userId && runGeneration === gen && !isSampleMode() && isBookReady();
  try {
    const [friends, payments] = await Promise.all([api.listFriends(), api.listIncomingPayments()]);
    if (!stillCurrent()) return;
    act((current) => mergeIncomingPayments(friends.reduce((db, friend) => linkFriend(db, friend).db, current), payments));
  } catch {
    // Shown the next time it works; nothing on the phone depends on it.
  }
  await pullFromServer();
}

/** Pulling a list down: send what is waiting (joining an in-flight run), then fetch what is new. */
export async function syncNow(): Promise<void> {
  await runSync({ join: true });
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
  let lastTriggerKey = "";
  const soon = () => {
    const userId = getSession()?.user.id ?? "";
    const triggerKey = `${userId}:${pendingEntities(getDb()).map((e) => `${e.key}@${e.version}`).join(",")}`;
    // Avoid scheduling immediate loops on status-only sync updates when nothing new changed.
    if (triggerKey === lastTriggerKey && activeRun) return;
    lastTriggerKey = triggerKey;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void runSync(), 600);
  };
  subscribeDb(soon);
  subscribeOnline(() => {
    lastTriggerKey = "";
    soon();
  });
  soon();
}

export interface SyncStatus {
  signedIn: boolean;
  online: boolean;
  /** Changes on this phone the server does not have yet. */
  drafts: number;
  syncing: boolean;
  failed: boolean;
  needsAttention: number;
}

const snapshot = () => syncing;

export function useSyncStatus(): SyncStatus {
  const db = useDb();
  const session = useSession();
  const online = useOnline();
  const busy = useSyncExternalStore(subscribe, snapshot, snapshot);
  const pending = isSampleMode() ? [] : pendingEntities(db);
  const needsAttention = pending.filter((entity) => {
    const issue = db.sync?.issues?.[entity.key];
    return issue && issue.version === entity.version && issue.kind !== "retryable";
  }).length;
  return { signedIn: session !== null, online, drafts: pending.length, syncing: busy.size > 0, failed, needsAttention };
}

/** Each expense's and payment's badge. Empty while signed out, when nothing is being sent anywhere. */
export function useSyncStates(): Record<string, SyncState> {
  const db = useDb();
  const session = useSession();
  const busy = useSyncExternalStore(subscribe, snapshot, snapshot);
  if (!session || isSampleMode()) return {};
  return syncStates(db, busy);
}
