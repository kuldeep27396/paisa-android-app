import type { Db } from './db';
import type { Person, Settlement, SplitType } from './domain/types';
import * as svc from './services';
import { nowIso, todayIso, isValidIsoDate } from './utils/date';

// Rules that came with accounts: who is a guest, how a payment gets confirmed, and how an AI draft becomes a form.

export interface FriendAccount {
  userId: string;
  displayName: string;
  username: string | null;
  upiVpa: string | null;
}

/** A guest was added by name only and has no account; they can be linked to one later. */
export const isGuest = (person: Person): boolean => !person.isMe && !person.linkedUserId;

/**
 * A friend with an account takes their place in the book: the guest slot they claimed, the person already
 * linked to them, or a new person. Their UPI ID comes from their own profile.
 */
export function linkFriend(db: Db, friend: FriendAccount, guestPersonId?: string | null): { db: Db; personId: string } {
  const people = svc.people(db);
  const target = people.find((p) => p.linkedUserId === friend.userId) ?? (guestPersonId ? people.find((p) => p.id === guestPersonId && isGuest(p)) : undefined);
  if (target) {
    const next: Person = { ...target, name: target.linkedUserId ? friend.displayName : target.name, linkedUserId: friend.userId, username: friend.username, upiId: friend.upiVpa ?? target.upiId, updatedAt: nowIso() };
    return { db: { ...db, people: db.people.map((p) => (p.id === target.id ? next : p)) }, personId: target.id };
  }
  const added = svc.addPerson(db, { name: friend.displayName, upiId: null });
  const person: Person = { ...added.person, linkedUserId: friend.userId, username: friend.username, upiId: friend.upiVpa };
  return { db: { ...added.db, people: added.db.people.map((p) => (p.id === person.id ? person : p)) }, personId: person.id };
}

/** Removing a friend keeps their expenses: they become a guest again. */
export function unlinkFriend(db: Db, userId: string): Db {
  return { ...db, people: db.people.map((p) => (p.linkedUserId === userId ? { ...p, linkedUserId: null, username: null, updatedAt: nowIso() } : p)) };
}

// ───────── payments that wait for confirmation ─────────

const patchSettlements = (db: Db, ids: readonly string[], patch: Partial<Settlement>): Db => {
  const set = new Set(ids);
  return { ...db, settlements: db.settlements.map((s) => (set.has(s.id) ? { ...s, ...patch, updatedAt: nowIso() } : s)) };
};

/** A friend with an account confirms on their own phone. A guest has no phone to confirm on, so my word is the confirmation. */
export function receiverConfirms(db: Db, toPersonId: string): boolean {
  const receiver = db.people.find((p) => p.id === toPersonId);
  return !!receiver && !receiver.isMe && !!receiver.linkedUserId;
}

/** The UPI app was opened: the payment is written down as waiting, and changes no balance yet. */
export const startPending = (db: Db, ids: readonly string[]): Db => patchSettlements(db, ids, { status: 'pending', payerSaidPaid: false });

/**
 * "Yes, I paid." It settles at once only when the receiver cannot confirm for themselves;
 * otherwise it keeps waiting for them.
 */
export function payerSaysPaid(db: Db, ids: readonly string[]): Db {
  const set = new Set(ids);
  return {
    ...db,
    settlements: db.settlements.map((s) => {
      if (!set.has(s.id) || s.status !== 'pending') return s;
      return receiverConfirms(db, s.toPersonId) ? { ...s, payerSaidPaid: true, updatedAt: nowIso() } : { ...s, status: 'confirmed', payerSaidPaid: true, updatedAt: nowIso() };
    }),
  };
}

/** The receiver's answer. Only a payment made to me is mine to confirm. */
export function answerReceived(db: Db, id: string, received: boolean): Db {
  const settlement = db.settlements.find((s) => s.id === id);
  if (!settlement || settlement.status !== 'pending') return db;
  if (settlement.toPersonId !== db.settings.meId) throw new svc.RuleError('Only the person who was paid can confirm this payment');
  return patchSettlements(db, [id], { status: received ? 'confirmed' : 'rejected' });
}

export function setUtr(db: Db, ids: readonly string[], utr: string): Db {
  const digits = utr.replace(/\D/g, '');
  if (digits.length !== 12) throw new svc.RuleError('A UPI reference number has 12 digits');
  return patchSettlements(db, ids, { utr: digits });
}

export interface PendingPayments {
  /** Paid to me, waiting for my answer. */
  toConfirm: Settlement[];
  /** I opened a UPI app and never said whether it went through. */
  unanswered: Settlement[];
  /** I said I paid; the friend has not confirmed. */
  waiting: Settlement[];
}

