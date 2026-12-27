import { describe, expect, test } from 'bun:test';

import { emptyDb, type Db } from '../db';
import * as svc from '../services';
import { makeAuthRetry, type Tokens } from '../sync/authRetry';
import { mergePulled, type PullPage, type SyncExpense } from '../sync/pull';
import { markSynced, pendingEntities, syncEntities } from '../sync/sync';

const T1 = '2026-12-24T10:00:00.000Z';
const page = (part: Partial<PullPage>): PullPage => ({ cursor: 'c1', people: [], groups: [], expenses: [], settlements: [], has_more: false, ...part });

/** A book whose every record the server already has. */
function book() {
  let db = svc.completeOnboarding(emptyDb(), 'Kuldeep');
  const meId = db.settings.meId ?? '';
  const rohan = svc.addPerson(db, { name: 'Rohan' });
  const flat = svc.createGroup(rohan.db, { name: 'Flat', emoji: null, memberIds: [meId, rohan.person.id] });
  const made = svc.createExpense(flat.db, { groupId: flat.group.id, description: 'Dinner', amountPaise: 124000, payerPersonId: meId, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: { [meId]: 1, [rohan.person.id]: 1 } }, note: null, createdBy: 'manual' });
  db = allSent(made.db);
  return { db, meId, rohanId: rohan.person.id, flatId: flat.group.id, expenseId: made.expense.id };
}
const allSent = (db: Db): Db => syncEntities(db).reduce((current, entity) => markSynced(current, entity), db);
const lunch = (b: ReturnType<typeof book>, over: Partial<SyncExpense> = {}): SyncExpense => ({
  id: 'e-lunch', group_id: b.flatId, title: 'Lunch', amount_minor: 60000, currency: 'INR', payer_id: b.rohanId, split_method: 'equal',
  shares: [{ member_id: b.meId, owed_minor: 30000, split_value: 1 }, { member_id: b.rohanId, owed_minor: 30000, split_value: 1 }],
  date: '2026-12-23', note: null, source: 'voice', category: 'Food & Drink', updated_at: T1, ...over,
});

describe('what is sent to the server', () => {
  test('an expense carries its category by name, its bill lines and when it last changed', () => {
    const b = book();
    const food = svc.categories(b.db).find((c) => c.name === 'Food & Drink');
    const items = [{ id: 'i1', name: 'Thali', amountPaise: 124000, personIds: [b.meId, b.rohanId] }];
    const db = { ...b.db, expenses: b.db.expenses.map((e) => ({ ...e, categoryId: food?.id ?? null, items, updatedAt: T1 })) };
    const body = syncEntities(db).find((e) => e.id === b.expenseId)?.body;
    expect(body?.category).toBe('Food & Drink');
    expect(body?.items).toEqual([{ name: 'Thali', amount_minor: 124000, member_ids: [b.meId, b.rohanId] }]);
    expect(body?.updated_at).toBe(T1);
  });
  test('a group carries its trip dates, empty for an ordinary group', () => {
    const b = book();
    expect(syncEntities(b.db).find((e) => e.id === b.flatId)?.body).toMatchObject({ trip_start_date: null, trip_end_date: null });
    const trip = svc.updateGroup(b.db, b.flatId, { tripStart: '2026-12-26', tripEnd: '2026-12-30' });
    expect(syncEntities(trip).find((e) => e.id === b.flatId)?.body).toMatchObject({ trip_start_date: '2026-12-26', trip_end_date: '2026-12-30' });
  });
});

