import { describe, expect, test } from 'bun:test';

import { emptyDb, type Db } from '../../db';
import { alice, ALICE_ID, makeAccount, makeCategory, makeExpense, makeGroup, makePerson, ME_ID } from '../../test/fixtures';
import { numbersGrounded } from '../../ai/guard';
import { answerQuestion } from '../chat';
import { resolveRange } from '../ranges';

const TODAY = '2026-12-21'; // a Monday
const book = (): Db => ({
  ...emptyDb(),
  people: [makePerson(), alice()],
  groups: [makeGroup()],
  members: [{ groupId: 'g1', personId: ME_ID, joinedAt: '' }, { groupId: 'g1', personId: ALICE_ID, joinedAt: '' }],
  accounts: [makeAccount()],
  categories: [makeCategory({ id: 'cat-transport', name: 'Transport', sortOrder: 0 }), makeCategory({ id: 'cat-food', name: 'Food & drink', sortOrder: 1 })],
  expenses: [
    makeExpense('e1', ME_ID, 100000, [ME_ID, ALICE_ID], { description: 'Dinner', categoryId: 'cat-food', date: '2026-12-20' }),
    makeExpense('e2', ME_ID, 20000, [ME_ID], { description: 'Petrol', categoryId: 'cat-transport', date: '2026-12-21' }),
    makeExpense('e3', ME_ID, 40000, [ME_ID], { description: 'Train', categoryId: 'cat-transport', date: '2026-11-15' }),
  ],
  budgets: [{ id: 'b1', categoryId: 'cat-food', amountPaise: 55000, createdAt: '', updatedAt: '' }],
  settings: { ...emptyDb().settings, meId: ME_ID, onboardingDone: true, defaultGroupId: 'g1' },
});
const ask = (question: string) => answerQuestion(book(), question, TODAY);

describe('time ranges', () => {
  const range = (text: string) => { const r = resolveRange(text, TODAY); return [r.from, r.to]; };
  test('named spans', () => {
    expect(range('today')).toEqual(['2026-12-21', '2026-12-21']);
    expect(range('spent yesterday?')).toEqual(['2026-12-20', '2026-12-20']);
    expect(range('last month')).toEqual(['2026-11-01', '2026-11-30']);
    expect(range('in the last 7 days')).toEqual(['2026-12-15', '2026-12-21']);
    expect(range('how much')).toEqual(['2026-12-01', '2026-12-31']);
  });
  test('a named month is the most recent one that is not in the future', () => {
    expect(range('in november')).toEqual(['2026-11-01', '2026-11-30']);
    expect(range('december')).toEqual(['2026-12-01', '2026-12-31']);
    expect(range('in jan')).toEqual(['2026-01-01', '2026-01-31']);
  });
  test('a named salary month starts in that month, even before payday', () => {
    expect(resolveRange('december', TODAY, 25)).toEqual({ from: '2026-12-25', to: '2027-01-24', label: '25 Dec 2026 – 24 Jan 2027' });
    expect(resolveRange('february', TODAY, 31)).toEqual({ from: '2026-02-28', to: '2026-03-30', label: '28 Feb – 30 Mar 2026' });
  });
});

describe('ask your money', () => {
  test('monthly questions use the selected day and daily questions keep their dates', () => {
    const db = book();
    db.settings.monthStartDay = 20;
    expect(answerQuestion(db, 'how much did I spend', '2026-12-19').text).toBe('You spent ₹0.00 this month.');
    expect(answerQuestion(db, 'how much did I spend today', TODAY).text).toBe('You spent ₹200.00 today.');
    expect(answerQuestion(db, 'how much did I spend in december', TODAY).text).toContain('₹700.00 20 Dec 2026 – 19 Jan 2027');
  });
  test('spending counts my share, not what I paid', () => {
    const reply = ask('How much did I spend this month?');
    expect(reply.intent).toBe('spend_total');
    expect(reply.text).toBe('You spent ₹700.00 this month.');
  });
  test('spending on one category, in another month', () => {
    expect(ask('how much did i spend on petrol last month').text).toBe('You spent ₹400.00 on Transport last month.');
  });
  test('who owes whom', () => {
    const reply = ask('who owes me?');
    expect(reply.intent).toBe('balances');
    expect(reply.text).toContain('Alice owes you ₹500.00.');
  });
  test('budget status', () => {
    expect(ask('how are my budgets').text).toBe('Food & drink: ₹500.00 of ₹550.00 used (91%), nearly used up.');
  });
  test('biggest expense, breakdown and month comparison', () => {
    expect(ask('biggest expense this month').text).toBe('Your largest expense this month was ₹500.00 on Dinner.');
    expect(ask('where did my money go?').facts).toEqual(['Your spending this month:', 'Food & drink ₹500.00.', 'Transport ₹200.00.']);
    expect(ask('compare with last month').text).toBe('You spent ₹700.00 this month and ₹400.00 last month. That is 75% more.');
  });
  test('"add …" gives a draft and saves nothing', () => {
    const db = book();
    const reply = answerQuestion(db, 'add 250 haircut cash', TODAY);
    expect(reply.intent).toBe('add_expense');
    expect(reply.draft).toMatchObject({ amountPaise: 25000, description: 'Haircut', accountId: 'cash' });
    expect(db.expenses).toHaveLength(3);
  });
  test('anything else explains what can be asked', () => {
    const reply = ask('what is the meaning of life');
    expect(reply.intent).toBe('unknown');
    expect(reply.text).toContain('I can answer');
  });
  test('every answer passes its own number guard', () => {
    for (const question of ['how much did I spend', 'who owes me', 'budgets', 'compare months', 'biggest']) {
      const reply = ask(question);
      expect(numbersGrounded(reply.text, reply.facts)).toBe(true);
    }
  });
});