export function pendingPayments(db: Db, groupId?: string): PendingPayments {
  const meId = db.settings.meId;
  const pending = svc.settlements(db).filter((s) => s.status === 'pending' && (!groupId || s.groupId === groupId));
  return {
    toConfirm: pending.filter((s) => s.toPersonId === meId),
    unanswered: pending.filter((s) => s.fromPersonId === meId && !s.payerSaidPaid),
    waiting: pending.filter((s) => s.fromPersonId === meId && s.payerSaidPaid),
  };
}

export interface IncomingPayment {
  id: string;
  groupId: string;
  fromUserId: string;
  amountPaise: number;
  date: string;
  utr: string | null;
}

/** Payments friends say they made to me arrive from the server and wait here for my answer. Unknown groups or people are skipped. */
export function mergeIncomingPayments(db: Db, incoming: readonly IncomingPayment[]): Db {
  const meId = db.settings.meId;
  if (!meId) return db;
  const known = new Set(db.settlements.map((s) => s.id));
  let next = db;
  for (const payment of incoming) {
    if (known.has(payment.id) || !Number.isInteger(payment.amountPaise) || payment.amountPaise <= 0) continue;
    const from = svc.people(next).find((p) => p.linkedUserId === payment.fromUserId);
    const memberIds = new Set(svc.groupMembers(next, payment.groupId).map((p) => p.id));
    if (!from || !memberIds.has(from.id) || !memberIds.has(meId)) continue;
    const now = nowIso();
    next = {
      ...next,
      settlements: [...next.settlements, {
        id: payment.id, groupId: payment.groupId, fromPersonId: from.id, toPersonId: meId, amountPaise: payment.amountPaise,
        date: isValidIsoDate(payment.date) ? payment.date : todayIso(), note: 'UPI', status: 'pending', payerSaidPaid: true, utr: payment.utr,
        createdAt: now, updatedAt: now, deletedAt: null,
      }],
    };
  }
  return next;
}

// ───────── AI drafts ─────────

/** What the server read from a voice clip or a bill photo. Nothing here is saved until the person confirms it. */
export interface AiDraft {
  title: string | null;
  amountPaise: number | null;
  currency: string;
  /** "me", a name as it was heard, or null when it was not said. */
  payer: string | null;
  splitMethod: SplitType;
  /** Names as heard; empty means everyone in the group. */
  participants: string[];
  /** Null for a personal expense. */
  groupId: string | null;
  date: string | null;
  source: 'voice' | 'receipt';
  /** True when no server is connected and this is a stand-in result. */
  sample: boolean;
  /** Bill photos: the category's name as the server read it. */
  category?: string | null;
  /** Bill photos: the lines printed on the bill, to start a split by items from. */
  lineItems?: { name: string; amountPaise: number }[];
}

export interface DraftForm {
  groupId: string;
  amount: string;
  description: string;
  payer: string;
  date: string;
  splitType: SplitType;
  /** Member ids the split starts with; empty means everyone. */
  included: string[];
  /** The category this book has under the name the draft gave; empty when there is none. */
  categoryId: string;
  /** Bill lines with a name and a whole amount above zero. Who had each one is for the person to say. */
  items: { name: string; amountPaise: number }[];
}

const firstWord = (name: string) => name.trim().toLowerCase().split(/\s+/)[0] ?? '';

/** Fits a draft to this book: a group that exists, and people matched by name inside it. Anything not understood is left for the person to fill in. */
export function draftToForm(db: Db, draft: AiDraft): DraftForm {
  const groups = svc.activeGroups(db);
  const personal = groups.find((g) => {
    const members = svc.groupMembers(db, g.id);
    return members.length === 1 && members[0]?.isMe;
  });
  const group = (draft.groupId ? groups.find((g) => g.id === draft.groupId) : personal) ?? groups.find((g) => g.id === db.settings.defaultGroupId) ?? groups[0];
  const members = group ? svc.groupMembers(db, group.id) : [];
  const match = (name: string | null): string => {
    if (!name) return '';
    const wanted = firstWord(name);
    if (wanted === 'me' || wanted === 'i' || wanted === 'you') return db.settings.meId ?? '';
    return members.find((m) => firstWord(m.name) === wanted)?.id ?? '';
  };
  return {
    groupId: group?.id ?? '',
    amount: draft.amountPaise !== null && Number.isInteger(draft.amountPaise) && draft.amountPaise > 0 ? String(draft.amountPaise) : '',
    description: draft.title?.trim() ?? '',
    payer: match(draft.payer),
    date: draft.date && isValidIsoDate(draft.date) ? draft.date : '',
    splitType: draft.splitMethod,
    included: draft.participants.map(match).filter((id) => id !== ''),
    categoryId: (draft.category ? svc.categories(db).find((c) => c.name.trim().toLowerCase() === draft.category?.trim().toLowerCase())?.id : undefined) ?? '',
    items: (draft.lineItems ?? []).filter((line) => line.name.trim() !== '' && Number.isInteger(line.amountPaise) && line.amountPaise > 0).map((line) => ({ name: line.name.trim(), amountPaise: line.amountPaise })),
  };
}
