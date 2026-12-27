import { describe, expect, test } from 'bun:test';

import { adoptBook, adoptRestoredBook, freshBook, GUEST_OWNER, hasBookRecords, legacyOwner, ownerOf, swapBooks, withOwner } from '../books';
import { emptyDb, type Db } from '../db';
import * as svc from '../services';

function guestBook(): Db {
  let db = svc.completeOnboarding(emptyDb(), 'Kuldeep');
  const meId = db.settings.meId ?? '';
  const rohan = svc.addPerson(db, { name: 'Rohan' });
  db = rohan.db;
  const flat = svc.createGroup(db, { name: 'Flat', emoji: null, memberIds: [meId, rohan.person.id] });
  return svc.createExpense(flat.db, {
    groupId: flat.group.id, description: 'Dinner', amountPaise: 120000, payerPersonId: meId, accountId: null, categoryId: null,
    date: '2026-12-20', split: { type: 'equal', values: { [meId]: 1, [rohan.person.id]: 1 } }, note: null, createdBy: 'manual',
  }).db;
}

const withSync = (db: Db): Db => ({ ...db, sync: { synced: { 'expenses:1': 'v1' }, keys: {}, cursor: '42' } });

describe('book ownership', () => {
  test('a book with no owner counts as the guest book', () => {
    expect(ownerOf(emptyDb())).toBe(GUEST_OWNER);
    expect(ownerOf(emptyDb('user-a'))).toBe('user-a');
  });

  test('signing in as the same account keeps the sync cursor and unsent marks', () => {
    const owned = withSync(withOwner(guestBook(), 'user-a'));
    const back = withOwner(owned, 'user-a');
    expect(back.sync?.cursor).toBe('42');
    expect(back.sync?.synced['expenses:1']).toBe('v1');
  });

  test('changing owner drops the previous account sync marks and links "me" to the new owner', () => {
    const adopted = adoptBook(withSync(guestBook()), 'user-a');
    expect(adopted.sync).toBeUndefined();
    expect(adopted.people.find((p) => p.isMe)?.linkedUserId).toBe('user-a');
    expect(ownerOf(adopted)).toBe('user-a');
    // Records survive the change of hands.
    expect(adopted.expenses).toHaveLength(1);
  });

  test('becoming the guest book again unlinks "me"', () => {
    const back = withOwner(adoptBook(guestBook(), 'user-a'), GUEST_OWNER);
    expect(back.people.find((p) => p.isMe)?.linkedUserId).toBeNull();
    expect(back.sync).toBeUndefined();
  });

  test('a fresh book carries phone preferences but no records', () => {
    const from = svc.updateSettings(guestBook(), { theme: 'dark', language: 'hi', monthStartDay: 25 });
    const fresh = freshBook('user-b', from);
    expect(fresh.expenses).toHaveLength(0);
    expect(fresh.people).toHaveLength(0);
    expect(fresh.settings.theme).toBe('dark');
    expect(fresh.settings.language).toBe('hi');
    expect(fresh.settings.monthStartDay).toBe(25);
    expect(fresh.settings.meId).toBeNull();
    expect(ownerOf(fresh)).toBe('user-b');
  });

  test('which book the phone records belong to is asked about only when there is something to lose', () => {
    expect(hasBookRecords(guestBook())).toBe(true);
    const justOnboarded = svc.completeOnboarding(emptyDb(), 'Kuldeep');
    expect(hasBookRecords(justOnboarded)).toBe(false);
  });

  test('a legacy book belongs to the account it was linked to, else the saved sign-in, else the guest book', () => {
    const linked = adoptBook(guestBook(), 'user-a');
    expect(legacyOwner(linked, 'user-b')).toBe('user-a');
    expect(legacyOwner(guestBook(), 'user-b')).toBe('user-b');
    expect(legacyOwner(guestBook(), null)).toBe(GUEST_OWNER);
  });

  test('trading books keeps both, each under the other owner', () => {
    const guest = guestBook();
    const account = adoptBook(svc.completeOnboarding(emptyDb('user-a'), 'Asha'), 'user-a');
    const swapped = swapBooks(guest, account, 'user-a');
    expect(ownerOf(swapped.account)).toBe('user-a');
    expect(swapped.account.expenses).toHaveLength(1);
    expect(ownerOf(swapped.guest)).toBe(GUEST_OWNER);
    expect(swapped.guest.expenses).toHaveLength(0);
    expect(swapped.guest.people.find((p) => p.isMe)?.name).toBe('Asha');
  });

  test('a restored backup takes the current owner, drops sync marks and keeps this phone lock choice', () => {
    const current = svc.updateSettings(guestBook(), { appLock: true, aiModelDisabled: true, wifiOnly: false, monthStartDay: 25 });
    const incoming = svc.updateSettings(withSync(guestBook()), { monthStartDay: 31 });
    const restored = adoptRestoredBook(incoming, current, 'user-a');
    expect(ownerOf(restored)).toBe('user-a');
    expect(restored.sync).toBeUndefined();
    expect(restored.settings.appLock).toBe(true);
    expect(restored.settings.aiModelDisabled).toBe(true);
    expect(restored.settings.wifiOnly).toBe(false);
    expect(restored.settings.monthStartDay).toBe(25);
    expect(adoptRestoredBook(incoming, emptyDb(), 'user-a').settings.monthStartDay).toBeUndefined();
    expect(restored.expenses).toHaveLength(1);
  });
});
