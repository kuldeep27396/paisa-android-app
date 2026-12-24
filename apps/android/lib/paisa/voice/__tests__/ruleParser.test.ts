import { describe, expect, it } from "bun:test";
import { makeAccount, makeCategory, makePerson } from '@/lib/paisa/test/fixtures';
import type { VoiceContext } from '../context';
import { ruleParseExpense } from '../ruleParser';
import { draftToInput } from '../saveDraft';
import { tokenizeTranscript } from '../tokenize';

const me = makePerson({ id: 'me', name: 'Meera', isMe: true });
const rahul = makePerson({ id: 'rahul', name: 'Rahul Kumar', isMe: false });

const ctx: VoiceContext = {
  today: '2026-12-18',
  meId: 'me',
  groupId: 'g1',
  accounts: [
    makeAccount({ id: 'acc-cash', name: 'Cash', type: 'cash', isDefault: true }),
    makeAccount({ id: 'acc-hdfc', name: 'HDFC Card', type: 'card', last4: '4321' }),
  ],
  categories: [
    makeCategory({ id: 'cat-food', name: 'Food & Drink', emoji: '🍔' }),
    makeCategory({ id: 'cat-groceries', name: 'Groceries', emoji: '🛒' }),
    makeCategory({ id: 'cat-transport', name: 'Transport', emoji: '🚗' }),
    makeCategory({ id: 'cat-shopping', name: 'Shopping', emoji: '🛍️' }),
    makeCategory({ id: 'cat-entertainment', name: 'Entertainment', emoji: '🎬' }),
  ],
  members: [me, rahul],
};

const parse = (text: string) => ruleParseExpense(tokenizeTranscript(text), ctx);

describe('ruleParseExpense', () => {
  it('reads an amount, a category by keyword and an account by its name', () => {
    expect(parse('two hundred and fifty rupees groceries on hdfc card')).toEqual({
      amountPaise: 25000,
      description: 'Groceries',
      accountId: 'acc-hdfc',
      categoryId: 'cat-groceries',
      payerPersonId: null,
      date: null,
      rawText: 'two hundred and fifty rupees groceries on hdfc card',
    });
  });

  it('understands Hinglish numbers and an account named only by its type', () => {
    expect(parse('do sau pachas ka petrol cash')).toMatchObject({
      amountPaise: 25000,
      accountId: 'acc-cash',
      categoryId: 'cat-transport',
      description: 'Transport',
    });
  });

  it('finds who paid from "<name> paid" and from "paid by <name>"', () => {
    expect(parse('rahul paid 1200 for dinner')).toMatchObject({
      amountPaise: 120000,
      payerPersonId: 'rahul',
      categoryId: 'cat-food',
      description: 'Food & Drink',
    });
    expect(parse('paid by rahul 850 bus ticket yesterday')).toMatchObject({
      amountPaise: 85000,
      payerPersonId: 'rahul',
      date: '2026-12-17',
      description: 'Ticket',
    });
  });

  it('treats a number that equals an account last-4 as that account, not as the amount', () => {
    expect(parse('4321 999 shopping myntra')).toMatchObject({ amountPaise: 99900, accountId: 'acc-hdfc' });
    expect(parse('2500 4321')).toMatchObject({ amountPaise: 250000, accountId: 'acc-hdfc' });
    // When it is the only number, it is the amount.
    expect(parse('4321')).toMatchObject({ amountPaise: 432100, accountId: null });
  });

  it('resolves "last <weekday>" to the most recent past date', () => {
    // 2026-12-18 is a Friday.
    expect(parse('movie 500 last friday')).toMatchObject({ amountPaise: 50000, date: '2026-12-11', categoryId: 'cat-entertainment' });
  });

  it('leaves the amount null when no amount was spoken (FR7.6)', () => {
    expect(parse('netflix subscription')).toMatchObject({ amountPaise: null, categoryId: 'cat-entertainment', description: 'Subscription' });
  });
});

describe('draftToInput', () => {
  const draft = { amountPaise: 25000, description: 'Petrol', accountId: null, categoryId: 'cat-transport', payerPersonId: null, date: null, rawText: 'two fifty petrol' };

  it('builds a voice expense: I pay, split equally between the members, today by default', () => {
    expect(draftToInput(draft, ctx)).toEqual({
      groupId: 'g1',
      description: 'Petrol',
      amountPaise: 25000,
      payerPersonId: 'me',
      accountId: null,
      categoryId: 'cat-transport',
      date: '2026-12-18',
      split: { type: 'equal', values: { me: 1, rahul: 1 } },
      note: null,
      createdBy: 'voice',
    });
  });

  it('refuses to save without an amount or without a group', () => {
    expect(() => draftToInput({ ...draft, amountPaise: null }, ctx)).toThrow('Enter an amount');
    expect(() => draftToInput(draft, { ...ctx, groupId: null })).toThrow('Choose a group first');
  });
});
