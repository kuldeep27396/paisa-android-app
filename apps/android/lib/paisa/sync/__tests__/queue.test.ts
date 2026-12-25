import { describe, expect, test } from 'bun:test';

import { classifyPushError, retryDelayMs, selectRunnableEntities } from '../queue';
import type { SyncEntity } from '../sync';

const ent = (collection: SyncEntity['collection'], id: string, version: string, body: Record<string, unknown> = {}): SyncEntity => ({
  key: `${collection}:${id}`,
  collection,
  id,
  version,
  deleted: false,
  body,
});

describe('non-blocking sync queue', () => {
  test('skips a permanently failing expense and lets an unrelated expense proceed', () => {
    const bad = ent('expenses', 'e1', 'v1', { group_id: 'g1', payer_id: 'p1', shares: [{ member_id: 'p1' }] });
    const good = ent('expenses', 'e2', 'v1', { group_id: 'g1', payer_id: 'p1', shares: [{ member_id: 'p1' }] });
    const issues = {
      'expenses:e1': { version: 'v1', kind: 'needs_attention' as const, reason: 'Bad share', attempts: 1, nextRetryAt: 0 },
    };
    const runnable = selectRunnableEntities([bad, good], issues, new Set(), 1_000);
    expect(runnable.map((e) => e.id)).toEqual(['e2']);

    // Editing e1 produces v2, which is immediately eligible again.
    const fixed = ent('expenses', 'e1', 'v2', { group_id: 'g1', payer_id: 'p1', shares: [{ member_id: 'p1' }] });
    expect(selectRunnableEntities([fixed, good], issues, new Set(), 1_000).map((e) => e.id)).toEqual(['e1', 'e2']);
  });

  test('holds records that depend on a blocked group while allowing unrelated groups through', () => {
    const gBad = ent('groups', 'g-bad', 'v1', { member_ids: ['p1'] });
    const depExp = ent('expenses', 'e-dep', 'v1', { group_id: 'g-bad', payer_id: 'p1', shares: [{ member_id: 'p1' }] });
    const okExp = ent('expenses', 'e-ok', 'v1', { group_id: 'g-ok', payer_id: 'p1', shares: [{ member_id: 'p1' }] });
    const issues = {
      'groups:g-bad': { version: 'v1', kind: 'retryable' as const, reason: 'Timeout', attempts: 1, nextRetryAt: 9_999 },
    };
    expect(selectRunnableEntities([depExp, okExp, gBad], issues, new Set(), 1_000).map((e) => e.id)).toEqual(['e-ok']);
  });

  test('classifies errors and caps exponential backoff', () => {
    expect(classifyPushError('signed-out', 'Login expired').scope).toBe('account');
    expect(classifyPushError('forbidden', 'Accept terms').scope).toBe('account');
    expect(classifyPushError('conflict', 'Stale').kind).toBe('conflict');
    expect(classifyPushError('invalid', 'Bad').kind).toBe('needs_attention');
    expect(classifyPushError('offline', 'No net').kind).toBe('retryable');
    expect(retryDelayMs(1, 0.5)).toBe(2000);
    expect(retryDelayMs(20, 1)).toBe(5 * 60_000);
  });
});
