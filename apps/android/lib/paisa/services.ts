import { canChangeCurrency } from './books';
import { computeFriendTotals, computeGroupBalances, simplifyDebts, type GroupBalances } from './domain/ledger';
import { CURRENCIES, INR, formatPaise, isValidAmountMinor, type CurrencyFormat } from './domain/money';
import { computeShares } from './domain/splits';
import type {
  Account, AccountType, Category, Debt, ExpenseShare, ExpenseWithShares, Group, NewExpenseInput,
  NewSettlementInput, Person, Settlement, UpdateExpenseInput,
} from './domain/types';
import type { AppSettings, Db } from './db';
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES, DEFAULT_CATEGORIES_ID_SET, DEFAULT_GROUP, PERSON_PALETTE } from './seeds';
import { isValidUpiId } from './upi/upi';
import { isValidIsoDate, nowIso } from './utils/date';
import { uuid } from './utils/ids';

/** A business rule said no. The message is written for the person using the app. */
export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

const stamps = () => {
  const now = nowIso();
  return { createdAt: now, updatedAt: now, deletedAt: null };
};
const live = <T extends { deletedAt: string | null }>(rows: readonly T[]): T[] => rows.filter((row) => !row.deletedAt);
const cleanName = (name: string, what: string): string => {
  const trimmed = name.trim();
  if (!trimmed) throw new RuleError(`Enter a name for the ${what}`);
  return trimmed;
};

// ───────── reading ─────────

export const currencyOf = (db: Db): CurrencyFormat =>
  CURRENCIES.find((currency) => currency.code === db.settings.currencyCode) ?? INR;
export const me = (db: Db): Person | undefined => db.people.find((person) => person.isMe && !person.deletedAt);
export const people = (db: Db): Person[] => live(db.people);
export const accounts = (db: Db): Account[] => live(db.accounts);
export const categories = (db: Db): Category[] => live(db.categories).sort((a, b) => a.sortOrder - b.sortOrder);
export const groups = (db: Db): Group[] => live(db.groups);
export const activeGroups = (db: Db): Group[] => groups(db).filter((group) => !group.archived);
export const groupById = (db: Db, id: string): Group | undefined => groups(db).find((group) => group.id === id);

const liveGroupIds = (db: Db): Set<string> => new Set(groups(db).map((group) => group.id));
/** Expenses and payments of deleted groups are hidden from every list and total. */
export const expenses = (db: Db): ExpenseWithShares[] => {
  const ids = liveGroupIds(db);
  return live(db.expenses).filter((expense) => ids.has(expense.groupId));
};
export const settlements = (db: Db): Settlement[] => {
  const ids = liveGroupIds(db);
  return live(db.settlements).filter((settlement) => ids.has(settlement.groupId));
};

export function groupMembers(db: Db, groupId: string): Person[] {
  const byId = new Map(people(db).map((person) => [person.id, person]));
  return db.members
    .filter((membership) => membership.groupId === groupId)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
    .flatMap((membership) => byId.get(membership.personId) ?? []);
}
export const groupExpenses = (db: Db, groupId: string) => expenses(db).filter((expense) => expense.groupId === groupId);
export const groupSettlements = (db: Db, groupId: string) => settlements(db).filter((s) => s.groupId === groupId);

export interface GroupBalanceView extends GroupBalances {
  /** What the Balances tab lists: simplified transfers when the group has that turned on. */
  shown: Debt[];
}
export function groupBalances(db: Db, groupId: string): GroupBalanceView {
  const balances = computeGroupBalances(groupExpenses(db, groupId), groupSettlements(db, groupId));
  const group = groupById(db, groupId);
  return { ...balances, shown: group?.simplifyDebts ? simplifyDebts(balances.net) : balances.pairwise };
}

/** Across every active group: what I am owed and what I owe, from the pairwise debts that involve me. */
export function totalsForMe(db: Db): { owedToMe: number; iOwe: number; friends: { personId: string; netPaise: number }[] } {
  const meId = db.settings.meId ?? '';
  const lists = activeGroups(db).map((group) => groupBalances(db, group.id).pairwise);
  const friends = computeFriendTotals(lists, meId);
  return {
    owedToMe: friends.filter((f) => f.netPaise > 0).reduce((sum, f) => sum + f.netPaise, 0),
    iOwe: friends.filter((f) => f.netPaise < 0).reduce((sum, f) => sum - f.netPaise, 0),
    friends,
  };
}

