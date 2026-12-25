import { MAX_PAISE, formatPaise, isValidAmountMinor, isValidShareMinor } from './money';
import type { SplitInput, SplitType } from './types';

export type SplitErrorCode =
  | 'INVALID_TOTAL'
  | 'NO_PARTICIPANTS'
  | 'EXACT_SUM_MISMATCH'
  | 'PERCENT_SUM_MISMATCH'
  | 'INVALID_VALUE';

export class SplitError extends Error {
  constructor(public readonly code: SplitErrorCode, message: string) {
    super(message);
    this.name = 'SplitError';
  }
}

export const PERCENT_TOLERANCE = 0.05;

/**
 * Largest-remainder allocation: floor every raw share, then hand the leftover paise to the
 * largest fractional parts (tie -> larger weight -> earlier index). The result sums to `total`.
 */
export function allocateByWeights(totalPaise: number, weights: number[]): number[] {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0 || totalPaise > MAX_PAISE) {
    throw new SplitError('INVALID_TOTAL', 'Amount must be a non-negative number of paise within the limit');
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new SplitError('NO_PARTICIPANTS', 'Select at least one participant');

  const raw = weights.map((w) => (w * totalPaise) / sum);
  const floors = raw.map((r) => Math.floor(r));
  let leftover = totalPaise - floors.reduce((a, b) => a + b, 0);

  const byRemainder = raw
    .map((r, index) => ({ index, fraction: r - (floors[index] ?? 0), weight: weights[index] ?? 0 }))
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.fraction - a.fraction || b.weight - a.weight || a.index - b.index);

  for (let k = 0; leftover > 0 && k < byRemainder.length; k++, leftover--) {
    const index = byRemainder[k]?.index ?? 0;
    floors[index] = (floors[index] ?? 0) + 1;
  }
  return floors;
}

function sumValues(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

/**
 * Validate a split and return owed paise per participant. People whose share is zero are omitted.
 * Throws `SplitError` when the split is invalid.
 */
export function computeShares(totalPaise: number, split: SplitInput): Record<string, number> {
  if (!isValidAmountMinor(totalPaise)) {
    throw new SplitError('INVALID_TOTAL', 'Amount must be greater than zero and within the limit');
  }
  const ids = Object.keys(split.values);
  if (ids.length === 0) throw new SplitError('NO_PARTICIPANTS', 'Select at least one participant');

  const values = ids.map((id) => split.values[id]);
  if (values.some((v) => typeof v !== 'number' || Number.isNaN(v))) {
    throw new SplitError('INVALID_VALUE', 'Split values must be numbers');
  }

  const result: Record<string, number> = {};

  if (split.type === 'exact') {
    if (values.some((v) => !isValidShareMinor(v))) {
      throw new SplitError('INVALID_VALUE', 'Exact amounts must be whole paise and not negative');
    }
    const total = sumValues(values);
    if (!Number.isSafeInteger(total) || total !== totalPaise) {
      throw new SplitError(
        'EXACT_SUM_MISMATCH',
        `Amounts add up to ${formatPaise(total)} but the total is ${formatPaise(totalPaise)}`,
      );
    }
    ids.forEach((id, i) => {
      const v = values[i] ?? 0;
      if (v > 0) result[id] = v;
    });
    return result;
  }

  let weights: number[];
  if (split.type === 'equal') {
    weights = values.map((v) => (v ? 1 : 0));
  } else if (split.type === 'percent') {
    if (values.some((v) => v < 0)) throw new SplitError('INVALID_VALUE', 'Percentages cannot be negative');
    const total = sumValues(values);
    if (Math.abs(total - 100) > PERCENT_TOLERANCE) {
      throw new SplitError('PERCENT_SUM_MISMATCH', `Percentages add up to ${total.toFixed(2)}%, expected 100%`);
    }
    weights = values;
  } else {
    if (values.some((v) => v < 0)) throw new SplitError('INVALID_VALUE', 'Shares cannot be negative');
    weights = values;
  }

  const owed = allocateByWeights(totalPaise, weights);
  ids.forEach((id, i) => {
    const amount = owed[i] ?? 0;
    if (amount > 0) result[id] = amount;
  });
  return result;
}

/** Starting values when the user switches split type. */
export function defaultSplitValues(type: SplitType, memberIds: string[]): Record<string, number> {
  const start = type === 'percent' ? 100 / memberIds.length : 1;
  return Object.fromEntries(memberIds.map((id) => [id, type === 'exact' ? 0 : start]));
}
