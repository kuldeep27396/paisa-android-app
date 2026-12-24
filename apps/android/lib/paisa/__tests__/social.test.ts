import { describe, expect, test } from 'bun:test';

import { emptyDb, type Db } from '../db';
import * as svc from '../services';
import { answerReceived, draftToForm, isGuest, linkFriend, mergeIncomingPayments, payerSaysPaid, pendingPayments, receiverConfirms, setUtr, startPending, unlinkFriend, type AiDraft } from '../social';

function book() {
  let db = svc.completeOnboarding(emptyDb(), 'Kuldeep');
  const meId = db.settings.meId ?? '';
  const rohan = svc.addPerson(db, { name: 'Rohan Mehta' });
  const priya = svc.addPerson(rohan.db, { name: 'Priya' });
  const flat = svc.createGroup(priya.db, { name: 'Flat', emoji: null, memberIds: [meId, rohan.person.id, priya.person.id] });
  db = svc.createExpense(flat.db, { groupId: flat.group.id, description: 'Rent', amountPaise: 90000, payerPersonId: rohan.person.id, accountId: null, categoryId: null, date: '2026-12-20', split: { type: 'equal', values: { [meId]: 1, [rohan.person.id]: 1, [priya.person.id]: 1 } }, note: null, createdBy: 'manual' }).db;
  return { db, meId, rohanId: rohan.person.id, priyaId: priya.person.id, flatId: flat.group.id };
}
const myDebt = (db: Db, flatId: string, meId: string) => svc.groupBalances(db, flatId).pairwise.find((d) => d.fromPersonId === meId)?.amountPaise ?? 0;
const pay = (db: Db, flatId: string, from: string, to: string) => svc.createSettlement(db, { groupId: flatId, fromPersonId: from, toPersonId: to, amountPaise: 30000, date: '2026-12-21', note: 'UPI' });

describe('guests and friends', () => {
  test('someone added by name is a guest until a friend account claims the slot', () => {
    const { db, rohanId } = book();
    const rohan = () => db.people.find((p) => p.id === rohanId)!;
    expect(isGuest(rohan())).toBe(true);
    const linked = linkFriend(db, { userId: 'u1', displayName: 'Rohan M', username: 'rohan_m', upiVpa: 'rohan@okaxis' }, rohanId);
    expect(linked.personId).toBe(rohanId);
    const person = linked.db.people.find((p) => p.id === rohanId)!;
    expect(isGuest(person)).toBe(false);
    expect(person.name).toBe('Rohan Mehta');
    expect(person.upiId).toBe('rohan@okaxis');
    expect(isGuest(unlinkFriend(linked.db, 'u1').people.find((p) => p.id === rohanId)!)).toBe(true);
  });
  test('a friend who is in no group yet is added once, not twice', () => {
    const { db } = book();
    const once = linkFriend(db, { userId: 'u9', displayName: 'Meera', username: null, upiVpa: null });
    const twice = linkFriend(once.db, { userId: 'u9', displayName: 'Meera', username: null, upiVpa: null });
    expect(twice.personId).toBe(once.personId);
    expect(svc.people(twice.db).filter((p) => p.linkedUserId === 'u9')).toHaveLength(1);
  });
});