describe('pulling from the server', () => {
  test('the reporting day stays local across a push and a pull', () => {
    const b = book();
    const changed = svc.updateSettings(b.db, { monthStartDay: 25 });
    expect(pendingEntities(changed)).toEqual([]);
    expect(syncEntities(changed)).toEqual(syncEntities(b.db));
    const result = mergePulled(changed, page({ expenses: [lunch(b)] }));
    expect(result.applied).toBe(1);
    expect(result.db.settings.monthStartDay).toBe(25);
  });

  test('a new expense from a friend lands in the book and changes the balance', () => {
    const b = book();
    const result = mergePulled(b.db, page({ expenses: [lunch(b)] }));
    expect(result).toMatchObject({ applied: 1, kept: 0, refused: 0 });
    const got = svc.expenses(result.db).find((e) => e.id === 'e-lunch');
    expect(got).toMatchObject({ description: 'Lunch', amountPaise: 60000, payerPersonId: b.rohanId, createdBy: 'voice', splitType: 'equal' });
    expect(svc.categories(result.db).find((c) => c.id === got?.categoryId)?.name).toBe('Food & Drink');
    // I was owed 620 for dinner and now owe 300 of lunch.
    expect(svc.totalsForMe(result.db).owedToMe).toBe(62000 - 30000);
  });
  test('what was pulled is not pushed straight back, and the cursor is kept', () => {
    const b = book();
    const result = mergePulled(b.db, page({ cursor: 'next-cursor', expenses: [lunch(b)] }));
    expect(pendingEntities(result.db)).toEqual([]);
    expect(result.db.sync?.cursor).toBe('next-cursor');
  });
  test('a record with an unsent change on this phone is never overwritten', () => {
    const b = book();
    const edited = svc.updateExpense(b.db, b.expenseId, { description: 'Dinner at Bukhara', amountPaise: 124000, payerPersonId: b.meId, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: { [b.meId]: 1, [b.rohanId]: 1 } }, note: null });
    const result = mergePulled(edited, page({ expenses: [lunch(b, { id: b.expenseId, title: 'Server title', payer_id: b.meId })] }));
    expect(result).toMatchObject({ applied: 0, kept: 1 });
    expect(svc.expenses(result.db).find((e) => e.id === b.expenseId)?.description).toBe('Dinner at Bukhara');
    expect(pendingEntities(result.db).map((e) => e.id)).toEqual([b.expenseId]);
  });
  test('deleted: true hides the record here; one never seen here is ignored', () => {
    const b = book();
    const result = mergePulled(b.db, page({ expenses: [lunch(b, { id: b.expenseId, deleted: true }), lunch(b, { id: 'never-seen', deleted: true })] }));
    expect(result.applied).toBe(1);
    expect(svc.expenses(result.db)).toEqual([]);
    expect(result.db.expenses.some((e) => e.id === 'never-seen')).toBe(false);
    expect(pendingEntities(result.db)).toEqual([]);
  });
  test('an expense that does not add up, or names someone unknown, is refused whole', () => {
    const b = book();
    const short = lunch(b, { shares: [{ member_id: b.meId, owed_minor: 30000 }, { member_id: b.rohanId, owed_minor: 20000 }] });
    const stranger = lunch(b, { id: 'e2', payer_id: 'nobody' });
    const result = mergePulled(b.db, page({ expenses: [short, stranger] }));
    expect(result).toMatchObject({ applied: 0, refused: 2 });
    expect(svc.expenses(result.db).length).toBe(1);
  });
  test("the server's ids for me and for a friend already in the book land on the people this phone has", () => {
    const b = book();
    const linked = { ...b.db, people: b.db.people.map((p) => (p.id === b.rohanId ? { ...p, linkedUserId: 'user-rohan' } : p)) };
    const db = allSent(linked);
    const result = mergePulled(db, page({
      people: [
        { id: 'srv-me', display_name: 'Kuldeep', is_me: true, linked_user_id: null, upi_vpa: 'kuldeep@upi', updated_at: T1 },
        { id: 'srv-rohan', display_name: 'Rohan M', is_me: false, linked_user_id: 'user-rohan', upi_vpa: 'rohan@upi', updated_at: T1 },
      ],
      expenses: [lunch(b, { payer_id: 'srv-rohan', shares: [{ member_id: 'srv-me', owed_minor: 30000 }, { member_id: 'srv-rohan', owed_minor: 30000 }] })],
    }));
    expect(svc.people(result.db).length).toBe(2);
    expect(svc.people(result.db).find((p) => p.id === b.rohanId)).toMatchObject({ name: 'Rohan M', upiId: 'rohan@upi' });
    expect(svc.expenses(result.db).find((e) => e.id === 'e-lunch')?.payerPersonId).toBe(b.rohanId);
    expect(result.db.sync?.aliases).toEqual({ 'srv-me': b.meId, 'srv-rohan': b.rohanId });
  });
  test('a new group arrives with its members, trip dates and people', () => {
    const b = book();
    const result = mergePulled(b.db, page({
      people: [{ id: 'p-priya', display_name: 'Priya', is_me: false, linked_user_id: 'user-priya', upi_vpa: null, updated_at: T1 }],
      groups: [{ id: 'g-goa', name: 'Goa', emoji: null, simplify_debts: true, archived: false, member_ids: [b.meId, 'p-priya', 'ghost'], trip_start_date: '2026-12-26', trip_end_date: '2026-12-30', updated_at: T1 }],
    }));
    expect(svc.groupById(result.db, 'g-goa')).toMatchObject({ name: 'Goa', simplifyDebts: true, tripStart: '2026-12-26', tripEnd: '2026-12-30' });
    expect(svc.groupMembers(result.db, 'g-goa').map((p) => p.name).sort()).toEqual(['Kuldeep', 'Priya']);
  });
  test('a personal expense (no group) goes into my own group, and bill lines come with it', () => {
    const b = book();
    const mine = lunch(b, { id: 'e-solo', group_id: null, payer_id: b.meId, shares: [{ member_id: b.meId, owed_minor: 60000 }], items: [{ name: 'Dosa', amount_minor: 60000, member_ids: [b.meId] }] });
    const result = mergePulled(b.db, page({ expenses: [mine] }));
    const got = svc.expenses(result.db).find((e) => e.id === 'e-solo');
    expect(got?.groupId).toBe(b.db.settings.defaultGroupId ?? '');
    expect(got?.items).toEqual([{ id: 'e-solo-item-0', name: 'Dosa', amountPaise: 60000, personIds: [b.meId] }]);
  });
  test('a payment a friend made to me arrives waiting for my answer', () => {
    const b = book();
    const result = mergePulled(b.db, page({ settlements: [{ id: 's1', group_id: b.flatId, from_id: b.rohanId, to_id: b.meId, amount_minor: 62000, currency: 'INR', status: 'PENDING_CONFIRMATION', utr: null, date: '2026-12-24', note: 'UPI', updated_at: T1 }] }));
    expect(svc.settlements(result.db).find((s) => s.id === 's1')).toMatchObject({ status: 'pending', payerSaidPaid: true, amountPaise: 62000 });
    // Still owed until I confirm it.
    expect(svc.totalsForMe(result.db).owedToMe).toBe(62000);
  });
});

