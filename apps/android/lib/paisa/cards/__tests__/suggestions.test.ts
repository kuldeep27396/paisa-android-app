import { describe, expect, test } from 'bun:test';

import type { CardOffer } from '../catalog';
import { cardFromForm, formFromCard, OWN_WHERE } from '../custom';
import { suggestionForCard } from '../suggestions';

const mine: CardOffer = { id: 'own-1', bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: { shopping: 5 }, where: OWN_WHERE };
const listed: CardOffer = { id: 'hdfc-millennia', bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: {}, where: 'Listed card condition' };
const namelessBank: CardOffer = { ...mine, bank: 'Your card' };
// The real save path: cardFromForm stamps OWN_WHERE even on a listed card saved under its listed id.
const editedListed = cardFromForm(formFromCard(listed), listed.id);

describe('suggestionForCard', () => {
  test('a card the person typed in is offered to the shared list', () => {
    expect(suggestionForCard(mine, ['hdfc-millennia'], [])).toEqual({ bank: 'HDFC', name: 'Millennia', basePercent: 1, percents: { shopping: 5 } });
  });

  test('a listed card, a card with no bank and a card already sent are not offered', () => {
    expect(editedListed.where).toBe(OWN_WHERE);
    expect(suggestionForCard(editedListed, ['hdfc-millennia'], [])).toBeNull();
    expect(suggestionForCard(listed, ['hdfc-millennia'], [])).toBeNull();
    expect(suggestionForCard(namelessBank, [], [])).toBeNull();
    expect(suggestionForCard(mine, [], ['own-1'])).toBeNull();
  });
});