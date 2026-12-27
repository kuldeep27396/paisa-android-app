import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

import { utf8Encode } from './backup/bytes';
import { monthLabel, rangeOfMonth } from './analytics/ranges';
import { inRange, myShareOf, spendByCategory, totalShare } from './analytics/spend';
import type { Db } from './db';
import { formatPaise } from './domain/money';
import type { ExpenseWithShares, Frequency, Income, Recurring, SplitInput } from './domain/types';
import type { ImportRow } from './import/csvImport';
import * as svc from './services';
import { RuleError } from './services';
import { addDaysIso, addMonthsIso, isValidIsoDate, nowIso, parseIsoDate, toIsoDate } from './utils/date';
import { uuid } from './utils/ids';

const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round((parseIsoDate(toIso).getTime() - parseIsoDate(fromIso).getTime()) / 86_400_000);

/** The split an expense was saved with, as the form would send it again. */
export function splitOf(expense: ExpenseWithShares): SplitInput {
  return { type: expense.splitType, values: Object.fromEntries(expense.shares.map((share) => [share.personId, share.splitValue])) };
}

// ───────── duplicate ─────────

/** The same expense again, dated `date`. The bill photo is not copied. */
export function duplicateExpense(db: Db, id: string, date: string): { db: Db; expense: ExpenseWithShares } {
  const source = svc.expenses(db).find((e) => e.id === id);
  if (!source) throw new RuleError('That expense no longer exists');
  return svc.createExpense(db, {
    groupId: source.groupId, description: source.description, amountPaise: source.amountPaise, payerPersonId: source.payerPersonId,
    accountId: source.accountId, categoryId: source.categoryId, date, split: splitOf(source), note: source.note,
    createdBy: 'manual', items: source.items ?? null,
  });
}

// ───────── repeating expenses ─────────

/** The date of occurrence number `index` (0 is the first). Counted from the start so a 31st never drifts. */
export function occurrenceDate(recurring: Pick<Recurring, 'frequency' | 'startDate'>, index: number): string {
  if (recurring.frequency === 'weekly') return addDaysIso(recurring.startDate, 7 * index);
  return addMonthsIso(recurring.startDate, recurring.frequency === 'monthly' ? index : 12 * index);
}
export const nextRecurringDate = (recurring: Recurring): string => occurrenceDate(recurring, recurring.made);

export const recurringList = (db: Db): Recurring[] => db.recurring.filter((r) => svc.groupById(db, r.groupId));

/** Makes a saved expense repeat. That expense counts as the first one. */
export function repeatExpense(db: Db, expenseId: string, frequency: Frequency): { db: Db; recurring: Recurring } {
  const expense = svc.expenses(db).find((e) => e.id === expenseId);
  if (!expense) throw new RuleError('That expense no longer exists');
  if (expense.recurringId && db.recurring.some((r) => r.id === expense.recurringId)) throw new RuleError('This expense already repeats');
  const recurring: Recurring = {
    id: uuid(), groupId: expense.groupId, description: expense.description, amountPaise: expense.amountPaise,
    payerPersonId: expense.payerPersonId, accountId: expense.accountId, categoryId: expense.categoryId, split: splitOf(expense),
    note: expense.note, frequency, startDate: expense.date, made: 1, paused: false, createdAt: nowIso(),
  };
  return {
    db: { ...db, recurring: [...db.recurring, recurring], expenses: db.expenses.map((e) => (e.id === expenseId ? { ...e, recurringId: recurring.id } : e)) },
    recurring,
  };
}

/** At most this many are written in one go, however long the app stayed closed. */
export const RECURRING_CATCH_UP = 36;

/**
 * Writes every repeating expense that has come due up to `today`. One that can no longer be written
 * (someone left the group) is paused instead of guessing. Returns the same book when nothing was due.
 */
export function runRecurring(db: Db, today: string): Db {
  let next = db;
  for (const start of db.recurring) {
    const group = svc.groupById(next, start.groupId);
    if (start.paused || !group || group.archived) continue;
    let made = start.made;
    let paused = false;
    for (let written = 0; written < RECURRING_CATCH_UP && occurrenceDate(start, made) <= today; written++) {
      try {
        next = svc.createExpense(next, {
          groupId: start.groupId, description: start.description, amountPaise: start.amountPaise, payerPersonId: start.payerPersonId,
          accountId: start.accountId, categoryId: start.categoryId, date: occurrenceDate(start, made), split: start.split,
          note: start.note, createdBy: 'recurring', recurringId: start.id,
        }).db;
        made += 1;
      } catch {
        paused = true;
        break;
      }
    }
    if (made !== start.made || paused) {
      next = { ...next, recurring: next.recurring.map((r) => (r.id === start.id ? { ...r, made, paused: r.paused || paused } : r)) };
    }
  }
  return next;
}