describe('a UPI payment is never settled on its own', () => {
  test('opening the UPI app writes a waiting payment that changes no balance', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = pay(db, flatId, meId, rohanId);
    const waiting = startPending(made.db, [made.settlement.id]);
    expect(myDebt(waiting, flatId, meId)).toBe(30000);
    expect(pendingPayments(waiting).unanswered).toHaveLength(1);
  });
  test('paying a guest: my "yes, I paid" settles it', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = pay(db, flatId, meId, rohanId);
    const said = payerSaysPaid(startPending(made.db, [made.settlement.id]), [made.settlement.id]);
    expect(receiverConfirms(said, rohanId)).toBe(false);
    expect(myDebt(said, flatId, meId)).toBe(0);
  });
  test('paying a friend with an account: it keeps waiting for them', () => {
    const start = book();
    const db = linkFriend(start.db, { userId: 'u1', displayName: 'Rohan', username: null, upiVpa: null }, start.rohanId).db;
    const made = pay(db, start.flatId, start.meId, start.rohanId);
    const said = payerSaysPaid(startPending(made.db, [made.settlement.id]), [made.settlement.id]);
    expect(myDebt(said, start.flatId, start.meId)).toBe(30000);
    expect(pendingPayments(said).waiting).toHaveLength(1);
    expect(() => answerReceived(said, made.settlement.id, true)).toThrow();
  });
  test('a payment made to me waits for my answer: received settles it, not received does not', () => {
    const start = book();
    let db = linkFriend(start.db, { userId: 'u2', displayName: 'Priya', username: null, upiVpa: null }, start.priyaId).db;
    db = svc.createExpense(db, { groupId: start.flatId, description: 'Cab', amountPaise: 60000, payerPersonId: start.meId, accountId: null, categoryId: null, date: '2026-12-21', split: { type: 'equal', values: { [start.meId]: 1, [start.priyaId]: 1 } }, note: null, createdBy: 'manual' }).db;
    const owed = () => svc.groupBalances(db, start.flatId).pairwise.find((d) => d.fromPersonId === start.priyaId && d.toPersonId === start.meId)?.amountPaise ?? 0;
    expect(owed()).toBe(30000);
    db = mergeIncomingPayments(db, [{ id: 'pay-1', groupId: start.flatId, fromUserId: 'u2', amountPaise: 30000, date: '2026-12-22', utr: '412345678901' }]);
    expect(pendingPayments(db).toConfirm).toHaveLength(1);
    expect(owed()).toBe(30000);
    expect(mergeIncomingPayments(db, [{ id: 'pay-1', groupId: start.flatId, fromUserId: 'u2', amountPaise: 30000, date: '2026-12-22', utr: null }]).settlements).toHaveLength(db.settlements.length);
    const no = answerReceived(db, 'pay-1', false);
    db = answerReceived(db, 'pay-1', true);
    expect(owed()).toBe(0);
    expect(svc.groupBalances(no, start.flatId).pairwise.some((d) => d.fromPersonId === start.priyaId)).toBe(true);
  });
  test('a payment from someone I do not know, or in a group I am not in, is ignored', () => {
    const { db, flatId } = book();
    expect(mergeIncomingPayments(db, [{ id: 'x', groupId: flatId, fromUserId: 'stranger', amountPaise: 100, date: '2026-12-22', utr: null }]).settlements).toHaveLength(db.settlements.length);
  });
  test('a UPI reference has 12 digits', () => {
    const { db, flatId, meId, rohanId } = book();
    const made = pay(db, flatId, meId, rohanId);
    expect(setUtr(made.db, [made.settlement.id], '4123 4567 8901').settlements.find((s) => s.id === made.settlement.id)?.utr).toBe('412345678901');
    expect(() => setUtr(made.db, [made.settlement.id], '12345')).toThrow();
  });
});

describe('an AI draft is fitted to the book, never saved', () => {
  const draft = (over: Partial<AiDraft>): AiDraft => ({ title: 'Dinner', amountPaise: 124000, currency: 'INR', payer: 'Rohan', splitMethod: 'equal', participants: ['Rohan', 'me'], groupId: null, date: '2026-12-20', source: 'voice', sample: false, ...over });
  test('names are matched to the people in the group', () => {
    const { db, flatId, meId, rohanId } = book();
    const before = db.expenses.length;
    const form = draftToForm(db, draft({ groupId: flatId }));
    expect(form).toMatchObject({ groupId: flatId, amount: '124000', description: 'Dinner', payer: rohanId, date: '2026-12-20', splitType: 'equal' });
    expect(form.included.sort()).toEqual([meId, rohanId].sort());
    expect(db.expenses.length).toBe(before);
  });
  test('a bill photo draft brings its category and its lines; a category this book lacks and a line without an amount are dropped', () => {
    const { db, flatId } = book();
    const food = svc.categories(db).find((c) => c.name === 'Food & Drink');
    const form = draftToForm(db, draft({ groupId: flatId, source: 'receipt', category: 'food & drink', lineItems: [{ name: ' Thali ', amountPaise: 42000 }, { name: 'Service', amountPaise: 0 }, { name: '', amountPaise: 100 }] }));
    expect(form.categoryId).toBe(food?.id ?? 'missing');
    expect(form.items).toEqual([{ name: 'Thali', amountPaise: 42000 }]);
    expect(draftToForm(db, draft({ groupId: flatId, category: 'Pottery' }))).toMatchObject({ categoryId: '', items: [] });
  });
  test('no group means a personal expense; what was not understood is left empty', () => {
    const { db, meId } = book();
    const form = draftToForm(db, draft({ groupId: null, amountPaise: null, payer: 'Nobody', participants: [], date: 'yesterday', title: null }));
    expect(svc.groupMembers(db, form.groupId).map((m) => m.id)).toEqual([meId]);
    expect(form).toMatchObject({ amount: '', payer: '', date: '', description: '', included: [] });
  });
});
