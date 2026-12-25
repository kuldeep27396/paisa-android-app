import type { Collection, SyncBook, SyncEntity } from './sync';

export type QueueIssueKind = 'retryable' | 'needs_attention' | 'conflict';

export interface QueueIssue {
  version: string;
  kind: QueueIssueKind;
  reason: string;
  attempts: number;
  nextRetryAt: number;
}

const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 5 * 60_000;

/** Capped exponential backoff with deterministic jitter input (0..1) so tests stay reproducible. */
export function retryDelayMs(attempts: number, jitter = 0.5): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempts - 1)));
  const spread = 0.8 + Math.max(0, Math.min(1, jitter)) * 0.4;
  return Math.round(Math.min(MAX_BACKOFF_MS, exp * spread));
}

/** Classifies a push error into account-wide pause vs. per-record retry/attention/conflict. */
export function classifyPushError(problem: string, message: string): { scope: 'account' | 'record'; kind: QueueIssueKind; reason: string } {
  if (problem === 'unauthorized' || problem === 'signed-out' || problem === 'forbidden') {
    return { scope: 'account', kind: 'needs_attention', reason: message };
  }
  if (problem === 'conflict') {
    return { scope: 'record', kind: 'conflict', reason: message };
  }
  if (problem === 'invalid' || problem === 'not-found') {
    return { scope: 'record', kind: 'needs_attention', reason: message };
  }
  return { scope: 'record', kind: 'retryable', reason: message };
}

/** Returns dependencies that must sync before `entity` can succeed. */
function dependencyKeys(entity: SyncEntity): string[] {
  const deps: string[] = [];
  if (entity.collection === 'groups') {
    const memberIds = Array.isArray(entity.body.member_ids) ? entity.body.member_ids : [];
    for (const id of memberIds) if (typeof id === 'string') deps.push(`people:${id}`);
  } else if (entity.collection === 'expenses') {
    if (typeof entity.body.group_id === 'string') deps.push(`groups:${entity.body.group_id}`);
    if (typeof entity.body.payer_id === 'string') deps.push(`people:${entity.body.payer_id}`);
    const shares = Array.isArray(entity.body.shares) ? entity.body.shares : [];
    for (const share of shares) {
      if (share && typeof share === 'object' && 'member_id' in share && typeof share.member_id === 'string') {
        deps.push(`people:${share.member_id}`);
      }
    }
  } else if (entity.collection === 'settlements') {
    if (typeof entity.body.group_id === 'string') deps.push(`groups:${entity.body.group_id}`);
    if (typeof entity.body.from_id === 'string') deps.push(`people:${entity.body.from_id}`);
    if (typeof entity.body.to_id === 'string') deps.push(`people:${entity.body.to_id}`);
  }
  return deps;
}

const ORDER: Record<Collection, number> = { people: 0, groups: 1, expenses: 2, settlements: 3 };

/**
 * Picks eligible pending records in dependency order (people -> groups -> expenses -> settlements),
 * skipping records already attempted in this pass, versions paused for backoff/attention, and
 * records whose own dependency is blocked so independent edits keep syncing.
 */
export function selectRunnableEntities(
  pending: SyncEntity[],
  issues: SyncBook['issues'] | undefined,
  attempted: ReadonlySet<string>,
  nowMs: number,
): SyncEntity[] {
  const blocked = new Set<string>();
  const sorted = [...pending].sort((a, b) => ORDER[a.collection] - ORDER[b.collection]);
  const runnable: SyncEntity[] = [];
  for (const entity of sorted) {
    const token = `${entity.key}@${entity.version}`;
    const issue = issues?.[entity.key];
    const activeIssue = issue && issue.version === entity.version ? issue : undefined;
    if (activeIssue && (activeIssue.kind !== 'retryable' || activeIssue.nextRetryAt > nowMs)) {
      blocked.add(entity.key);
      continue;
    }
    if (dependencyKeys(entity).some((dep) => blocked.has(dep))) {
      blocked.add(entity.key);
      continue;
    }
    if (attempted.has(token)) continue;
    runnable.push(entity);
  }
  return runnable;
}
