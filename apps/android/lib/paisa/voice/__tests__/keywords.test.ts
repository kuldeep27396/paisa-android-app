import { describe, expect, it } from "bun:test";
import { makeAccount, makeCategory } from '@/lib/paisa/test/fixtures';
import { accountTypePhrases, categoryKeywords, distinctiveAccountWords, longestPhraseAt } from '../keywords';

const groceries = makeCategory({ id: 'cat-groceries', name: 'Groceries', emoji: '🛒' });
const transport = makeCategory({ id: 'cat-transport', name: 'Transport', emoji: '🚗' });
const baby = makeCategory({ id: 'cat-x', name: 'Baby & Kids', emoji: '👶', isCustom: true });

describe('categoryKeywords', () => {
  it('combines the table with words of the category name, in category order, without repeats', () => {
    const keywords = categoryKeywords([groceries, transport, baby]);
    expect(keywords).toContainEqual({ categoryId: 'cat-groceries', phrase: 'sabzi' });
    expect(keywords).toContainEqual({ categoryId: 'cat-groceries', phrase: 'groceries' });
    expect(keywords).toContainEqual({ categoryId: 'cat-x', phrase: 'baby' });
    // "transport" is already a keyword from the table, so it is listed once.
    expect(keywords.filter((keyword) => keyword.phrase === 'transport')).toHaveLength(1);
  });
});

describe('longestPhraseAt', () => {
  const words = 'took a credit card'.split(' ').map((value) => ({ value }));

  it('returns the longest phrase that starts at the position', () => {
    expect(longestPhraseAt(words, 2, ['card', 'credit card', 'credit'])).toBe('credit card');
    expect(longestPhraseAt(words, 3, ['card', 'credit card'])).toBe('card');
    expect(longestPhraseAt(words, 0, ['card', 'credit card'])).toBeNull();
  });
});

describe('accounts', () => {
  it('finds the words that identify an account by name and phrases that identify it by type', () => {
    expect(distinctiveAccountWords(makeAccount({ name: 'HDFC Regalia Card' }))).toEqual(['hdfc', 'regalia']);
    expect(distinctiveAccountWords(makeAccount({ name: 'Savings Account' }))).toEqual([]);
    expect(accountTypePhrases('card')).toContain('credit card');
  });
});
