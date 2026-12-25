import type { Db } from '../db';
import { isValidAmountMinor, isValidShareMinor } from '../domain/money';
import type { BillItem, Category, ExpenseShare, ExpenseSource, ExpenseWithShares, Group, Person, Settlement, SettlementStatus, SplitType } from '../domain/types';
import { nextColor } from '../services';
import { isValidIsoDate } from '../utils/date';
import { isSoloGroup, pendingEntities, syncEntities } from './sync';

// What the server sends back on a pull. Each record has the same shape the phone sends on a push
// (snake_case, amounts in minor units), so the server stores and returns one form.

interface Pulled {
  id: string;
  deleted?: boolean;
  /** ISO-8601 UTC time of the last change, as the server recorded it. */
  updated_at: string;
}
export interface SyncPerson extends Pulled {
  display_name: string;
  /** True on exactly one record: the person who is signed in. */
  is_me: boolean;
  is_guest?: boolean;
  linked_user_id: string | null;
  username?: string | null;
  upi_vpa: string | null;
}
export interface SyncGroup extends Pulled {
  name: string;
  emoji: string | null;
  simplify_debts: boolean;
  archived: boolean;
  member_ids: string[];
  trip_start_date: string | null;
  trip_end_date: string | null;
}
export interface SyncItem { name: string; amount_minor: number; member_ids: string[] }
export interface SyncExpense extends Pulled {
  /** Null for a personal expense. */
  group_id: string | null;
  title: string;
  amount_minor: number;
  currency: string;
  payer_id: string;
  split_method: string;
  shares: { member_id: string; owed_minor: number; split_value?: number }[];
  date: string;
  note: string | null;
  source?: string;
  /** The category's name. Left out by a server that does not keep it: the phone's own choice then stays. */
  category?: string | null;
  items?: SyncItem[] | null;
}
export interface SyncSettlement extends Pulled {
  group_id: string;
  from_id: string;
  to_id: string;
  amount_minor: number;
  currency: string;
  status: string;
  utr: string | null;
  date: string;
  note: string | null;
}
export interface PullPage {
  /** Sent back as `since` on the next pull. */
  cursor: string;
  people: SyncPerson[];
  groups: SyncGroup[];
  expenses: SyncExpense[];
  settlements: SyncSettlement[];
  has_more: boolean;
}

export interface MergeResult {
  db: Db;
  /** Records written into the book. */
  applied: number;
  /** Records left alone because this phone has its own unsent change to them. */
  kept: number;
  /** Records that could not be used: an unknown person or group, or figures that do not add up. */
  refused: number;
}

const SPLITS: Record<string, SplitType> = { equal: 'equal', exact: 'exact', percentage: 'percent', percent: 'percent', shares: 'shares' };
const SOURCES: readonly ExpenseSource[] = ['manual', 'voice', 'receipt', 'chat', 'import', 'recurring'];
const STATUSES: Record<string, SettlementStatus> = { PENDING_CONFIRMATION: 'pending', NOT_RECEIVED: 'rejected', CONFIRMED: 'confirmed' };
const currencyCode = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Z]{3}$/.test(value.trim().toUpperCase()) ? value.trim().toUpperCase() : null;

/**
 * Writes a page from the server into the book.
 *
 * - A record this phone has changed and not yet sent is never overwritten: the phone's version goes up on the next
 *   push and comes back on a later pull.
 * - `deleted: true` hides the record here too; one that was never on this phone is ignored.
 * - The server's record for me, or for a friend already in the book, lands on the person this phone already has,
 *   whatever id the server uses for them. That pairing is remembered for the records that mention them.
 * - Whatever is written counts as already sent, so it is not pushed straight back.
 * - An expense whose shares do not add up to its amount, or that names someone unknown, is refused whole.
 */
