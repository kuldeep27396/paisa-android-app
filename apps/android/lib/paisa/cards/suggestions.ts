import type { CardOffer, SpendKind } from './catalog';
import { OWN_WHERE } from './custom';

/** The shared-list entry offered for a card: name, bank and rates. Never anything else (a card number never exists here). */
export interface CardSuggestion {
  bank: string;
  name: string;
  basePercent: number;
  percents: Partial<Record<SpendKind, number>>;
}

/**
 * What to send for a saved card, or null: a card from the shared list stays on the listed text even when the person
 * only edited it, a card with no bank named tells the shared list nothing new, and a card already offered is not
 * offered again on each edit.
 */
export function suggestionForCard(card: CardOffer, listedIds: readonly string[], sentIds: readonly string[]): CardSuggestion | null {
  if (listedIds.includes(card.id) || card.where !== OWN_WHERE || card.bank === 'Your card' || sentIds.includes(card.id)) return null;
  return { bank: card.bank, name: card.name, basePercent: card.basePercent, percents: card.percents };
}