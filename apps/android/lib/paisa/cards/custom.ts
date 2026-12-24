import { SPEND_KINDS, type CardOffer, type SpendKind } from './catalog';

/** What the person typed on the card form. Rates arrive as text, the way they were typed ("5", "7.25%", ""). */
export interface CardForm {
  name: string;
  bank: string;
  base: string;
  rates: Partial<Record<SpendKind, string>>;
}

/** The kinds that get their own field on the form; "everything else" is the card's base rate. */
export const RATE_KINDS: readonly SpendKind[] = SPEND_KINDS.filter((kind) => kind !== 'other');

export const OWN_WHERE = 'Rates you entered';

export class CardFormError extends Error {}

/**
 * A typed rate as a percent. Empty means "not filled in" (null). Takes a trailing % sign, a comma for the decimal
 * point and spaces; keeps at most two decimals. Anything that is not a number from 0 to 100 is refused.
 */
export function parsePercent(text: string): number | null {
  const clean = text.replace(/%/g, '').replace(',', '.').trim();
  if (clean === '') return null;
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new CardFormError('Type a percent such as 5 or 1.5');
  const value = Math.round(Number(clean) * 100) / 100;
  if (value > 100) throw new CardFormError('A rate cannot be more than 100%');
  return value;
}

/**
 * Turns the form into a card. A name is required; an empty base rate counts as 0; a kind left empty, or typed the
 * same as the base rate, simply earns the base rate. Only a name and rates are kept: the form has no card number.
 */
export function cardFromForm(form: CardForm, id: string): CardOffer {
  const name = form.name.trim();
  if (name === '') throw new CardFormError('Give the card a name');
  const basePercent = parsePercent(form.base) ?? 0;
  const percents: CardOffer['percents'] = {};
  for (const kind of RATE_KINDS) {
    const rate = parsePercent(form.rates[kind] ?? '');
    if (rate !== null && rate !== basePercent) percents[kind] = rate;
  }
  return { id, bank: form.bank.trim() || 'Your card', name, basePercent, percents, where: OWN_WHERE };
}

const shown = (value: number) => String(value);

/** A card back as form text, for editing. */
export function formFromCard(card: CardOffer): CardForm {
  const rates: CardForm['rates'] = {};
  for (const kind of RATE_KINDS) if (card.percents[kind] !== undefined) rates[kind] = shown(card.percents[kind]);
  return { name: card.name, bank: card.bank === 'Your card' ? '' : card.bank, base: shown(card.basePercent), rates };
}

export const EMPTY_CARD_FORM: CardForm = { name: '', bank: '', base: '', rates: {} };

/**
 * The list the screens use: the app's (or the server's) cards, with the person's own on top of it. Their version of
 * a listed card replaces it in place; a card they added themselves comes first.
 */
export function mergeCards(listed: readonly CardOffer[], own: readonly CardOffer[]): CardOffer[] {
  const mine = new Map(own.map((card) => [card.id, card]));
  const listedIds = new Set(listed.map((card) => card.id));
  return [...own.filter((card) => !listedIds.has(card.id)), ...listed.map((card) => mine.get(card.id) ?? card)];
}

interface CardSettings {
  cardIds?: string[];
  ownCards?: CardOffer[];
}

/** Saves a card the person added or changed, and ticks it: a card they typed in is one they have. */
export function saveOwnCard(settings: CardSettings, card: CardOffer): Required<CardSettings> {
  const own = settings.ownCards ?? [];
  const ids = settings.cardIds ?? [];
  return {
    ownCards: own.some((existing) => existing.id === card.id) ? own.map((existing) => (existing.id === card.id ? card : existing)) : [...own, card],
    cardIds: ids.includes(card.id) ? ids : [...ids, card.id],
  };
}

/**
 * Takes the person's version away. A card they added disappears and is unticked; a listed card they had changed goes
 * back to the listed figures and stays ticked.
 */
export function removeOwnCard(settings: CardSettings, id: string, listed: readonly CardOffer[]): Required<CardSettings> {
  const stillListed = listed.some((card) => card.id === id);
  return {
    ownCards: (settings.ownCards ?? []).filter((card) => card.id !== id),
    cardIds: stillListed ? (settings.cardIds ?? []) : (settings.cardIds ?? []).filter((cardId) => cardId !== id),
  };
}
