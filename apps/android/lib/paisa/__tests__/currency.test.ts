import { describe, expect, test } from 'bun:test';

import { canChangeCurrency, freshBook } from '../books';
import { emptyDb } from '../db';
import * as svc from '../services';
import { mergePulled } from '../sync/pull';
import { markSynced, pendingEntities, syncEntities } from '../sync/sync';

describe('historical currency preservation', () => {
  test('allows changing currency only on an empty book and does not inherit across owners', () => {
    let db = svc.completeOnboarding(emptyDb('guest'), 'Asha');
    expect(canChangeCurrency(db)).toBe(true);
    db = svc.updateSettings(db, { currencyCode: 'USD' });
    expect(db.settings.currencyCode).toBe('USD');

    // Fresh book for another owner defaults to INR, never inheriting USD from another owner.
    const other = freshBook('user-b', db);
    expect(other.settings.currencyCode).toBe('INR');

    const meId = db.settings.meId ?? '';
    const groupId = db.settings.defaultGroupId ?? '';
    const created = svc.createExpense(db, {
      groupId,
      description: 'Coffee',
      amountPaise: 500,
      payerPersonId: meId,
      accountId: null,
      categoryId: null,
      date: '2026-12-20',
      split: { type: 'equal', values: { [meId]: 1 } },
      note: null,
      createdBy: 'manual',
    });
    expect(created.expense.currency).toBe('USD');
    expect(canChangeCurrency(created.db)).toBe(false);
    expect(() => svc.updateSettings(created.db, { currencyCode: 'INR' })).toThrow();
  });

  test('legacy expense keeps its recorded currency without spurious pending edits', () => {
    let db = svc.completeOnboarding(emptyDb('user-a'), 'Asha');
    const meId = db.settings.meId ?? '';
    const groupId = db.settings.defaultGroupId ?? '';
    const made = svc.createExpense(db, {
      groupId,
      description: 'Dinner',
      amountPaise: 100000,
      currency: 'INR',
      payerPersonId: meId,
      accountId: null,
      categoryId: null,
      date: '2026-12-20',
      split: { type: 'equal', values: { [meId]: 1 } },
      note: null,
      createdBy: 'manual',
    });
    const synced = syncEntities(made.db).reduce((cur, ent) => markSynced(cur, ent), made.db);
    // Even if settings somehow drifted on an older restored file, the expense still pushes INR.
    const drifted = { ...synced, settings: { ...synced.settings, currencyCode: 'USD' } };
    const entity = syncEntities(drifted).find((e) => e.id === made.expense.id);
    expect(entity?.body.currency).toBe('INR');
    expect(pendingEntities(drifted)).toEqual([]);
  });

  test('refuses incoming expense in a conflicting currency instead of relabeling it', () => {
    let db = svc.completeOnboarding(emptyDb('user-a'), 'Asha');
    const meId = db.settings.meId ?? '';
    const res = mergePulled(db, {
      cursor: '1',
      people: [],
      groups: [],
      settlements: [],
      has_more: false,
      expenses: [{
        id: 'usd-1',
        group_id: null,
        title: 'Airport taxi',
        amount_minor: 5000,
        currency: 'USD',
        payer_id: meId,
        split_method: 'equal',
        shares: [{ member_id: meId, owed_minor: 5000, split_value: 1 }],
        date: '2026-12-20',
        note: null,
        updated_at: '2026-12-20T10:00:00.000Z',
      }],
    });
    expect(res.applied).toBe(0);
    expect(res.refused).toBe(1);
    expect(svc.expenses(res.db)).toEqual([]);
  });
});