// ───────── onboarding and settings ─────────

/** First run: my profile, the starter categories and accounts, and a "Personal" group with only me in it. */
export function completeOnboarding(db: Db, name: string): Db {
  if (db.settings.onboardingDone && me(db)) return db;
  const mine: Person = { id: uuid(), name: cleanName(name, 'profile'), color: PERSON_PALETTE[0] ?? '#0B7A5A', upiId: null, isMe: true, ...stamps() };
  const personal: Group = { id: uuid(), name: DEFAULT_GROUP.name, emoji: DEFAULT_GROUP.emoji, simplifyDebts: false, archived: false, ...stamps() };
  return {
    ...db,
    people: [...db.people.filter((person) => !person.isMe), mine],
    accounts: db.accounts.length ? db.accounts : DEFAULT_ACCOUNTS.map((a) => ({ id: uuid(), name: a.name, type: a.type, last4: null, isDefault: a.isDefault, ...stamps() })),
    categories: db.categories.length ? db.categories : DEFAULT_CATEGORIES.map((c, index) => ({ ...c, isCustom: false, sortOrder: index, ...stamps() })),
    groups: [...db.groups, personal],
    members: [...db.members, { groupId: personal.id, personId: mine.id, joinedAt: nowIso() }],
    settings: { ...db.settings, onboardingDone: true, meId: mine.id, defaultGroupId: personal.id },
  };
}

export function updateSettings(db: Db, patch: Partial<AppSettings>): Db {
  if (patch.currencyCode !== undefined && patch.currencyCode !== db.settings.currencyCode && !canChangeCurrency(db)) {
    throw new RuleError('Currency cannot be changed after adding expenses, payments, income, or budgets.');
  }
  return { ...db, settings: { ...db.settings, ...patch } };
}

/** Replaces everything with a backup that has already been read and checked. The lock choice belongs to this phone and stays. */
export function restoreBackup(db: Db, incoming: Db): Db {
  return { ...incoming, settings: { ...incoming.settings, appLock: db.settings.appLock, language: db.settings.language } };
}

// ───────── people ─────────

