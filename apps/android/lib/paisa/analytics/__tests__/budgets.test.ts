import { describe, expect, it } from "bun:test";
import { ALICE_ID, ME_ID, makeExpense } from '@/lib/paisa/test/fixtures';
import { budgetProgress } from '../budgets';

const REFERENCE = '2026-12-15';
const budget = (categoryId: string, amountPaise: number) => ({
  id: `b-${categoryId}`, categoryId, amountPaise, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
});
const food = (id: string, amountPaise: number, date = '2026-12-10') =>
  makeExpense(id, ME_ID, amountPaise, [ME_ID, ALICE_ID], { date, categoryId: 'cat-food' });

describe('budgetProgress', () => {
  it('is ok below 80%, near from 80%, and over from 100%', () => {
    const justBelow = budgetProgress([food('a', 7900)], [budget('cat-food', 10000)], ME_ID, REFERENCE);
    expect(justBelow[0]).toMatchObject({ spentPaise: 3950, usedRatio: 0.395, status: 'ok' });

    const near = budgetProgress([food('b', 8000), food('c', 8000)], [budget('cat-food', 10000)], ME_ID, REFERENCE);
    expect(near[0]).toMatchObject({ spentPaise: 8000, usedRatio: 0.8, status: 'near' });

    const over = budgetProgress([food('d', 12000), food('e', 9000)], [budget('cat-food', 10000)], ME_ID, REFERENCE);
    expect(over[0]).toMatchObject({ spentPaise: 10500, usedRatio: 1.05, status: 'over' });
  });

  it('counts only the current month and the matching category', () => {
    const list = [food('nov', 50000, '2026-11-20'), food('dec', 50000)];
    const otherCategory = makeExpense('x', ME_ID, 40000, [ME_ID], { date: '2026-12-10', categoryId: 'cat-transport' });
    const status = budgetProgress([...list, otherCategory], [budget('cat-food', 10000)], ME_ID, REFERENCE);
    expect(status).toHaveLength(1);
    expect(status[0]?.spentPaise).toBe(25000);
  });

  it('returns nothing when there are no budgets', () => {
    expect(budgetProgress([food('a', 100)], [], ME_ID, REFERENCE)).toEqual([]);
  });

  it('follows the salary month when a start day is set', () => {
    // Reference 2026-12-10 with day 25: month is 25 Nov – 24 Dec, so 30 Nov counts and 20 Nov does not.
    const list = [food('in', 10000, '2026-11-30'), food('out', 10000, '2026-11-20')];
    const status = budgetProgress(list, [budget('cat-food', 10000)], ME_ID, '2026-12-10', 25);
    expect(status[0]?.spentPaise).toBe(5000);
  });
});
