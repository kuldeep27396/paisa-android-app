import { beforeEach, describe, expect, mock, test } from 'bun:test';

const storage = new Map<string, string>();
const writes: { op: 'set' | 'remove'; key: string; value?: string }[] = [];
const readThrowOnce = new Set<string>();
const readThrowAlways = new Set<string>();
const removeThrowOnce = new Set<string>();

const fakeAsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    if (readThrowAlways.has(key)) throw new Error(`read failed: ${key}`);
    if (readThrowOnce.has(key)) {
      readThrowOnce.delete(key);
      throw new Error(`read failed once: ${key}`);
    }
    return storage.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    writes.push({ op: 'set', key, value });
    storage.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    if (removeThrowOnce.has(key)) {
      removeThrowOnce.delete(key);
      throw new Error(`remove failed once: ${key}`);
    }
    writes.push({ op: 'remove', key });
    storage.delete(key);
  },
};

mock.module('@react-native-async-storage/async-storage', () => ({ default: fakeAsyncStorage }));

const {
  act,
  actWith,
  activateBook,
  deleteOwnerBook,
  getDb,
  hydrate,
  isBookReady,
  resetStoreForTests,
  restoreLastGood,
  retryOpen,
  useSaveStatus,
  getSaveStatus,
} = await import('../store');
const { emptyDb } = await import('../db');
const svc = await import('../services');

const bookKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.v1`;
const goodKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.good.v1`;
const INDEX_KEY = 'paisa.db.owners.v1';
const LEGACY_KEY = 'paisa.db.v1';

function seedBook(owner: string, name: string, amountPaise: number, receipt?: string) {
  let db = svc.completeOnboarding(emptyDb(owner), name);
  const meId = db.settings.meId ?? '';
  const personal = svc.groups(db)[0].id;
  db = svc.createExpense(db, {
    groupId: personal,
    description: `${name} expense`,
    amountPaise,
    payerPersonId: meId,
    accountId: null,
    categoryId: null,
    date: '2026-12-25',
    split: { type: 'equal', values: { [meId]: 1 } },
    note: null,
    createdBy: 'manual',
    receipt: receipt ? [receipt] : undefined,
  }).db;
  return db;
}

function writeSeed(owner: string, db: ReturnType<typeof seedBook>) {
  const raw = JSON.stringify(db);
  storage.set(bookKey(owner), raw);
  storage.set(goodKey(owner), raw);
}

beforeEach(() => {
  storage.clear();
  writes.length = 0;
  readThrowOnce.clear();
  readThrowAlways.clear();
  removeThrowOnce.clear();
  resetStoreForTests();
});

describe('store read-failure protection', () => {
  test('startup read error makes zero writes and Retry opening restores the ₹500 guest book', async () => {
    const guest = seedBook('guest', 'Guest', 50_000);
    writeSeed('guest', guest);
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest'] }));
    readThrowOnce.add(bookKey('guest'));

    await hydrate();
    expect(writes).toHaveLength(0);
    expect(getSaveStatus().readFailed).toBe(true);
    expect(isBookReady()).toBe(false);

    // Retrying opens the real book; cold reload confirms 50,000 paise intact.
    const retried = await retryOpen();
    expect(retried).toBe(true);
    expect(getSaveStatus().readFailed).toBe(false);
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);

    resetStoreForTests();
    await hydrate();
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);
    expect(useSaveStatus).toBeDefined();
  });

  test('act and actWith report failure instead of pretending to save on an unopenable book', async () => {
    const guest = seedBook('guest', 'Guest', 50_000);
    writeSeed('guest', guest);
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest'] }));
    readThrowAlways.add(bookKey('guest'));
    readThrowAlways.add(goodKey('guest'));

    await hydrate();
    expect(getSaveStatus().readFailed).toBe(true);
    const inputFor = (current: ReturnType<typeof getDb>) => {
      const meId = current.settings.meId ?? '';
      return {
        groupId: svc.groups(current)[0].id,
        description: 'New entry',
        amountPaise: 25_000,
        payerPersonId: meId,
        accountId: null,
        categoryId: null,
        date: '2026-12-26',
        split: { type: 'equal' as const, values: { [meId]: 1 } },
        note: null,
        createdBy: 'manual' as const,
      };
    };
    expect(act((current) => svc.createExpense(current, inputFor(current)).db)).toBe(false);
    expect(() => actWith((current) => svc.createExpense(current, inputFor(current)))).toThrow();

    readThrowAlways.delete(bookKey('guest'));
    readThrowAlways.delete(goodKey('guest'));
    const retried = await retryOpen();
    expect(retried).toBe(true);
    const created = actWith((current) => svc.createExpense(current, inputFor(current)));
    expect(getDb().expenses.some((expense) => expense.id === created.expense.id)).toBe(true);
  });

  test('switch read error makes zero writes and leaves the open book untouched', async () => {
    const guest = seedBook('guest', 'Guest', 50_000);
    const userA = seedBook('user-a', 'Asha', 75_000);
    writeSeed('guest', guest);
    writeSeed('user-a', userA);
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest', 'user-a'] }));

    await hydrate();
    writes.length = 0;
    readThrowOnce.add(bookKey('user-a'));

    const res = await activateBook('user-a', 'switch');
    expect(res.ok).toBe(false);
    expect(writes).toHaveLength(0);
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);

    const retry = await activateBook('user-a', 'switch');
    expect(retry.ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(75_000);
  });

  test('rejects a recovery copy belonging to a different owner', async () => {
    const userB = seedBook('user-b', 'Bala', 99_000);
    storage.set(bookKey('user-a'), '{not valid json');
    storage.set(goodKey('user-a'), JSON.stringify(userB));
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'user-a', owners: ['user-a', 'user-b'] }));

    await hydrate('user-a');
    expect(getSaveStatus().unreadable).toBe(true);
    expect(getSaveStatus().hasGood).toBe(false);
    expect(await restoreLastGood()).toBe(false);
  });
});