/** Pausing stops new ones. Resuming starts from `today`: the ones missed while paused are not written. */
export function setRecurringPaused(db: Db, id: string, paused: boolean, today: string): Db {
  return {
    ...db,
    recurring: db.recurring.map((r) => {
      if (r.id !== id) return r;
      let made = r.made;
      if (!paused) while (occurrenceDate(r, made) < today) made += 1;
      return { ...r, paused, made };
    }),
  };
}

/** Stops it for good. Expenses it already wrote stay. */
export const deleteRecurring = (db: Db, id: string): Db => ({ ...db, recurring: db.recurring.filter((r) => r.id !== id) });

// ───────── one friend across every group ─────────

export interface FriendView {
  /** More than zero: they owe me. Less than zero: I owe them. */
  netPaise: number;
  groups: { groupId: string; netPaise: number }[];
}

export function friendView(db: Db, friendId: string): FriendView {
  const meId = db.settings.meId ?? '';
  const groups = svc.activeGroups(db).flatMap((group) => {
    const net = svc.groupBalances(db, group.id).pairwise.reduce((sum, debt) => {
      if (debt.fromPersonId === friendId && debt.toPersonId === meId) return sum + debt.amountPaise;
      if (debt.fromPersonId === meId && debt.toPersonId === friendId) return sum - debt.amountPaise;
      return sum;
    }, 0);
    return net === 0 ? [] : [{ groupId: group.id, netPaise: net }];
  });
  return { netPaise: groups.reduce((sum, g) => sum + g.netPaise, 0), groups };
}

/** One payment for the lot: every group's debt between the two of us is cleared, in whichever direction it runs. */
export function settleFriend(db: Db, friendId: string, date: string, note: string | null): { db: Db; settlementIds: string[] } {
  const meId = db.settings.meId ?? '';
  let next = db;
  const settlementIds: string[] = [];
  for (const entry of friendView(db, friendId).groups) {
    const result = svc.createSettlement(next, {
      groupId: entry.groupId, amountPaise: Math.abs(entry.netPaise), date, note,
      fromPersonId: entry.netPaise > 0 ? friendId : meId, toPersonId: entry.netPaise > 0 ? meId : friendId,
    });
    next = result.db;
    settlementIds.push(result.settlement.id);
  }
  if (settlementIds.length === 0) throw new RuleError('You two are already settled up');
  return { db: next, settlementIds };
}

export const undoSettlements = (db: Db, ids: string[]): Db => ids.reduce((current, id) => svc.deleteSettlement(current, id), db);

// ───────── backup reminder ─────────

export const BACKUP_REMINDER_DAYS = 30;
export const BACKUP_SNOOZE_DAYS = 7;

/** True once 30 days have passed since the last backup (or since the first expense, if there never was one). */
export function backupReminderDue(db: Db, today: string): boolean {
  const all = svc.expenses(db);
  if (all.length === 0) return false;
  const snoozed = db.settings.backupSnoozedUntil;
  if (snoozed && today < snoozed) return false;
  const since = db.settings.lastBackupAt
    ? toIsoDate(new Date(db.settings.lastBackupAt))
    : toIsoDate(new Date(all.reduce((first, e) => (e.createdAt < first ? e.createdAt : first), all[0]?.createdAt ?? nowIso())));
  return daysBetween(since, today) >= BACKUP_REMINDER_DAYS;
}
export const markBackedUp = (db: Db, at: string): Db => svc.updateSettings(db, { lastBackupAt: at, backupSnoozedUntil: null });
export const snoozeBackupReminder = (db: Db, today: string): Db =>
  svc.updateSettings(db, { backupSnoozedUntil: addDaysIso(today, BACKUP_SNOOZE_DAYS) });

// ───────── group summary and trips ─────────

/** Who owes whom in a group, as a message for people who do not have the app. */
export function groupSummaryText(db: Db, groupId: string): string {
  const group = svc.groupById(db, groupId);
  if (!group) return '';
  const money = (paise: number) => formatPaise(paise, svc.currencyOf(db));
  const nameOf = (id: string) => db.people.find((p) => p.id === id)?.name ?? 'Someone';
  const all = svc.groupExpenses(db, groupId);
  const total = all.reduce((sum, e) => sum + e.amountPaise, 0);
  const debts = svc.groupBalances(db, groupId).shown;
  return [
    `${group.emoji ? `${group.emoji} ` : ''}${group.name}`,
    `Total spent: ${money(total)} (${all.length} ${all.length === 1 ? 'expense' : 'expenses'})`,
    '',
    ...(debts.length ? debts.map((d) => `${nameOf(d.fromPersonId)} owes ${nameOf(d.toPersonId)} ${money(d.amountPaise)}`) : ['Everyone is settled up.']),
    '',
    'Sent from Paisa',
  ].join('\n');
}

