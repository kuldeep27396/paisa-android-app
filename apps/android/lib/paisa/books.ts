import { emptyDb, type Db } from './db';

// Which account a book belongs to. Pure rules for keeping one person's records from ever becoming
// another's on a shared phone: every saved book carries its owner, signing in opens that owner's
// book, and the guest book is left exactly as it was until the person says otherwise.

export const GUEST_OWNER = 'guest';

/** The owner of a book. A book saved before owners existed has none yet and counts as the guest book. */
export const ownerOf = (db: Db): string => db.ownerId ?? GUEST_OWNER;

const mePerson = (db: Db) => db.people.find((p) => p.id === db.settings.meId) ?? db.people.find((p) => p.isMe);

/** The account "me" in this book was linked to, when the book says so. */
export function linkedOwner(db: Db): string | null {
  return mePerson(db)?.linkedUserId ?? null;
}

/**
 * Who a book saved before owners existed belongs to. It was the book in use under the sign-in that
 * was saved with it, so that sign-in (or the link recorded in the book, or the guest book) is its
 * owner. Nothing is reassigned to a different person than the one who last used the book.
 */
export function legacyOwner(db: Db, sessionOwner: string | null): string {
  return linkedOwner(db) ?? sessionOwner ?? GUEST_OWNER;
}

/** True when the book holds anything beyond the starting people and personal group: worth asking about before it changes hands. */
export function hasBookRecords(db: Db): boolean {
  return (
    db.expenses.some((e) => !e.deletedAt) ||
    db.settlements.some((s) => !s.deletedAt) ||
    db.incomes.length > 0 ||
    db.recurring.length > 0 ||
    db.budgets.length > 0 ||
    db.groups.some((g) => !g.deletedAt && db.members.some((m) => m.groupId === g.id && m.personId !== db.settings.meId)) ||
    db.people.some((p) => !p.isMe && !p.deletedAt) ||
    (db.cardBillReviews ?? []).some((r) => !r.deletedAt)
  );
}

/** True when the book has no monetary records, budgets, income, recurring rules or pending financial edits. */
export function canChangeCurrency(db: Db): boolean {
  const synced = db.sync?.synced ?? {};
  const hasExpense = db.expenses.some((e) => !e.deletedAt || `expenses:${e.id}` in synced);
  const hasSettlement = db.settlements.some((s) => !s.deletedAt || `settlements:${s.id}` in synced);
  return (
    !hasExpense &&
    !hasSettlement &&
    db.incomes.length === 0 &&
    db.recurring.length === 0 &&
    db.budgets.length === 0
  );
}

const DEVICE_PREFS = ['theme', 'language', 'appLock', 'wifiOnly', 'aiModelDisabled', 'remindOwed', 'monthSummary', 'monthStartDay'] as const;

/** An empty book for an owner. Phone preferences (appearance, language) carry over; records never do. */
export function freshBook(owner: string, prefsFrom?: Db): Db {
  const book = emptyDb(owner);
  if (!prefsFrom) return book;
  const settings = { ...book.settings };
  for (const key of DEVICE_PREFS) settings[key] = prefsFrom.settings[key] as never;
  return { ...book, settings };
}

/**
 * The same records under a new owner. Changing owner always forgets what the server has ever seen
 * of this book (`sync`), because that cursor and those marks belong to the previous account.
 * Staying with the same owner keeps them, so a normal sign-out and sign-in loses no pending writes.
 */
export function withOwner(db: Db, owner: string, opts: { resetSync?: boolean } = {}): Db {
  const changed = ownerOf(db) !== owner;
  const people = db.people.map((p) =>
    p.isMe ? { ...p, linkedUserId: owner === GUEST_OWNER ? null : owner } : p,
  );
  return { ...db, ownerId: owner, people, sync: opts.resetSync || changed ? undefined : db.sync };
}

/** A guest book becoming an account's book (the person chose this at sign-in): its server marks do not carry over. */
export const adoptBook = (db: Db, owner: string): Db => withOwner(db, owner, { resetSync: true });

/**
 * The guest book and an account book trading places (the person chose the phone's records over the
 * account's saved book). Both survive; each keeps the other's absence, not its sync marks.
 */
export function swapBooks(guestDb: Db, accountDb: Db | null, owner: string): { guest: Db; account: Db } {
  return {
    account: adoptBook(guestDb, owner),
    guest: accountDb ? adoptBook(accountDb, GUEST_OWNER) : freshBook(GUEST_OWNER, guestDb),
  };
}

/** A restored backup becomes this phone's book for the current owner. Sync marks from another install are dropped; the lock choice stays this phone's. */
export function adoptRestoredBook(incoming: Db, current: Db, owner: string): Db {
  const restored = {
    ...incoming,
    cardBillReviews: current.cardBillReviews,
    settings: {
      ...incoming.settings,
      appLock: current.settings.appLock,
      language: current.settings.language,
      monthStartDay: current.settings.monthStartDay,
      wifiOnly: current.settings.wifiOnly,
      aiModelDisabled: current.settings.aiModelDisabled,
      cardBillSyncEnabled: current.settings.cardBillSyncEnabled,
    },
  };
  return adoptBook(restored, owner);
}

/** Collects every receipt filename referenced by expenses in a book. */
export function collectBookReceipts(book: Db | null | undefined): string[] {
  if (!book) return [];
  const names = new Set<string>();
  for (const expense of book.expenses) {
    for (const name of expense.receipt ?? []) {
      if (name) names.add(name);
    }
  }
  return [...names];
}

/** Computes receipt filenames safe to remove: only files unreferenced by surviving books when inventory is complete. */
export function removableReceipts(
  departingFiles: Iterable<string>,
  survivingFiles: Set<string>,
  inventoryComplete: boolean,
): string[] {
  if (!inventoryComplete) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of departingFiles) {
    if (!name || seen.has(name) || survivingFiles.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}
