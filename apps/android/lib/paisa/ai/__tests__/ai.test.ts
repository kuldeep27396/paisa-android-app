import { describe, expect, test } from 'bun:test';

import type { ExpenseDraft } from '../../domain/types';
import { makeAccount, makeCategory, makePerson } from '../../test/fixtures';
import type { VoiceContext } from '../../voice/context';
import { extractGrammar, hasGaps, mergeDraft, readModelFields, refineDraft } from '../extract';
import { numbersGrounded, phraseFacts } from '../guard';
import { AI_MODEL, isValidModelFile } from '../models';

const ctx: VoiceContext = {
  today: '2026-12-21', meId: 'me', groupId: 'g1', members: [makePerson()],
  accounts: [makeAccount(), makeAccount({ id: 'hdfc', name: 'HDFC Card', type: 'card', isDefault: false })],
  categories: [makeCategory({ id: 'cat-food', name: 'Food & drink' }), makeCategory()],
};
const rules = (over: Partial<ExpenseDraft> = {}): ExpenseDraft => ({
  amountPaise: 25000, description: 'Expense', accountId: null, categoryId: null, payerPersonId: null, date: null, rawText: '250 thing', ...over,
});

describe('number guard', () => {
  const facts = ['You spent ₹1,23,456.50 this month, 12% less than November.'];
  test('numbers from the facts pass, in any formatting', () => {
    expect(numbersGrounded('Nice, 12% down: ₹123456.5 spent.', facts)).toBe(true);
    expect(numbersGrounded('No numbers at all.', facts)).toBe(true);
  });
  test('a number the app did not work out fails', () => {
    expect(numbersGrounded('You spent ₹9,999.', facts)).toBe(false);
    expect(numbersGrounded('You are down 2%.', facts)).toBe(false);
  });
  test('a made-up number in the AI text falls back to the plain sentence', async () => {
    const plain = facts[0]!;
    const lying = await phraseFacts(async () => 'You spent ₹9,999 this month!', { facts, plain, maxWords: 40 });
    expect(lying).toEqual({ text: plain, aiPhrased: false });
    const honest = await phraseFacts(async () => '<think>hmm</think> Down 12% on November. ', { facts, plain, maxWords: 40 });
    expect(honest).toEqual({ text: 'Down 12% on November.', aiPhrased: true });
    const failing = await phraseFacts(async () => { throw new Error('no model'); }, { facts, plain, maxWords: 40 });
    expect(failing.aiPhrased).toBe(false);
  });
});

describe('model extraction', () => {
  test('the grammar only offers the user\'s own accounts and categories', () => {
    const grammar = extractGrammar(ctx);
    expect(grammar).toContain('account ::= "null" | "\\"cash\\"" | "\\"hdfc card\\""');
    expect(grammar).toContain('"\\"food & drink\\""');
  });
  test('the model never changes an amount the rules found', async () => {
    const reply = '{"amount":9999,"description":"masala dosa 9999","account":"hdfc card","category":"food & drink","date":"2026-12-20"}';
    const merged = await refineDraft(async () => reply, rules(), ctx);
    expect(merged.amountPaise).toBe(25000);
    expect(merged).toMatchObject({ description: 'Masala dosa', accountId: 'hdfc', categoryId: 'cat-food', date: '2026-12-20' });
  });
  test('the model never invents a missing amount even if it replies with one', async () => {
    const reply = '{"amount":700,"description":"dinner","account":null,"category":"food & drink","date":"2026-12-20"}';
    const merged = await refineDraft(async () => reply, rules({ amountPaise: null, description: 'Expense' }), ctx);
    expect(merged.amountPaise).toBeNull();
    expect(merged).toMatchObject({ description: 'Dinner', categoryId: 'cat-food', date: '2026-12-20' });
  });
  test('the model never overrides an amount or date the rules found', async () => {
    const reply = '{"amount":9999,"description":"masala dosa 9999","account":"hdfc card","category":"food & drink","date":"2026-01-01"}';
    const merged = await refineDraft(async () => reply, rules({ amountPaise: 120000, date: '2026-12-20' }), ctx);
    expect(merged.amountPaise).toBe(120000);
    expect(merged.date).toBe('2026-12-20');
  });
  test('the model only fills what the rules left empty', () => {
    const fields = readModelFields('{"amount":null,"description":"tea","account":"hdfc card","category":"other","date":null}', ctx);
    const merged = mergeDraft(rules({ description: 'Chai', accountId: 'cash', categoryId: 'cat-food' }), fields, ctx);
    expect(merged).toMatchObject({ description: 'Chai', accountId: 'cash', categoryId: 'cat-food', date: null });
  });
  test('unknown names, bad dates and broken replies are ignored', async () => {
    expect(readModelFields('{"description":null,"account":"sbi","category":"rent","date":"2026-13-40"}', ctx))
      .toEqual({ description: null, accountId: null, categoryId: null, date: null });
    expect(await refineDraft(async () => 'not json', rules(), ctx)).toEqual(rules());
    expect(await refineDraft(async () => { throw new Error('x'); }, rules(), ctx)).toEqual(rules());
  });
  test('a complete draft needs no model', () => {
    expect(hasGaps(rules())).toBe(true);
    expect(hasGaps(rules({ description: 'Chai', accountId: 'cash', categoryId: 'cat-food' }))).toBe(false);
  });
});

import { phraseFacts, semanticsPreserved } from '../guard';

describe('semantic guards on AI phrasing', () => {
  test('rejects flipped trend direction and swapped currency symbols', async () => {
    const facts = ['Your spending increased by 12% in December: ₹12,400.00.'];
    expect(semanticsPreserved('Your spending increased by 12% in December: ₹12,400.00.', facts)).toBe(true);
    expect(semanticsPreserved('Your spending decreased by 12% in December: ₹12,400.00.', facts)).toBe(false);
    expect(semanticsPreserved('Your spending increased by 12% in December: $12,400.00.', facts)).toBe(false);

    const flipped = await phraseFacts(
      async () => 'Your spending decreased by 12% at ₹12,400.00.',
      { facts, plain: 'Spending increased by 12%: ₹12,400.00.', maxWords: 20 },
    );
    expect(flipped).toEqual({ text: 'Spending increased by 12%: ₹12,400.00.', aiPhrased: false });
  });
});

describe('model file check', () => {
  const magic = Uint8Array.from([0x47, 0x47, 0x55, 0x46]);
  test('only the exact size with the right first bytes is kept', () => {
    expect(isValidModelFile(AI_MODEL.sizeBytes, magic)).toBe(true);
    expect(isValidModelFile(AI_MODEL.sizeBytes - 1, magic)).toBe(false);
    expect(isValidModelFile(AI_MODEL.sizeBytes, Uint8Array.from([60, 104, 116, 109]))).toBe(false);
  });
});
