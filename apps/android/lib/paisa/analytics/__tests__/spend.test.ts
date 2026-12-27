import { describe, expect, it } from "bun:test";
import type { Expense } from '@/lib/paisa/domain/types';
import { rangeThisMonth } from '../ranges';
import {
  biggestExpense, paidByAccount, percentChange, spendByCategory, spendByMonth, topDescriptions,
  totalShare, weekdayWeekendSplit,
} from '../spend';
import { ALICE_ID, ME_ID, makeExpense } from '@/lib/paisa/test/fixtures';

const REFERENCE = '2026-12-15'; // a Tuesday
const range = rangeThisMonth(REFERENCE);

/** An expense of `amountPaise` paid by me and split equally with Alice unless overridden. */
const expense = (id: string, amountPaise: number, extra: Partial<Expense> = {}) =>
  makeExpense(id, ME_ID, amountPaise, [ME_ID, ALICE_ID], { date: '2026-12-10', ...extra });

describe('my share', () => {
  it('counts what I owe, not what I paid up front', () => {
    expect(totalShare([expense('e1', 10000)], ME_ID, range)).toBe(5000);
    expect(totalShare([expense('e1', 10000)], 'nobody', range)).toBe(0);
  });

  it('ignores other months and deleted expenses', () => {
    const lastMonth = expense('e2', 90000, { date: '2026-11-30' });
    const deleted = expense('e3', 80000, { deletedAt: '2026-12-12T00:00:00.000Z' });
    expect(totalShare([lastMonth, deleted], ME_ID, range)).toBe(0);
  });

  it('filters by category', () => {
    const food = expense('e4', 40000, { categoryId: 'cat-food' });
    const fuel = expense('e5', 20000, { categoryId: 'cat-transport' });
    expect(totalShare([food, fuel], ME_ID, range, ['cat-food'])).toBe(20000);
  });
});

describe('spend facts', () => {
  it('groups by category, largest first, with an uncategorised bucket', () => {
    const list = [
      expense('a', 10000, { categoryId: 'cat-food' }),
      expense('b', 30000, { categoryId: 'cat-transport' }),
      expense('c', 5000),
    ];
    expect(spendByCategory(list, ME_ID, range)).toEqual([
      { categoryId: 'cat-transport', totalPaise: 15000, count: 1 },
      { categoryId: 'cat-food', totalPaise: 5000, count: 1 },
      { categoryId: null, totalPaise: 2500, count: 1 },
    ]);
  });

  it('builds one bucket per month, oldest first', () => {
    const list = [expense('dec', 120000), expense('nov', 40000, { date: '2026-11-20' }), expense('oct', 20000, { date: '2026-10-05' })];
    expect(spendByMonth(list, ME_ID, REFERENCE, 3)).toEqual([
      { bucketStart: '2026-10-01', label: 'Oct', totalPaise: 10000 },
      { bucketStart: '2026-11-01', label: 'Nov', totalPaise: 20000 },
      { bucketStart: '2026-12-01', label: 'Dec', totalPaise: 60000 },
    ]);
  });

  it('ends on the salary month that contains the reference day', () => {
    const list = [expense('late', 20000, { date: '2026-12-26' }), expense('early', 20000, { date: '2026-12-10' })];
    expect(spendByMonth(list, ME_ID, '2026-12-26', 2, 25).map((b) => [b.bucketStart, b.totalPaise])).toEqual([
      ['2026-11-25', 10000],
      ['2026-12-25', 10000],
    ]);
  });

  it('ranks descriptions and skips the generic "Expense"', () => {
    const list = [
      expense('a', 1000, { description: 'Pizza' }),
      expense('b', 2000, { description: 'pizza' }),
      expense('c', 9000, { description: 'Expense' }),
    ];
    expect(topDescriptions(list, ME_ID, range, 5)).toEqual([{ description: 'Pizza', totalPaise: 1500, count: 2 }]);
  });

  it('finds the biggest expense by my share, not by amount', () => {
    const small = expense('a', 10000); // my share 5000
    const largePaidByAlice = makeExpense('b', ALICE_ID, 30000, [ALICE_ID]); // my share 0
    expect(biggestExpense([small, largePaidByAlice], ME_ID, range)?.id).toBe('a');
  });

  it('counts what I paid by payment method, ignoring expenses paid by others', () => {
    const list = [
      expense('a', 1000, { accountId: 'cash' }),
      expense('b', 2000, { accountId: 'cash' }),
      makeExpense('c', ALICE_ID, 30000, [ME_ID, ALICE_ID], { date: '2026-12-10', accountId: 'hdfc' }),
    ];
    expect(paidByAccount(list, ME_ID, range)).toEqual([{ accountId: 'cash', paidPaise: 3000, count: 2 }]);
  });

  it('splits weekday and weekend spending', () => {
    // 10 Dec 2026 is a Thursday; 12 Dec is a Saturday; 13 Dec is a Sunday.
    const list = [expense('thu', 1000), expense('sat', 3000, { date: '2026-12-12' }), expense('sun', 5000, { date: '2026-12-13' })];
    expect(weekdayWeekendSplit(list, ME_ID, range)).toEqual({ weekdayPaise: 500, weekendPaise: 4000 });
  });

  it('computes a signed percentage change, or null without a baseline', () => {
    expect(percentChange(8000, 10000)).toBe(-20);
    expect(percentChange(12000, 10000)).toBe(20);
    expect(percentChange(500, 0)).toBeNull();
  });
});