export function nextColor(db: Db): string {
  const counts = new Map(PERSON_PALETTE.map((color) => [color, 0]));
  for (const person of people(db)) counts.set(person.color, (counts.get(person.color) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => a[1] - b[1])[0]?.[0] ?? '#334155';
}

/** A UPI ID is optional. Empty means none; anything else has to look like name@bank. */
function cleanUpiId(value: string | null | undefined): string | null {
  const id = value?.trim().toLowerCase() ?? '';
  if (!id) return null;
  if (!isValidUpiId(id)) throw new RuleError('A UPI ID looks like name@bank. Check it, or leave it empty.');
  return id;
}

export function addPerson(db: Db, input: { name: string; upiId?: string | null }): { db: Db; person: Person } {
  const person: Person = { id: uuid(), name: cleanName(input.name, 'person'), color: nextColor(db), upiId: cleanUpiId(input.upiId), isMe: false, ...stamps() };
  return { db: { ...db, people: [...db.people, person] }, person };
}

export function updatePerson(db: Db, id: string, patch: { name?: string; upiId?: string | null }): Db {
  return {
    ...db,
    people: db.people.map((person) =>
      person.id !== id ? person : {
        ...person,
        name: patch.name !== undefined ? cleanName(patch.name, 'person') : person.name,
        upiId: patch.upiId !== undefined ? cleanUpiId(patch.upiId) : person.upiId,
        updatedAt: nowIso(),
      }),
  };
}

/** Why this person cannot be deleted yet, or null when they can. */
export function personBlocker(db: Db, id: string): string | null {
  const person = db.people.find((p) => p.id === id);
  if (person?.isMe) return 'This is you, so it cannot be deleted.';
  const inGroups = db.members.filter((m) => m.personId === id).flatMap((m) => groupById(db, m.groupId) ?? []);
  if (inGroups.length) return `Still a member of ${inGroups.map((g) => g.name).join(', ')}. Remove them from the group first.`;
  const onRecords =
    expenses(db).some((e) => e.payerPersonId === id || e.shares.some((s) => s.personId === id)) ||
    settlements(db).some((s) => s.fromPersonId === id || s.toPersonId === id);
  return onRecords ? 'They appear on expenses or payments, so their history has to stay.' : null;
}

export function deletePerson(db: Db, id: string): Db {
  const blocker = personBlocker(db, id);
  if (blocker) throw new RuleError(blocker);
  return { ...db, people: db.people.map((p) => (p.id === id ? { ...p, deletedAt: nowIso() } : p)) };
}

// ───────── groups ─────────

export function createGroup(db: Db, input: { name: string; emoji: string | null; memberIds: string[] }): { db: Db; group: Group } {
  const memberIds = [...new Set(input.memberIds)];
  if (memberIds.length === 0) throw new RuleError('A group needs at least one member');
  const group: Group = { id: uuid(), name: cleanName(input.name, 'group'), emoji: input.emoji, simplifyDebts: false, archived: false, ...stamps() };
  const joinedAt = nowIso();
  return {
    db: { ...db, groups: [...db.groups, group], members: [...db.members, ...memberIds.map((personId) => ({ groupId: group.id, personId, joinedAt }))] },
    group,
  };
}

export function updateGroup(db: Db, id: string, patch: Partial<Pick<Group, 'name' | 'emoji' | 'simplifyDebts' | 'archived' | 'tripStart' | 'tripEnd'>>): Db {
  const start = patch.tripStart, end = patch.tripEnd;
  if (start || end) {
    if (!start || !end || !isValidIsoDate(start) || !isValidIsoDate(end)) throw new RuleError('A trip needs a first and a last day');
    if (end < start) throw new RuleError('The last day of the trip is before the first');
  }
  const next = patch.name !== undefined ? { ...patch, name: cleanName(patch.name, 'group') } : patch;
  return { ...db, groups: db.groups.map((g) => (g.id === id ? { ...g, ...next, updatedAt: nowIso() } : g)) };
}

/** Hidden everywhere, data kept. The default group moves to another active group. */
export function deleteGroup(db: Db, id: string): Db {
  const groupsNext = db.groups.map((g) => (g.id === id ? { ...g, deletedAt: nowIso() } : g));
  const fallback = groupsNext.find((g) => !g.deletedAt && !g.archived)?.id ?? null;
  return {
    ...db,
    groups: groupsNext,
    settings: db.settings.defaultGroupId === id ? { ...db.settings, defaultGroupId: fallback } : db.settings,
  };
}

export function addMember(db: Db, groupId: string, personId: string): Db {
  if (db.members.some((m) => m.groupId === groupId && m.personId === personId)) return db;
  return { ...db, members: [...db.members, { groupId, personId, joinedAt: nowIso() }] };
}

/** Why this member cannot leave the group yet, naming the records in the way, or null when they can. */
export function memberBlocker(db: Db, groupId: string, personId: string): string | null {
  const names = [
    ...groupExpenses(db, groupId)
      .filter((e) => e.payerPersonId === personId || e.shares.some((s) => s.personId === personId))
      .map((e) => e.description),
    ...groupSettlements(db, groupId)
      .filter((s) => s.fromPersonId === personId || s.toPersonId === personId)
      .map((s) => `a payment of ${formatPaise(s.amountPaise, currencyOf(db))}`),
  ];
  if (names.length) {
    const shown = names.slice(0, 3).join(', ');
    return `Still part of ${shown}${names.length > 3 ? ` and ${names.length - 3} more` : ''}. Delete or edit those first.`;
  }
  if (groupMembers(db, groupId).length <= 1) return 'A group needs at least one member.';
  return null;
}

export function removeMember(db: Db, groupId: string, personId: string): Db {
  const blocker = memberBlocker(db, groupId, personId);
  if (blocker) throw new RuleError(blocker);
  return { ...db, members: db.members.filter((m) => !(m.groupId === groupId && m.personId === personId)) };
}

// ───────── expenses ─────────

function buildShares(db: Db, groupId: string, expenseId: string, input: UpdateExpenseInput): ExpenseShare[] {
  if (!isValidAmountMinor(input.amountPaise)) throw new RuleError('Enter an amount more than zero and within the limit');
  if (!input.description.trim()) throw new RuleError('Say what this was for');
  if (!isValidIsoDate(input.date)) throw new RuleError('Pick a valid date');
  const memberIds = new Set(groupMembers(db, groupId).map((person) => person.id));
  if (!memberIds.has(input.payerPersonId)) throw new RuleError('The person who paid has to be in this group');
  const owed = computeShares(input.amountPaise, input.split);
  for (const personId of Object.keys(owed)) {
    if (!memberIds.has(personId)) throw new RuleError('Everyone in the split has to be in this group');
  }
  const ids = new Set([...Object.keys(owed), input.payerPersonId]);
  return [...ids].map((personId) => ({
    expenseId,
    personId,
    paidPaise: personId === input.payerPersonId ? input.amountPaise : 0,
    owedPaise: owed[personId] ?? 0,
    splitValue: input.split.values[personId] ?? 0,
  }));
}

export function createExpense(db: Db, input: NewExpenseInput): { db: Db; expense: ExpenseWithShares } {
  if (!groupById(db, input.groupId)) throw new RuleError('Choose a group first');
  const id = uuid();
  const expense: ExpenseWithShares = {
    id, groupId: input.groupId, description: input.description.trim(), amountPaise: input.amountPaise,
    currency: input.currency ?? db.settings.currencyCode,
    payerPersonId: input.payerPersonId, accountId: input.accountId, categoryId: input.categoryId, date: input.date,
    splitType: input.split.type, note: input.note?.trim() || null, createdBy: input.createdBy,
    recurringId: input.recurringId ?? null, receipt: input.receipt ?? null, items: input.items ?? null, ...stamps(),
    shares: buildShares(db, input.groupId, id, input),
  };
  return { db: { ...db, expenses: [...db.expenses, expense] }, expense };
}

export function updateExpense(db: Db, id: string, input: UpdateExpenseInput): Db {
  const existing = db.expenses.find((e) => e.id === id);
  if (!existing) throw new RuleError('That expense no longer exists');
  const shares = buildShares(db, existing.groupId, id, input);
  return {
    ...db,
    expenses: db.expenses.map((e) =>
      e.id !== id ? e : {
        ...e, description: input.description.trim(), amountPaise: input.amountPaise, payerPersonId: input.payerPersonId,
        accountId: input.accountId, categoryId: input.categoryId, date: input.date, splitType: input.split.type,
        note: input.note?.trim() || null, updatedAt: nowIso(), shares,
        receipt: input.receipt !== undefined ? input.receipt : e.receipt,
        items: input.items !== undefined ? input.items : e.items,
      }),
  };
}

export const deleteExpense = (db: Db, id: string): Db =>
  ({ ...db, expenses: db.expenses.map((e) => (e.id === id ? { ...e, deletedAt: nowIso() } : e)) });
export const restoreExpense = (db: Db, id: string): Db =>
  ({ ...db, expenses: db.expenses.map((e) => (e.id === id ? { ...e, deletedAt: null } : e)) });

// ───────── payments ─────────

export function createSettlement(db: Db, input: NewSettlementInput): { db: Db; settlement: Settlement } {
  if (input.fromPersonId === input.toPersonId) throw new RuleError('Pick two different people');
  if (!isValidAmountMinor(input.amountPaise)) throw new RuleError('Enter an amount more than zero and within the limit');
  if (!isValidIsoDate(input.date)) throw new RuleError('Pick a valid date');
  const memberIds = new Set(groupMembers(db, input.groupId).map((person) => person.id));
  if (!memberIds.has(input.fromPersonId) || !memberIds.has(input.toPersonId)) throw new RuleError('Both people have to be in this group');
  const settlement: Settlement = { id: uuid(), ...input, currency: input.currency ?? db.settings.currencyCode, note: input.note?.trim() || null, status: input.status ?? 'confirmed', ...stamps() };
  return { db: { ...db, settlements: [...db.settlements, settlement] }, settlement };
}

export const deleteSettlement = (db: Db, id: string): Db =>
  ({ ...db, settlements: db.settlements.map((s) => (s.id === id ? { ...s, deletedAt: nowIso() } : s)) });
export const restoreSettlement = (db: Db, id: string): Db =>
  ({ ...db, settlements: db.settlements.map((s) => (s.id === id ? { ...s, deletedAt: null } : s)) });

// ───────── accounts ─────────

export interface AccountInput { name: string; type: AccountType; last4: string | null; isDefault: boolean }

function cleanAccount(input: AccountInput): AccountInput {
  const last4 = input.last4?.trim() || null;
  if (last4 !== null && !/^\d{4}$/.test(last4)) throw new RuleError('Last digits must be exactly 4 numbers');
  return { ...input, name: cleanName(input.name, 'account'), last4 };
}

/** Exactly one default: making one the default clears the others; the last default cannot be switched off. */
function withOneDefault(list: Account[], preferredId: string | null): Account[] {
  const alive = list.filter((a) => !a.deletedAt);
  const chosen = preferredId ?? alive.find((a) => a.isDefault)?.id ?? alive[0]?.id ?? null;
  return list.map((a) => ({ ...a, isDefault: !a.deletedAt && a.id === chosen }));
}

export function addAccount(db: Db, input: AccountInput): Db {
  const clean = cleanAccount(input);
  const account: Account = { id: uuid(), ...clean, ...stamps() };
  return { ...db, accounts: withOneDefault([...db.accounts, account], clean.isDefault ? account.id : null) };
}

export function updateAccount(db: Db, id: string, input: AccountInput): Db {
  const clean = cleanAccount(input);
  const list = db.accounts.map((a) => (a.id === id ? { ...a, ...clean, updatedAt: nowIso() } : a));
  const others = list.find((a) => a.id !== id && !a.deletedAt);
  return { ...db, accounts: withOneDefault(list, clean.isDefault ? id : others && !list.some((a) => a.id !== id && a.isDefault && !a.deletedAt) ? others.id : null) };
}

export const accountUseCount = (db: Db, id: string): number => expenses(db).filter((e) => e.accountId === id).length;

/** An account in use can only go when its expenses move to the default account. */
export function deleteAccount(db: Db, id: string, options: { reassign?: boolean } = {}): Db {
  const alive = accounts(db);
  if (alive.length <= 1) throw new RuleError('Keep at least one way to pay');
  const inUse = accountUseCount(db, id);
  if (inUse > 0 && !options.reassign) throw new RuleError(`${inUse} expenses were paid with this. Move them to your default account first.`);
  const list = withOneDefault(db.accounts.map((a) => (a.id === id ? { ...a, deletedAt: nowIso(), isDefault: false } : a)), null);
  const fallback = list.find((a) => a.isDefault)?.id ?? null;
  return {
    ...db,
    accounts: list,
    expenses: db.expenses.map((e) => (e.accountId === id ? { ...e, accountId: fallback } : e)),
  };
}

// ───────── categories and budgets ─────────

export function addCategory(db: Db, input: { name: string; emoji: string }): Db {
  const sortOrder = db.categories.reduce((max, c) => Math.max(max, c.sortOrder), -1) + 1;
  const category: Category = { id: uuid(), name: cleanName(input.name, 'category'), emoji: input.emoji.trim() || '🧾', isCustom: true, sortOrder, ...stamps() };
  return { ...db, categories: [...db.categories, category] };
}

export function updateCategory(db: Db, id: string, input: { name: string; emoji: string }): Db {
  return {
    ...db,
    categories: db.categories.map((c) =>
      c.id === id ? { ...c, name: cleanName(input.name, 'category'), emoji: input.emoji.trim() || c.emoji, updatedAt: nowIso() } : c),
  };
}

export function categoryBlocker(db: Db, id: string): string | null {
  if (DEFAULT_CATEGORIES_ID_SET.has(id)) return 'Starter categories can be renamed but not deleted.';
  const used = expenses(db).filter((e) => e.categoryId === id).length;
  if (used) return `${used} expenses use this category.`;
  if (db.budgets.some((b) => b.categoryId === id)) return 'This category has a budget. Remove the budget first.';
  return null;
}

export function deleteCategory(db: Db, id: string): Db {
  const blocker = categoryBlocker(db, id);
  if (blocker) throw new RuleError(blocker);
  return { ...db, categories: db.categories.map((c) => (c.id === id ? { ...c, deletedAt: nowIso() } : c)) };
}

/** One monthly budget per category: setting it again replaces the amount. */
export function setBudget(db: Db, categoryId: string, amountPaise: number): Db {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new RuleError('Enter a budget more than zero');
  const now = nowIso();
  const existing = db.budgets.find((b) => b.categoryId === categoryId);
  return {
    ...db,
    budgets: existing
      ? db.budgets.map((b) => (b.categoryId === categoryId ? { ...b, amountPaise, updatedAt: now } : b))
      : [...db.budgets, { id: uuid(), categoryId, amountPaise, createdAt: now, updatedAt: now }],
  };
}

export const removeBudget = (db: Db, categoryId: string): Db =>
  ({ ...db, budgets: db.budgets.filter((b) => b.categoryId !== categoryId) });
