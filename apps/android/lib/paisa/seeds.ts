export interface SeedCategory {
  id: string;
  name: string;
  emoji: string;
}

/** Fixed ids so budgets, voice keywords and the AI grammar can refer to them. */
export const DEFAULT_CATEGORIES: readonly SeedCategory[] = [
  { id: 'cat-food', name: 'Food & Drink', emoji: '🍔' },
  { id: 'cat-groceries', name: 'Groceries', emoji: '🛒' },
  { id: 'cat-transport', name: 'Transport', emoji: '🚗' },
  { id: 'cat-housing', name: 'Housing', emoji: '🏠' },
  { id: 'cat-utilities', name: 'Bills & Utilities', emoji: '⚡' },
  { id: 'cat-mobile', name: 'Recharge & Mobile', emoji: '📱' },
  { id: 'cat-shopping', name: 'Shopping', emoji: '🛍️' },
  { id: 'cat-entertainment', name: 'Entertainment', emoji: '🎬' },
  { id: 'cat-drinks', name: 'Drinks & Nightlife', emoji: '🍻' },
  { id: 'cat-health', name: 'Health', emoji: '🏥' },
  { id: 'cat-travel', name: 'Travel', emoji: '✈️' },
  { id: 'cat-education', name: 'Education', emoji: '🎓' },
  { id: 'cat-gifts', name: 'Gifts & Donations', emoji: '🎁' },
  { id: 'cat-pets', name: 'Pets', emoji: '🐕' },
  { id: 'cat-other', name: 'Other', emoji: '🧾' },
];

export const DEFAULT_CATEGORIES_ID_SET: ReadonlySet<string> = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

export const DEFAULT_ACCOUNTS: readonly { name: string; type: 'cash'; isDefault: boolean }[] = [
  { name: 'Cash', type: 'cash', isDefault: true },
];

/** The group every new profile starts with: just the user, for personal spending. */
export const DEFAULT_GROUP = { name: 'Personal', emoji: '🏠' } as const;

/** Avatar colours, assigned to new people in order. */
export const PERSON_PALETTE: readonly string[] = [
  '#0B7A5A', '#B45309', '#1D4ED8', '#9D174D', '#6D28D9', '#0E7490', '#4D7C0F', '#B91C1C', '#A16207', '#334155',
];