export interface TripSummary {
  days: number;
  totalPaise: number;
  /** What the trip cost each person (their share), largest first. */
  perPerson: { personId: string; sharePaise: number; paidPaise: number }[];
}

/** For a group with trip dates: the total and what it cost each member. Null for an ordinary group. */
export function tripSummary(db: Db, groupId: string): TripSummary | null {
  const group = svc.groupById(db, groupId);
  if (!group?.tripStart || !group.tripEnd) return null;
  const all = svc.groupExpenses(db, groupId);
  const perPerson = svc.groupMembers(db, groupId).map((person) => ({
    personId: person.id,
    sharePaise: all.reduce((sum, e) => sum + myShareOf(e, person.id), 0),
    paidPaise: all.reduce((sum, e) => sum + (e.payerPersonId === person.id ? e.amountPaise : 0), 0),
  })).sort((a, b) => b.sharePaise - a.sharePaise);
  return { days: daysBetween(group.tripStart, group.tripEnd) + 1, totalPaise: all.reduce((sum, e) => sum + e.amountPaise, 0), perPerson };
}

// ───────── income ─────────

export const incomes = (db: Db): Income[] => db.incomes.filter((income) => !income.deletedAt);

export function addIncome(db: Db, input: { source: string; amountPaise: number; date: string; note: string | null }): { db: Db; income: Income } {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) throw new RuleError('Enter an amount more than zero');
  if (!isValidIsoDate(input.date)) throw new RuleError('Pick a valid date');
  const now = nowIso();
  const income: Income = { id: uuid(), source: input.source.trim() || 'Income', amountPaise: input.amountPaise, date: input.date, note: input.note?.trim() || null, createdAt: now, updatedAt: now, deletedAt: null };
  return { db: { ...db, incomes: [...db.incomes, income] }, income };
}
export const deleteIncome = (db: Db, id: string): Db => ({ ...db, incomes: db.incomes.map((i) => (i.id === id ? { ...i, deletedAt: nowIso() } : i)) });
export const restoreIncome = (db: Db, id: string): Db => ({ ...db, incomes: db.incomes.map((i) => (i.id === id ? { ...i, deletedAt: null } : i)) });

export interface MonthMoney { incomePaise: number; spentPaise: number; leftPaise: number }

/** Income, my spending and what is left for one month. */
export function monthMoney(db: Db, referenceIso: string): MonthMoney {
  const range = rangeOfMonth(referenceIso, db.settings.monthStartDay);
  const active = new Set(svc.activeGroups(db).map((g) => g.id));
  const spentPaise = totalShare(svc.expenses(db).filter((e) => active.has(e.groupId)), db.settings.meId ?? '', range);
  const incomePaise = incomes(db).filter((i) => inRange(i.date, range)).reduce((sum, i) => sum + i.amountPaise, 0);
  return { incomePaise, spentPaise, leftPaise: incomePaise - spentPaise };
}

// ───────── bringing in a spreadsheet ─────────

export interface ImportResult { db: Db; ids: string[]; duplicates: number }

/** Each row becomes an expense of my own (paid by me, for me) in `groupId`. A row already in the group is left out. */
export function importExpenses(db: Db, rows: readonly ImportRow[], groupId: string): ImportResult {
  const meId = db.settings.meId ?? '';
  if (!svc.groupMembers(db, groupId).some((person) => person.id === meId)) throw new RuleError('Choose a group you are in');
  const categories = svc.categories(db);
  const seen = new Set(svc.groupExpenses(db, groupId).map((e) => `${e.date}|${e.description.toLowerCase()}|${e.amountPaise}`));
  let next = db;
  const ids: string[] = [];
  let duplicates = 0;
  for (const row of rows) {
    const key = `${row.date}|${row.description.toLowerCase()}|${row.amountPaise}`;
    if (seen.has(key)) { duplicates += 1; continue; }
    seen.add(key);
    const result = svc.createExpense(next, {
      groupId, description: row.description, amountPaise: row.amountPaise, payerPersonId: meId, accountId: null,
      categoryId: categories.find((c) => c.name.toLowerCase() === row.category?.toLowerCase())?.id ?? null,
      date: row.date, split: { type: 'equal', values: { [meId]: 1 } }, note: row.note, createdBy: 'import',
    });
    next = result.db;
    ids.push(result.expense.id);
  }
  return { db: next, ids, duplicates };
}
export const undoImport = (db: Db, ids: string[]): Db => {
  const gone = new Set(ids);
  const now = nowIso();
  return { ...db, expenses: db.expenses.map((e) => (gone.has(e.id) ? { ...e, deletedAt: now } : e)) };
};

// ───────── phone reminders ─────────

