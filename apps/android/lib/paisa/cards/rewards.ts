import type { DateRange } from '../analytics/ranges';
import { inRange } from '../analytics/spend';
import type { Category, ExpenseWithShares } from '../domain/types';
import { SPEND_KINDS, type CardOffer, type SpendKind } from './catalog';

// The app's own category names → the kinds a card rewards. Rent and a category the person made up earn nothing special.
const KIND_BY_NAME: Record<string, SpendKind | null> = {
  'food & drink': 'dining', 'drinks & nightlife': 'dining', groceries: 'groceries', transport: 'transport',
  'bills & utilities': 'bills', 'recharge & mobile': 'bills', shopping: 'shopping', entertainment: 'entertainment',
  travel: 'travel', housing: null,
};

/** Which kind of spending a category is. Null for rent and the like, which cards do not reward and Paisa leaves out. */
export function kindOfCategory(category: Category | undefined): SpendKind | null {
  if (!category) return 'other';
  const known = KIND_BY_NAME[category.name.trim().toLowerCase()];
  return known === undefined ? 'other' : known;
}

export type SpendByKind = Record<SpendKind, number>;

/**
 * What I paid, in paise, by kind of spending. A card rewards the whole bill I put on it, so this counts the full
 * amount of every expense I paid for, not just my share of it. Rent is left out.
 */
export function paidByKind(expenses: readonly ExpenseWithShares[], categories: readonly Category[], meId: string, range: DateRange): SpendByKind {
  const totals = Object.fromEntries(SPEND_KINDS.map((kind) => [kind, 0])) as SpendByKind;
  const byId = new Map(categories.map((category) => [category.id, category]));
  for (const expense of expenses) {
    if (expense.payerPersonId !== meId || !inRange(expense.date, range)) continue;
    const kind = expense.categoryId ? kindOfCategory(byId.get(expense.categoryId)) : 'other';
    if (kind) totals[kind] += expense.amountPaise;
  }
  return totals;
}

export const rateFor = (card: CardOffer, kind: SpendKind): number => card.percents[kind] ?? card.basePercent;

// Rates are kept in hundredths of a percent so that 7.25% and 1.5% stay whole numbers; a reward is rounded down to the paisa.
const rewardAt = (paise: number, percent: number): number => Math.floor((paise * Math.round(percent * 100)) / 10_000);

/** What one card would have given back had everything been paid with it. */
export function rewardWith(card: CardOffer, spend: SpendByKind): number {
  return SPEND_KINDS.reduce((sum, kind) => sum + rewardAt(spend[kind], rateFor(card, kind)), 0);
}

/** What a set of cards would have given back, using the best of them for each kind of spending. */
export function rewardWithBest(cards: readonly CardOffer[], spend: SpendByKind): number {
  if (cards.length === 0) return 0;
  return SPEND_KINDS.reduce((sum, kind) => sum + rewardAt(spend[kind], Math.max(...cards.map((card) => rateFor(card, kind)))), 0);
}

export interface CardReport {
  /** Everything I paid that a card could reward. */
  spentPaise: number;
  /** Each card I have, with what it alone would have given back; the best first. */
  owned: { card: CardOffer; paise: number }[];
  /** The most my cards could have given back between them, and which card to use for what. */
  bestPaise: number;
  useFor: { kind: SpendKind; card: CardOffer; percent: number; paise: number }[];
  /** The one card I do not have that would add the most on top of mine. Null when none adds anything. */
  suggestion: { card: CardOffer; extraPaise: number; totalPaise: number } | null;
}

export function cardReport(spend: SpendByKind, catalog: readonly CardOffer[], ownedIds: readonly string[]): CardReport {
  const mine = catalog.filter((card) => ownedIds.includes(card.id));
  const bestPaise = rewardWithBest(mine, spend);
  const owned = mine.map((card) => ({ card, paise: rewardWith(card, spend) })).sort((a, b) => b.paise - a.paise || a.card.name.localeCompare(b.card.name));
  const useFor = SPEND_KINDS.flatMap((kind) => {
    if (spend[kind] === 0 || mine.length === 0) return [];
    const card = [...mine].sort((a, b) => rateFor(b, kind) - rateFor(a, kind) || a.name.localeCompare(b.name))[0];
    return card ? [{ kind, card, percent: rateFor(card, kind), paise: rewardAt(spend[kind], rateFor(card, kind)) }] : [];
  });
  const candidates = catalog
    .filter((card) => !ownedIds.includes(card.id))
    .map((card) => {
      const totalPaise = rewardWithBest([...mine, card], spend);
      return { card, totalPaise, extraPaise: totalPaise - bestPaise };
    })
    .filter((candidate) => candidate.extraPaise > 0)
    .sort((a, b) => b.extraPaise - a.extraPaise || a.card.name.localeCompare(b.card.name));
  return { spentPaise: SPEND_KINDS.reduce((sum, kind) => sum + spend[kind], 0), owned, bestPaise, useFor, suggestion: candidates[0] ?? null };
}
