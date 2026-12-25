import type { Db } from '../db';

export type Collection = 'people' | 'groups' | 'expenses' | 'settlements';
export type SyncState = 'draft' | 'syncing' | 'synced';

/** What the server already has: for each record, a mark of the version it was sent. */
export interface SyncBook {
  synced: Record<string, string>;
  /** The idempotency key of a write that is on its way, kept so a retry reuses it. */
  keys: Record<string, { version: string; key: string }>;
  /** Where the last pull from the server stopped; sent back as `since` on the next one. */
  cursor?: string;
  /** Ids the server uses for records this phone keeps under another id (me, or a friend already in the book). */
  aliases?: Record<string, string>;
  /** Pulled records waiting for a missing dependency or review; bounded so storage cannot grow forever. */
  unresolved?: Record<string, { collection: Collection; reason: string; raw: unknown }>;
  /** Last accepted server revision per record key (used for optimistic concurrency). */
  revisions?: Record<string, number>;
  /** Per-record-version push failure/conflict state so one bad record never blocks the queue. */
  issues?: Record<string, { version: string; kind: 'retryable' | 'needs_attention' | 'conflict'; reason: string; attempts: number; nextRetryAt: number }>;
}

export interface SyncEntity {
  /** "expenses:<id>" */
  key: string;
  collection: Collection;
  id: string;
  version: string;
  deleted: boolean;
  /** The record as the server takes it: snake_case, amounts in minor units. */
  body: Record<string, unknown>;
}

const emptySync = (): SyncBook => ({ synced: {}, keys: {} });

/** FNV-1a over the record's JSON: short, and it changes whenever the record does. */
function mark(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16)}.${text.length}`;
}

/** A group with nobody in it but me holds personal expenses; the server stores those with no group. */
export function isSoloGroup(db: Db, groupId: string): boolean {
  const members = db.members.filter((m) => m.groupId === groupId);
  return members.length === 1 && members[0]?.personId === db.settings.meId;
}

/** Every record the server should hold, in the order it can accept them: people, groups, expenses, payments. */
let cached: { db: Db; entities: SyncEntity[] } | null = null;

export function syncEntities(db: Db): SyncEntity[] {
  // The lists ask on every draw; the book is a new object only when something changed.
  if (cached?.db === db) return cached.entities;
  const entities = buildEntities(db);
  cached = { db, entities };
  return entities;
}

function buildEntities(db: Db): SyncEntity[] {
  const defaultCurrency = db.settings.currencyCode;
  const make = (collection: Collection, id: string, deleted: boolean, body: Record<string, unknown>): SyncEntity => {
    const full = { id, ...body, deleted };
    return { key: `${collection}:${id}`, collection, id, deleted, body: full, version: mark(JSON.stringify(full)) };
  };
  const solo = new Set(db.groups.filter((g) => isSoloGroup(db, g.id)).map((g) => g.id));
  const categoryName = new Map(db.categories.map((c) => [c.id, c.name]));
  return [
    ...db.people.map((p) => make('people', p.id, !!p.deletedAt, {
      display_name: p.name, is_me: p.isMe, is_guest: !p.isMe && !p.linkedUserId, linked_user_id: p.linkedUserId ?? null, upi_vpa: p.upiId, updated_at: p.updatedAt,
    })),
    ...db.groups.filter((g) => !solo.has(g.id)).map((g) => make('groups', g.id, !!g.deletedAt, {
      name: g.name, emoji: g.emoji, simplify_debts: g.simplifyDebts, archived: g.archived,
      member_ids: db.members.filter((m) => m.groupId === g.id).map((m) => m.personId).sort(),
      trip_start_date: g.tripStart ?? null, trip_end_date: g.tripEnd ?? null, updated_at: g.updatedAt,
    })),
    ...db.expenses.map((e) => make('expenses', e.id, !!e.deletedAt, {
      group_id: solo.has(e.groupId) ? null : e.groupId, title: e.description, amount_minor: e.amountPaise, currency: e.currency ?? defaultCurrency,
      payer_id: e.payerPersonId, split_method: e.splitType === 'percent' ? 'percentage' : e.splitType,
      shares: e.shares.map((s) => ({ member_id: s.personId, owed_minor: s.owedPaise, split_value: s.splitValue })),
      date: e.date, note: e.note, source: e.createdBy,
      category: (e.categoryId ? categoryName.get(e.categoryId) : null) ?? null,
      items: e.items?.length ? e.items.map((item) => ({ name: item.name, amount_minor: item.amountPaise, member_ids: item.personIds })) : null,
      updated_at: e.updatedAt,
    })),
    ...db.settlements.map((s) => make('settlements', s.id, !!s.deletedAt, {
      group_id: s.groupId, from_id: s.fromPersonId, to_id: s.toPersonId, amount_minor: s.amountPaise, currency: s.currency ?? defaultCurrency,
      status: s.status === 'pending' ? 'PENDING_CONFIRMATION' : s.status === 'rejected' ? 'NOT_RECEIVED' : 'CONFIRMED',
      utr: s.utr ?? null, date: s.date, note: s.note, updated_at: s.updatedAt,
    })),
  ];
}

/** Records the server does not have in their current form. Something deleted before it was ever sent is not sent at all. */
export function pendingEntities(db: Db): SyncEntity[] {
  const synced = db.sync?.synced ?? {};
  return syncEntities(db).filter((entity) => (entity.deleted && !(entity.key in synced) ? false : synced[entity.key] !== entity.version));
}

export function syncStateOf(db: Db, entity: Pick<SyncEntity, 'key' | 'version'>, syncing: ReadonlySet<string>): SyncState {
  if (db.sync?.synced[entity.key] === entity.version) return 'synced';
  return syncing.has(entity.key) ? 'syncing' : 'draft';
}

/** The state of each expense and payment, for the badges on the lists. */
export function syncStates(db: Db, syncing: ReadonlySet<string>): Record<string, SyncState> {
  const out: Record<string, SyncState> = {};
  for (const entity of syncEntities(db)) {
    if (entity.collection === 'expenses' || entity.collection === 'settlements') out[entity.id] = syncStateOf(db, entity, syncing);
  }
  return out;
}

/** The key sent with a write. The same version of a record always gets the same key, so a retry cannot apply twice. */
export function idempotencyKeyFor(db: Db, entity: SyncEntity, make: () => string): { db: Db; key: string } {
  const sync = db.sync ?? emptySync();
  const known = sync.keys[entity.key];
  if (known && known.version === entity.version) return { db, key: known.key };
  const key = make();
  return { db: { ...db, sync: { ...sync, keys: { ...sync.keys, [entity.key]: { version: entity.version, key } } } }, key };
}

export function markSynced(db: Db, entity: Pick<SyncEntity, 'key' | 'version'>): Db {
  const sync = db.sync ?? emptySync();
  const keys = { ...sync.keys };
  delete keys[entity.key];
  const issues = sync.issues ? { ...sync.issues } : undefined;
  if (issues) delete issues[entity.key];
  return {
    ...db,
    sync: {
      ...sync,
      synced: { ...sync.synced, [entity.key]: entity.version },
      keys,
      issues: issues && Object.keys(issues).length > 0 ? issues : undefined,
    },
  };
}

/** Signing out, or signing in as someone else: the new account's server has none of this yet. */
export const resetSync = (db: Db): Db => ({ ...db, sync: undefined });