export interface PlannedNote {
  id: string;
  kind: 'owed' | 'month';
  title: string;
  body: string;
  at: Date;
  /** Where a tap on it goes. */
  route: string;
  monthStart?: string;
}

export const REMIND_AFTER_DAYS = 14;
export const REMIND_EVERY_DAYS = 7;

/**
 * What the phone should remind me about, worked out from the book as it stands. The book only changes while the app
 * is open, and this is planned again after every change, so the figures in a reminder are always the current ones.
 */
export function planReminders(db: Db, now: Date): PlannedNote[] {
  const out: PlannedNote[] = [];
  const meId = db.settings.meId ?? '';
  const money = (paise: number) => formatPaise(paise, svc.currencyOf(db));
  const today = toIsoDate(now);

  if (db.settings.remindOwed) {
    const active = new Set(svc.activeGroups(db).map((g) => g.id));
    const owing = svc.totalsForMe(db).friends.filter((f) => f.netPaise > 0).sort((a, b) => b.netPaise - a.netPaise).slice(0, 5);
    for (const friend of owing) {
      const person = db.people.find((p) => p.id === friend.personId);
      if (!person) continue;
      // The last time anything happened between the two of us.
      const dates = [
        ...svc.expenses(db).filter((e) => active.has(e.groupId) && e.shares.some((s) => s.personId === friend.personId) && e.shares.some((s) => s.personId === meId)).map((e) => e.date),
        ...svc.settlements(db).filter((s) => active.has(s.groupId) && [s.fromPersonId, s.toPersonId].includes(friend.personId) && [s.fromPersonId, s.toPersonId].includes(meId)).map((s) => s.date),
      ].sort();
      const last = dates[dates.length - 1] ?? today;
      let day = addDaysIso(last, REMIND_AFTER_DAYS);
      const at = () => { const d = parseIsoDate(day); d.setHours(10, 0, 0, 0); return d; };
      while (at().getTime() <= now.getTime()) day = addDaysIso(day, REMIND_EVERY_DAYS);
      const weeks = Math.max(2, Math.round(daysBetween(last, day) / 7));
      out.push({
        id: `owed-${friend.personId}`, kind: 'owed', at: at(), route: `/friend/${friend.personId}`,
        title: `${person.name} still owes you ${money(friend.netPaise)}`,
        body: `Nothing has moved for ${weeks} weeks. Tap to send a UPI request.`,
      });
    }
  }

  if (db.settings.monthSummary) {
    const current = rangeOfMonth(today, db.settings.monthStartDay);
    const periods = [current];
    // Reopening before delivery must keep the previous summary alongside any new spending.
    if (today === current.from && now.getHours() < 9) {
      periods.unshift(rangeOfMonth(addDaysIso(today, -1), db.settings.monthStartDay));
    }
    const active = new Set(svc.activeGroups(db).map((g) => g.id));
    const mine = svc.expenses(db).filter((e) => active.has(e.groupId));
    for (const range of periods) {
      const spent = totalShare(mine, meId, range);
      if (spent === 0) continue;
      const top = spendByCategory(mine, meId, range)[0];
      const topName = svc.categories(db).find((c) => c.id === top?.categoryId)?.name;
      const at = parseIsoDate(addDaysIso(range.to, 1));
      at.setHours(9, 0, 0, 0);
      out.push({
        id: `month-${range.from}`, kind: 'month', at, route: '/insights', monthStart: range.from,
        title: `${monthLabel(range)}: you spent ${money(spent)}`,
        body: top && topName ? `${topName} was the biggest part at ${money(top.totalPaise)}.` : 'Tap to see where it went.',
      });
    }
  }
  return out;
}

// ───────── daily Google Drive backup ─────────

export const DRIVE_BACKUP_EVERY_HOURS = 24;

/**
 * A short mark of what the book holds. Two books with the same mark hold the same things; the backup reminder's own
 * bookkeeping is left out, so noting a backup does not make the book look changed.
 */
export function bookFingerprint(db: Db): string {
  const book: Db = { ...db, sync: undefined, settings: { ...db.settings, monthStartDay: undefined, lastBackupAt: null, backupSnoozedUntil: null } };
  return bytesToHex(sha256(utf8Encode(JSON.stringify(book))));
}

/**
 * The Drive backup is refreshed once a day, and only when something changed since the last one.
 * A book with nothing in it is never sent, so a fresh phone cannot overwrite a real backup with an empty one.
 */
export function driveBackupDue(db: Db, last: { at: string | null; fingerprint: string | null }, now: string): boolean {
  if (!db.settings.onboardingDone) return false;
  if (!last.at) return true;
  const hours = (new Date(now).getTime() - new Date(last.at).getTime()) / 3_600_000;
  if (hours < DRIVE_BACKUP_EVERY_HOURS) return false;
  return bookFingerprint(db) !== last.fingerprint;
}
