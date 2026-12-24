import type { Account, Category, Expense, ExpenseWithShares, Group, Person, Settlement } from '@/lib/paisa/domain/types';

export const ME_ID = 'me';
export const ALICE_ID = 'alice';
export const BOB_ID = 'bob';
export const T0 = '2026-12-01T00:00:00.000Z';

export function makePerson(overrides: Partial<Person> = {}): Person {
  return {
    id: ME_ID, name: 'Me', color: '#0B7A5A', upiId: null, isMe: true,
    createdAt: T0, updatedAt: T0, deletedAt: null, ...overrides,
  };
}

export const alice = (overrides: Partial<Person> = {}) =>
  makePerson({ id: ALICE_ID, name: 'Alice', color: '#B45309', isMe: false, ...overrides });
export const bob = (overrides: Partial<Person> = {}) =>
  makePerson({ id: BOB_ID, name: 'Bob', color: '#1D4ED8', isMe: false, ...overrides });

export function makeGroup(overrides: Partial<Group> = {}): Group {
  return {
    id: 'g1', name: 'Home', emoji: '🏠', simplifyDebts: false, archived: false,
    createdAt: T0, updatedAt: T0, deletedAt: null, ...overrides,
  };
}

export function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'cash', name: 'Cash', type: 'cash', last4: null, isDefault: true,
    createdAt: T0, updatedAt: T0, deletedAt: null, ...overrides,
  };
}

export function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 'cat-other', name: 'Other', emoji: '🧾', isCustom: false, sortOrder: 14,
    createdAt: T0, updatedAt: T0, deletedAt: null, ...overrides,
  };
}

/** An expense paid by `payerId` and split equally among `participantIds`. */
export function makeExpense(
  id: string,
  payerId: string,
  amountPaise: number,
  participantIds: string[],
  extra: Partial<Expense> = {},
): ExpenseWithShares {
  const n = participantIds.length;
  const each = Math.floor(amountPaise / n);
  const shares = participantIds.map((personId, i) => ({
    expenseId: id,
    personId,
    paidPaise: personId === payerId ? amountPaise : 0,
    owedPaise: i === 0 ? amountPaise - each * (n - 1) : each,
    splitValue: 1,
  }));
  return {
    id, groupId: 'g1', description: 'Test expense', amountPaise, payerPersonId: payerId,
    accountId: null, categoryId: null, date: '2026-12-10', splitType: 'equal', note: null,
    createdBy: 'manual', createdAt: T0, updatedAt: T0, deletedAt: null, ...extra, shares,
  };
}

export function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: 's1', groupId: 'g1', fromPersonId: ALICE_ID, toPersonId: ME_ID, amountPaise: 100,
    date: '2026-12-12', note: null, createdAt: T0, updatedAt: T0, deletedAt: null, ...overrides,
  };
}
