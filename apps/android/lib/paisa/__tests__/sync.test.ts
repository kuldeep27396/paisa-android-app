import { describe, expect, test } from 'bun:test';

import { emptyDb, type Db } from '../db';
import * as svc from '../services';
import { idempotencyKeyFor, isSoloGroup, markSynced, pendingEntities, resetSync, syncEntities, syncStateOf, syncStates } from '../sync/sync';
import { isUuidV7, uuidv7 } from '../sync/uuid7';
import { isValidUsername, lookupKind } from '../../../services/config';

function book(): { db: Db; meId: string; rohanId: string; flatId: string; personalId: string } {
  let db = svc.completeOnboarding(emptyDb(), 'Kuldeep');
  const meId = db.settings.meId ?? '';
  const rohan = svc.addPerson(db, { name: 'Rohan' });
  db = rohan.db;
  const flat = svc.createGroup(db, { name: 'Flat', emoji: null, memberIds: [meId, rohan.person.id] });
  return { db: flat.db, meId, rohanId: rohan.person.id, flatId: flat.group.id, personalId: db.settings.defaultGroupId ?? '' };
}
const expense = (db: Db, groupId: string, meId: string, others: string[] = []) =>
  svc.createExpense(db, { groupId, description: 'Dinner', amountPaise: 124000, payerPersonId: meId, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: Object.fromEntries([meId, ...others].map((id) => [id, 1])) }, note: null, createdBy: 'manual' });

describe('idempotency keys', () => {
  test('are UUID version 7 and start with the time', () => {
    const key = uuidv7(0x0193a1b2c3d4, new Uint8Array(10).fill(0xff));
    expect(isUuidV7(key)).toBe(true);
    expect(key.startsWith('0193a1b2-c3d4-7')).toBe(true);
  });
  test('a retry of the same version reuses its key; a changed record gets a new one', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = expense(db, flatId, meId, [rohanId]);
    const entity = syncEntities(made.db).find((e) => e.id === made.expense.id)!;
    let n = 0;
    const make = () => `key-${++n}`;
    const first = idempotencyKeyFor(made.db, entity, make);
    const retry = idempotencyKeyFor(first.db, entity, make);
    expect(retry.key).toBe(first.key);
    const edited = svc.updateExpense(first.db, made.expense.id, { description: 'Dinner', amountPaise: 130000, payerPersonId: meId, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: { [meId]: 1, [rohanId]: 1 } }, note: null });
    const changed = syncEntities(edited).find((e) => e.id === made.expense.id)!;
    expect(idempotencyKeyFor(edited, changed, make).key).not.toBe(first.key);
  });
});

describe('sync state', () => {
  test('a new expense is a local draft, then syncing, then synced; editing it makes it a draft again', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = expense(db, flatId, meId, [rohanId]);
    const entity = syncEntities(made.db).find((e) => e.id === made.expense.id)!;
    expect(syncStateOf(made.db, entity, new Set())).toBe('draft');
    expect(syncStateOf(made.db, entity, new Set([entity.key]))).toBe('syncing');
    const sent = markSynced(made.db, entity);
    expect(syncStates(sent, new Set())[made.expense.id]).toBe('synced');
    const edited = svc.updateExpense(sent, made.expense.id, { description: 'Lunch', amountPaise: 124000, payerPersonId: meId, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: { [meId]: 1, [rohanId]: 1 } }, note: null });
    expect(syncStates(edited, new Set())[made.expense.id]).toBe('draft');
  });
  test('everything is pending until sent, and signing out forgets what was sent', () => {
    const { db } = book();
    const all = pendingEntities(db);
    expect(all.length).toBeGreaterThan(0);
    const sent = all.reduce((current, entity) => markSynced(current, entity), db);
    expect(pendingEntities(sent)).toHaveLength(0);
    expect(pendingEntities(resetSync(sent)).length).toBe(all.length);
  });
  test('something deleted before it was ever sent is not sent', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = expense(db, flatId, meId, [rohanId]);
    const gone = svc.deleteExpense(made.db, made.expense.id);
    expect(pendingEntities(gone).some((e) => e.id === made.expense.id)).toBe(false);
    const sentThenGone = svc.deleteExpense(markSynced(made.db, syncEntities(made.db).find((e) => e.id === made.expense.id)!), made.expense.id);
    expect(pendingEntities(sentThenGone).find((e) => e.id === made.expense.id)?.deleted).toBe(true);
  });
});

describe('what is sent', () => {
  test('a personal expense goes with no group, a shared one with its group, both in minor units', () => {
    const { db, flatId, personalId, meId, rohanId } = book();
    expect(isSoloGroup(db, personalId)).toBe(true);
    expect(isSoloGroup(db, flatId)).toBe(false);
    const solo = expense(db, personalId, meId);
    const shared = expense(solo.db, flatId, meId, [rohanId]);
    const entities = syncEntities(shared.db);
    expect(entities.find((e) => e.id === solo.expense.id)?.body.group_id).toBeNull();
    const body = entities.find((e) => e.id === shared.expense.id)?.body;
    expect(body?.group_id).toBe(flatId);
    expect(body?.amount_minor).toBe(124000);
    expect(body?.currency).toBe('INR');
    expect(entities.some((e) => e.collection === 'groups' && e.id === personalId)).toBe(false);
  });
  test('a guest is marked as one', () => {
    const { db, rohanId } = book();
    expect(syncEntities(db).find((e) => e.id === rohanId)?.body.is_guest).toBe(true);
  });
});

describe('finding people', () => {
  test('only a whole @username, email or phone number is looked up', () => {
    expect(lookupKind('@rohan_m')).toBe('username');
    expect(lookupKind('rohan@example.com')).toBe('email');
    expect(lookupKind('+91 98765 43210')).toBe('phone');
    expect(lookupKind('roh')).toBeNull();
    expect(lookupKind('rohan')).toBeNull();
    expect(lookupKind('rohan@')).toBeNull();
    expect(isValidUsername('rohan_m')).toBe(true);
    expect(isValidUsername('Ro')).toBe(false);
  });
});
