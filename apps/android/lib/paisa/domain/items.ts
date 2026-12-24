import { allocateByWeights } from './splits';
import type { BillItem } from './types';

export class ItemsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ItemsError';
  }
}

export interface ItemsResult {
  /** Items plus tax and tip. */
  totalPaise: number;
  /** What each person owes, adding up to the total exactly. */
  owed: Record<string, number>;
}

/**
 * Splits a bill line by line. Each line is shared equally by the people who had it, and tax and tip
 * (`extraPaise`) are spread in proportion to what each person's lines came to. Leftover paise go by largest remainder.
 */
export function splitByItems(items: readonly BillItem[], extraPaise: number): ItemsResult {
  if (items.length === 0) throw new ItemsError('Add at least one item');
  if (!Number.isInteger(extraPaise) || extraPaise < 0) throw new ItemsError('Tax and tip cannot be less than zero');
  const subtotal: Record<string, number> = {};
  for (const item of items) {
    if (!Number.isInteger(item.amountPaise) || item.amountPaise <= 0) throw new ItemsError(`Enter a price for ${item.name || 'every item'}`);
    const people = [...new Set(item.personIds)];
    if (people.length === 0) throw new ItemsError(`Pick who had ${item.name || 'each item'}`);
    const parts = allocateByWeights(item.amountPaise, people.map(() => 1));
    people.forEach((personId, index) => {
      subtotal[personId] = (subtotal[personId] ?? 0) + (parts[index] ?? 0);
    });
  }
  const ids = Object.keys(subtotal);
  const extras = extraPaise > 0 ? allocateByWeights(extraPaise, ids.map((id) => subtotal[id] ?? 0)) : ids.map(() => 0);
  const owed = Object.fromEntries(ids.map((id, index) => [id, (subtotal[id] ?? 0) + (extras[index] ?? 0)]));
  return { totalPaise: items.reduce((sum, item) => sum + item.amountPaise, 0) + extraPaise, owed };
}
