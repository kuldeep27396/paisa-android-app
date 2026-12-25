import { beforeEach, describe, expect, mock, test } from 'bun:test';

const storage = new Map<string, string>();

const fakeAsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    return storage.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    storage.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    storage.delete(key);
  },
};

mock.module('@react-native-async-storage/async-storage', () => ({ default: fakeAsyncStorage }));

const { collectBookReceipts, removableReceipts } = await import('../books');
const { emptyDb } = await import('../db');
const svc = await import('../services');
const { activateBook, deleteOwnerBook, hydrate, resetStoreForTests } = await import('../store');

const bookKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.v1`;
const goodKey = (owner: string) => `paisa.db.book.${encodeURIComponent(owner)}.good.v1`;
const INDEX_KEY = 'paisa.db.owners.v1';

function bookWithReceipts(owner: string, name: string, receipts: string[]) {
  let db = svc.completeOnboarding(emptyDb(owner), name);
  const meId = db.settings.meId ?? '';
  const personal = svc.groups(db)[0].id;
  for (const [idx, receipt] of receipts.entries()) {
    db = svc.createExpense(db, {
      groupId: personal,
      description: `${name} ${idx}`,
      amountPaise: 10_000,
      payerPersonId: meId,
      accountId: null,
      categoryId: null,
      date: '2026-12-25',
      split: { type: 'equal', values: { [meId]: 1 } },
      note: null,
      createdBy: 'manual',
      receipt: [receipt],
    }).db;
  }
  return db;
}

beforeEach(() => {
  storage.clear();
  resetStoreForTests();
});

describe('cross-account receipt isolation', () => {
  test('removableReceipts keeps all files when inventory is incomplete', () => {
    expect(removableReceipts(['a-only.jpg'], new Set(), false)).toEqual([]);
    expect(removableReceipts(['a-only.jpg', 'shared.jpg'], new Set(['shared.jpg']), true)).toEqual(['a-only.jpg']);
  });

  test('deleting A removes only A exclusive photo while keeping guest, B, B recovery copy and shared photo', async () => {
    const guest = bookWithReceipts('guest', 'Guest', ['guest.jpg']);
    const userA = bookWithReceipts('user-a', 'Asha', ['a-only.jpg', 'shared.jpg']);
    const userBPrimary = bookWithReceipts('user-b', 'Bala', ['b-primary.jpg', 'shared.jpg']);
    const userBGood = bookWithReceipts('user-b', 'Bala', ['b-recovery-only.jpg']);

    storage.set(bookKey('guest'), JSON.stringify(guest));
    storage.set(goodKey('guest'), JSON.stringify(guest));
    storage.set(bookKey('user-a'), JSON.stringify(userA));
    storage.set(goodKey('user-a'), JSON.stringify(userA));
    storage.set(bookKey('user-b'), JSON.stringify(userBPrimary));
    storage.set(goodKey('user-b'), JSON.stringify(userBGood));
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'guest', owners: ['guest', 'user-a', 'user-b'] }));

    expect(collectBookReceipts(userBGood)).toEqual(['b-recovery-only.jpg']);
    // Also seed A referencing b-recovery-only.jpg to prove B's recovery copy protects it.
    const userAWithBRecovery = bookWithReceipts('user-a', 'Asha', ['a-only.jpg', 'shared.jpg', 'b-recovery-only.jpg']);
    storage.set(bookKey('user-a'), JSON.stringify(userAWithBRecovery));
    storage.set(goodKey('user-a'), JSON.stringify(userAWithBRecovery));

    await hydrate();
    expect((await activateBook('user-a', 'switch')).ok).toBe(true);
    const result = await deleteOwnerBook('user-a');
    expect(result.ok).toBe(true);
    expect(result.inventoryComplete).toBe(true);
    expect(result.removableReceipts).toEqual(['a-only.jpg']);
  });

  test('preserves every photo when a surviving book is damaged', async () => {
    const userA = bookWithReceipts('user-a', 'Asha', ['a-only.jpg']);
    storage.set(bookKey('user-a'), JSON.stringify(userA));
    storage.set(goodKey('user-a'), JSON.stringify(userA));
    storage.set(bookKey('user-b'), '{corrupted');
    storage.set(INDEX_KEY, JSON.stringify({ activeOwner: 'user-a', owners: ['guest', 'user-a', 'user-b'] }));

    await hydrate('user-a');
    const result = await deleteOwnerBook('user-a');
    expect(result.ok).toBe(true);
    expect(result.inventoryComplete).toBe(false);
    expect(result.removableReceipts).toEqual([]);
  });
});
