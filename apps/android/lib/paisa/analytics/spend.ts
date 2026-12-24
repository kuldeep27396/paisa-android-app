import type { ExpenseWithShares } from '@/lib/paisa/domain/types';
import { addMonthsIso, parseIsoDate } from '@/lib/paisa/utils/date';
import { rangeOfMonth, type DateRange } from './ranges';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** What an expense cost `personId`: their owed share, not what they paid up front. */
export function myShareOf(expense: ExpenseWithShares, personId: string): number {
  return expense.shares.find((share) => share.personId === personId)?.owedPaise ?? 0;
}

export const inRange = (date: string, range: DateRange): boolean => date >= range.from && date <= range.to;

/** Live expenses in `range` that cost `personId` something, optionally limited to `categoryIds`. */
function costTo(expenses: ExpenseWithShares[], personId: string, range: DateRange, categoryIds?: string[]): ExpenseWithShares[] {
  return expenses.filter(
    (expense) =>
      !expense.deletedAt &&
      inRange(expense.date, range) &&
      (categoryIds === undefined || (expense.categoryId !== null && categoryIds.includes(expense.categoryId))) &&
      myShareOf(expense, personId) > 0,
  );
}

export function totalShare(expenses: ExpenseWithShares[], personId: string, range: DateRange, categoryIds?: string[]): number {
  return costTo(expenses, personId, range, categoryIds).reduce((sum, expense) => sum + myShareOf(expense, personId), 0);
}

export interface CategorySpend {
  /** null = uncategorised. */
  categoryId: string | null;
  totalPaise: number;
  count: number;
}

export function spendByCategory(expenses: ExpenseWithShares[], personId: string, range: DateRange): CategorySpend[] {
  const totals = new Map<string, CategorySpend>();
  for (const expense of costTo(expenses, personId, range)) {
    const key = expense.categoryId ?? '';
    const entry = totals.get(key) ?? { categoryId: expense.categoryId, totalPaise: 0, count: 0 };
    entry.totalPaise += myShareOf(expense, personId);
    entry.count += 1;
    totals.set(key, entry);
  }
  return [...totals.values()].sort((a, b) => b.totalPaise - a.totalPaise);
}

export interface BucketSpend {
  bucketStart: string;
  label: string;
  totalPaise: number;
}

/** One bucket per calendar month, oldest first, ending with the month of `referenceIso`. */
export function spendByMonth(expenses: ExpenseWithShares[], personId: string, referenceIso: string, months: number): BucketSpend[] {
  const buckets: BucketSpend[] = [];
  for (let offset = months - 1; offset >= 0; offset--) {
    const range = rangeOfMonth(`${addMonthsIso(referenceIso, -offset).slice(0, 7)}-01`);
    buckets.push({
      bucketStart: range.from,
      label: MONTH_SHORT[Number(range.from.slice(5, 7)) - 1] ?? '',
      totalPaise: totalShare(expenses, personId, range),
    });
  }
  return buckets;
}

export interface DescriptionTotal {
  description: string;
  totalPaise: number;
  count: number;
}

export function topDescriptions(expenses: ExpenseWithShares[], personId: string, range: DateRange, limit: number): DescriptionTotal[] {
  const totals = new Map<string, DescriptionTotal>();
  for (const expense of costTo(expenses, personId, range)) {
    const description = expense.description.trim();
    const key = description.toLowerCase();
    if (key === '' || key === 'expense') continue;
    const entry = totals.get(key) ?? { description, totalPaise: 0, count: 0 };
    entry.totalPaise += myShareOf(expense, personId);
    entry.count += 1;
    totals.set(key, entry);
  }
  return [...totals.values()].sort((a, b) => b.totalPaise - a.totalPaise).slice(0, limit);
}

export function biggestExpense(expenses: ExpenseWithShares[], personId: string, range: DateRange): ExpenseWithShares | null {
  return costTo(expenses, personId, range).reduce<ExpenseWithShares | null>(
    (best, expense) => (!best || myShareOf(expense, personId) > myShareOf(best, personId) ? expense : best),
    null,
  );
}

export interface AccountSpend {
  /** null = no payment method recorded. */
  accountId: string | null;
  paidPaise: number;
  count: number;
}

/** Expenses `personId` paid up front, grouped by payment method, most used first. */
export function paidByAccount(expenses: ExpenseWithShares[], personId: string, range: DateRange): AccountSpend[] {
  const totals = new Map<string, AccountSpend>();
  for (const expense of expenses) {
    if (expense.deletedAt || expense.payerPersonId !== personId || !inRange(expense.date, range)) continue;
    const key = expense.accountId ?? '';
    const entry = totals.get(key) ?? { accountId: expense.accountId, paidPaise: 0, count: 0 };
    entry.paidPaise += expense.amountPaise;
    entry.count += 1;
    totals.set(key, entry);
  }
  return [...totals.values()].sort((a, b) => b.count - a.count);
}

export function weekdayWeekendSplit(
  expenses: ExpenseWithShares[],
  personId: string,
  range: DateRange,
): { weekdayPaise: number; weekendPaise: number } {
  let weekdayPaise = 0;
  let weekendPaise = 0;
  for (const expense of costTo(expenses, personId, range)) {
    const day = parseIsoDate(expense.date).getDay();
    if (day === 0 || day === 6) weekendPaise += myShareOf(expense, personId);
    else weekdayPaise += myShareOf(expense, personId);
  }
  return { weekdayPaise, weekendPaise };
}

/** Signed whole-percent change from `previous` to `current`; null when there is no baseline. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}