describe('deleteOwnerBook isolation', () => {
  test('guest -> A -> delete A -> B -> sign out -> restart preserves guest and B, and A is gone', async () => {
    const guest = seedBook('guest', 'Guest', 50_000);
    const userA = seedBook('user-a', 'Asha', 10_000);
    const userB = seedBook('user-b', 'Bala', 20_000);
    writeSeed('guest', guest);
    writeSeed('user-a', userA);
    writeSeed('user-b', userB);
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest', 'user-a', 'user-b'] }));

    await hydrate();
    expect((await activateBook('user-a', 'switch')).ok).toBe(true);

    const deleted = await deleteOwnerBook('user-a');
    expect(deleted.ok).toBe(true);
    expect(storage.has(bookKey('user-a'))).toBe(false);
    expect(storage.has(goodKey('user-a'))).toBe(false);
    // Switching directly to guest shows the real guest book, never an empty wiped book.
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);

    expect((await activateBook('user-b', 'switch')).ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(20_000);

    // Sign out back to guest, then cold restart.
    expect((await activateBook('guest', 'switch')).ok).toBe(true);
    resetStoreForTests();
    await hydrate();
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);

    // B survived intact; A is genuinely empty if opened again.
    expect((await activateBook('user-b', 'switch')).ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(20_000);
    expect((await activateBook('user-a', 'switch')).ok).toBe(true);
    expect(getDb().expenses).toHaveLength(0);
  });

  test('preserves unrelated legacy data when deleting an owner', async () => {
    const legacyGuest = seedBook('guest', 'LegacyGuest', 33_000);
    storage.set(LEGACY_KEY, JSON.stringify(legacyGuest));
    writeSeed('user-a', seedBook('user-a', 'Asha', 10_000));
    await hydrate('user-a');
    const deleted = await deleteOwnerBook('user-a');
    expect(deleted.ok).toBe(true);
    expect(storage.has(LEGACY_KEY)).toBe(true);
  });

  test('delete failure leaves retry possible without affecting other owners', async () => {
    writeSeed('guest', seedBook('guest', 'Guest', 50_000));
    writeSeed('user-a', seedBook('user-a', 'Asha', 10_000));
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'user-a', owners: ['guest', 'user-a'] }));
    await hydrate('user-a');

    removeThrowOnce.add(bookKey('user-a'));
    const first = await deleteOwnerBook('user-a');
    expect(first.ok).toBe(false);
    // Retrying local cleanup succeeds cleanly.
    const second = await deleteOwnerBook('user-a');
    expect(second.ok).toBe(true);
    expect(storage.has(bookKey('user-a'))).toBe(false);
    expect(getDb().expenses[0]?.amountPaise).toBe(50_000);
  });

  test('act does not overwrite an unreadable book', async () => {
    storage.set(bookKey('guest'), '{broken');
    await hydrate();
    writes.length = 0;
    act((d) => svc.completeOnboarding(d, 'Overwrite'));
    await new Promise((r) => setTimeout(r, 10));
    expect(writes).toHaveLength(0);
    expect(storage.get(bookKey('guest'))).toBe('{broken');
  });

  test('attachGuest, swapGuest and sign-out hideOnFailure preserve isolation', async () => {
    const guest = seedBook('guest', 'Guest', 40_000);
    const userA = seedBook('user-a', 'Asha', 15_000);
    writeSeed('guest', guest);
    writeSeed('user-a', userA);
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest', 'user-a'] }));

    await hydrate();
    // swapGuest swaps guest (40k) <-> user-a (15k)
    expect((await activateBook('user-a', 'swapGuest')).ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(40_000);
    expect((await activateBook('guest', 'switch')).ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(15_000);

    // attachGuest hands guest (15k) to user-b and leaves a clean guest book
    expect((await activateBook('user-b', 'attachGuest')).ok).toBe(true);
    expect(getDb().expenses[0]?.amountPaise).toBe(15_000);

    // sign-out when guest read fails hides user-b's records and writes nothing to guest
    writes.length = 0;
    readThrowOnce.add(bookKey('guest'));
    const out = await activateBook('guest', 'switch', { hideOnFailure: true });
    expect(out.ok).toBe(false);
    expect(writes).toHaveLength(0);
    expect(getDb().expenses).toHaveLength(0);
    expect(getSaveStatus().readFailed).toBe(true);
  });
});