describe('renewing the sign-in', () => {
  const refusedOnce = () => {
    let calls = 0;
    return { send: async () => (++calls === 1 ? 401 : 200), calls: () => calls };
  };
  const deps = (over: Partial<Parameters<typeof makeAuthRetry>[0]> = {}) => {
    const log: string[] = [];
    const run = makeAuthRetry({
      refreshToken: () => 'r1',
      refresh: async () => {
        log.push('refresh');
        return { token: 'a2', refreshToken: 'r2' } satisfies Tokens;
      },
      onTokens: (tokens) => log.push(`tokens:${tokens.token}`),
      onSignedOut: () => log.push('signed-out'),
      ...over,
    });
    return { run, log };
  };
  const is401 = (status: number) => status === 401;

  test('a refused request renews the tokens and is sent once more', async () => {
    const { run, log } = deps();
    const request = refusedOnce();
    expect(await run(request.send, is401)).toBe(200);
    expect(request.calls()).toBe(2);
    expect(log).toEqual(['refresh', 'tokens:a2']);
  });
  test('refused again after renewing: one retry only, then signed out', async () => {
    const { run, log } = deps();
    let calls = 0;
    expect(await run(async () => (calls++, 401), is401)).toBe(401);
    expect(calls).toBe(2);
    expect(log).toEqual(['refresh', 'tokens:a2', 'signed-out']);
  });
  test('the server refusing the refresh token, or there being none, signs out without a retry', async () => {
    const refusedRefresh = deps({ refresh: async () => null });
    let calls = 0;
    await refusedRefresh.run(async () => (calls++, 401), is401);
    expect(calls).toBe(1);
    expect(refusedRefresh.log).toEqual(['signed-out']);
    const none = deps({ refreshToken: () => null });
    await none.run(async () => 401, is401);
    expect(none.log).toEqual(['signed-out']);
  });
  test('an account change during the renewal keeps the new tokens and signs nobody out', async () => {
    let held: string | null = 'r1';
    const { run, log } = deps({
      refreshToken: () => held,
      refresh: async () => {
        held = 'r-other'; // someone else signed in while the renewal was on its way
        return { token: 'a2', refreshToken: 'r2' } satisfies Tokens;
      },
    });
    let calls = 0;
    expect(await run(async () => (calls++, 401), is401)).toBe(401);
    expect(calls).toBe(1); // not retried under the other account
    expect(log).toEqual([]); // the stale tokens were never applied, and nobody was signed out
  });
  test('requests refused together share one renewal', async () => {
    const { run, log } = deps();
    await Promise.all([run(refusedOnce().send, is401), run(refusedOnce().send, is401), run(refusedOnce().send, is401)]);
    expect(log.filter((line) => line === 'refresh').length).toBe(1);
  });
  test('no connection while renewing is not a sign-out', async () => {
    const { run, log } = deps({ refresh: async () => { throw new Error('offline'); } });
    await expect(run(async () => 401, is401)).rejects.toThrow('offline');
    expect(log).toEqual([]);
  });
});