export function mergePulled(db: Db, page: PullPage): MergeResult {
  const waiting = new Set(pendingEntities(db).map((entity) => entity.key));
  const aliases: Record<string, string> = { ...(db.sync?.aliases ?? {}) };
  const local = (id: string): string => aliases[id] ?? id;
  const written: string[] = [];
  let next = db;
  let kept = 0;
  let refused = 0;

  // ───── people ─────
  for (const pulled of page.people ?? []) {
    const name = typeof pulled.display_name === 'string' ? pulled.display_name.trim() : '';
    const existing =
      next.people.find((p) => p.id === local(pulled.id)) ??
      (pulled.is_me ? next.people.find((p) => p.isMe && !p.deletedAt) : pulled.linked_user_id ? next.people.find((p) => p.linkedUserId === pulled.linked_user_id && !p.deletedAt) : undefined);
    if (existing && existing.id !== pulled.id) aliases[pulled.id] = existing.id;
    if (!existing) {
      if (pulled.deleted) continue;
      // Without a profile on this phone there is nobody for "me" to be; and a person needs a name.
      if (pulled.is_me || !name) {
        refused++;
        continue;
      }
      const person: Person = {
        id: pulled.id, name, color: nextColor(next), upiId: pulled.upi_vpa ?? null, isMe: false, linkedUserId: pulled.linked_user_id ?? null,
        username: pulled.username ?? null, createdAt: pulled.updated_at, updatedAt: pulled.updated_at, deletedAt: null,
      };
      next = { ...next, people: [...next.people, person] };
      written.push(`people:${person.id}`);
      continue;
    }
    if (waiting.has(`people:${existing.id}`)) {
      kept++;
      continue;
    }
    const person: Person = {
      ...existing, name: name || existing.name, upiId: pulled.upi_vpa ?? null, linkedUserId: existing.isMe ? (existing.linkedUserId ?? null) : (pulled.linked_user_id ?? null),
      username: pulled.username === undefined ? existing.username : pulled.username, updatedAt: pulled.updated_at,
      // My own profile is never removed by a pull.
      deletedAt: pulled.deleted && !existing.isMe ? (existing.deletedAt ?? pulled.updated_at) : null,
    };
    next = { ...next, people: next.people.map((p) => (p.id === existing.id ? person : p)) };
    written.push(`people:${existing.id}`);
  }

  // ───── groups ─────
  for (const pulled of page.groups ?? []) {
    const id = local(pulled.id);
    const existing = next.groups.find((g) => g.id === id);
    if (!existing && pulled.deleted) continue;
    if (waiting.has(`groups:${id}`)) {
      kept++;
      continue;
    }
    const name = typeof pulled.name === 'string' ? pulled.name.trim() : '';
    if (!name) {
      refused++;
      continue;
    }
    const day = (value: string | null | undefined) => (value && isValidIsoDate(value) ? value : null);
    const group: Group = {
      ...(existing ?? { id, createdAt: pulled.updated_at }), name, emoji: pulled.emoji ?? null, simplifyDebts: !!pulled.simplify_debts, archived: !!pulled.archived,
      tripStart: day(pulled.trip_start_date), tripEnd: day(pulled.trip_end_date), updatedAt: pulled.updated_at,
      deletedAt: pulled.deleted ? (existing?.deletedAt ?? pulled.updated_at) : null,
    };
    const known = new Set(next.people.map((p) => p.id));
    const memberIds = [...new Set((pulled.member_ids ?? []).map(local).filter((personId) => known.has(personId)))];
    const joined = new Map(next.members.filter((m) => m.groupId === id).map((m) => [m.personId, m.joinedAt]));
    next = {
      ...next,
      groups: existing ? next.groups.map((g) => (g.id === id ? group : g)) : [...next.groups, group],
      members: [...next.members.filter((m) => m.groupId !== id), ...memberIds.map((personId) => ({ groupId: id, personId, joinedAt: joined.get(personId) ?? pulled.updated_at }))],
    };
    written.push(`groups:${id}`);
  }

  // ───── expenses ─────
  const personalId = (): string | null => {
    const mine = next.groups.filter((g) => !g.deletedAt && isSoloGroup(next, g.id));
    return (mine.find((g) => g.id === next.settings.defaultGroupId) ?? mine[0])?.id ?? null;
  };
  for (const pulled of page.expenses ?? []) {
    const existing = next.expenses.find((e) => e.id === pulled.id);
    if (!existing && pulled.deleted) continue;
    if (waiting.has(`expenses:${pulled.id}`)) {
      kept++;
      continue;
    }
    if (existing && pulled.deleted) {
      next = { ...next, expenses: next.expenses.map((e) => (e.id === pulled.id ? { ...e, deletedAt: e.deletedAt ?? pulled.updated_at, updatedAt: pulled.updated_at } : e)) };
      written.push(`expenses:${pulled.id}`);
      continue;
    }
    const groupId = pulled.group_id === null ? personalId() : local(pulled.group_id);
    const members = new Set(next.members.filter((m) => m.groupId === groupId).map((m) => m.personId));
    const payerId = local(pulled.payer_id);
    const owed = (pulled.shares ?? []).map((share) => ({ personId: local(share.member_id), owedPaise: share.owed_minor, splitValue: share.split_value ?? 0 }));
    const splitType = SPLITS[pulled.split_method];
    const incomingCurrency = currencyCode(pulled.currency) ?? existing?.currency ?? next.settings.currencyCode;
    const currencyMatches = incomingCurrency === (existing?.currency ?? next.settings.currencyCode);
    const sound =
      !!groupId && next.groups.some((g) => g.id === groupId) && isValidAmountMinor(pulled.amount_minor) && isValidIsoDate(pulled.date) && !!splitType &&
      currencyMatches &&
      members.has(payerId) && owed.length > 0 && owed.every((share) => members.has(share.personId) && isValidShareMinor(share.owedPaise)) &&
      owed.reduce((sum, share) => sum + share.owedPaise, 0) === pulled.amount_minor;
    if (!sound || !groupId || !splitType) {
      refused++;
      continue;
    }
    const shares: ExpenseShare[] = owed.map((share) => ({ expenseId: pulled.id, personId: share.personId, paidPaise: share.personId === payerId ? pulled.amount_minor : 0, owedPaise: share.owedPaise, splitValue: share.splitValue }));
    if (!shares.some((share) => share.personId === payerId)) shares.push({ expenseId: pulled.id, personId: payerId, paidPaise: pulled.amount_minor, owedPaise: 0, splitValue: 0 });

    // A category travels by name. One this phone does not have yet is added, so a friend's choice is not lost.
    let categoryId = existing?.categoryId ?? null;
    if (pulled.category !== undefined) {
      const wanted = pulled.category?.trim() ?? '';
      const match = wanted ? next.categories.find((c) => !c.deletedAt && c.name.trim().toLowerCase() === wanted.toLowerCase()) : undefined;
      if (wanted && !match) {
        const added: Category = {
          id: `cat-${pulled.id}`, name: wanted, emoji: '🧾', isCustom: true, sortOrder: next.categories.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1,
          createdAt: pulled.updated_at, updatedAt: pulled.updated_at, deletedAt: null,
        };
        next = { ...next, categories: [...next.categories, added] };
        categoryId = added.id;
      } else {
        categoryId = match?.id ?? null;
      }
    }
    let items: BillItem[] | null = existing?.items ?? null;
    if (pulled.items !== undefined) {
      const lines = (pulled.items ?? []).filter((item) => isValidAmountMinor(item.amount_minor) && typeof item.name === 'string');
      items = lines.length
        ? lines.map((item, index) => ({ id: existing?.items?.[index]?.id ?? `${pulled.id}-item-${index}`, name: item.name, amountPaise: item.amount_minor, personIds: (item.member_ids ?? []).map(local).filter((personId) => members.has(personId)) }))
        : null;
    }
    const source = SOURCES.find((known) => known === pulled.source) ?? existing?.createdBy ?? 'manual';
    const expense: ExpenseWithShares = {
      // What only this phone knows (the way it was paid, the bill photo, the repeat it came from) stays as it is.
      accountId: existing?.accountId ?? null, recurringId: existing?.recurringId ?? null, receipt: existing?.receipt ?? null, createdAt: existing?.createdAt ?? pulled.updated_at,
      id: pulled.id, groupId, description: (typeof pulled.title === 'string' && pulled.title.trim()) || existing?.description || 'Expense', amountPaise: pulled.amount_minor,
      currency: incomingCurrency,
      payerPersonId: payerId, categoryId, date: pulled.date, splitType, note: pulled.note?.trim() || null, createdBy: source, items,
      updatedAt: pulled.updated_at, deletedAt: null, shares,
    };
    next = { ...next, expenses: existing ? next.expenses.map((e) => (e.id === pulled.id ? expense : e)) : [...next.expenses, expense] };
    written.push(`expenses:${pulled.id}`);
  }

  // ───── payments ─────
  for (const pulled of page.settlements ?? []) {
    const existing = next.settlements.find((s) => s.id === pulled.id);
    if (!existing && pulled.deleted) continue;
    if (waiting.has(`settlements:${pulled.id}`)) {
      kept++;
      continue;
    }
    if (existing && pulled.deleted) {
      next = { ...next, settlements: next.settlements.map((s) => (s.id === pulled.id ? { ...s, deletedAt: s.deletedAt ?? pulled.updated_at, updatedAt: pulled.updated_at } : s)) };
      written.push(`settlements:${pulled.id}`);
      continue;
    }
    const groupId = local(pulled.group_id);
    const members = new Set(next.members.filter((m) => m.groupId === groupId).map((m) => m.personId));
    const fromId = local(pulled.from_id);
    const toId = local(pulled.to_id);
    const status = STATUSES[pulled.status];
    const incomingCurrency = currencyCode(pulled.currency) ?? existing?.currency ?? next.settings.currencyCode;
    const currencyMatches = incomingCurrency === (existing?.currency ?? next.settings.currencyCode);
    if (!status || !currencyMatches || !members.has(fromId) || !members.has(toId) || fromId === toId || !isValidAmountMinor(pulled.amount_minor) || !isValidIsoDate(pulled.date)) {
      refused++;
      continue;
    }
    const settlement: Settlement = {
      createdAt: existing?.createdAt ?? pulled.updated_at, id: pulled.id, groupId, fromPersonId: fromId, toPersonId: toId, amountPaise: pulled.amount_minor,
      currency: incomingCurrency, date: pulled.date,
      note: pulled.note ?? null, status,
      // The server only holds a waiting payment once the payer has said it was made.
      payerSaidPaid: status === 'pending' ? (existing?.payerSaidPaid ?? true) : (existing?.payerSaidPaid ?? false),
      utr: pulled.utr ?? null, updatedAt: pulled.updated_at, deletedAt: null,
    };
    next = { ...next, settlements: existing ? next.settlements.map((s) => (s.id === pulled.id ? settlement : s)) : [...next.settlements, settlement] };
    written.push(`settlements:${pulled.id}`);
  }

  // Everything just written is what the server has, so none of it is sent back.
  const versions = new Map(syncEntities(next).map((entity) => [entity.key, entity.version]));
  const book = next.sync ?? { synced: {}, keys: {} };
  const synced = { ...book.synced };
  for (const key of written) {
    const version = versions.get(key);
    if (version) synced[key] = version;
  }
  return { db: { ...next, sync: { ...book, synced, aliases, cursor: page.cursor } }, applied: written.length, kept, refused };
}
