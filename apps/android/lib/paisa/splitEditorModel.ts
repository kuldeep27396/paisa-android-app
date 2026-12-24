import { formatPaise, parseToPaise, paiseToInputValue, type CurrencyFormat } from '@/lib/paisa/domain/money';
import type { SplitInput, SplitType } from '@/lib/paisa/domain/types';

/** Text for each member's field when a split type starts, or when an expense is opened for editing. */
export function toInputTexts(type: SplitType, values: Record<string, number>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([personId, value]) => [
      personId,
      type === 'exact' ? paiseToInputValue(value) : String(value),
    ]),
  );
}

/**
 * Parse one field. Exact fields are rupee text -> paise. Percent and share fields are plain numbers,
 * where an empty field counts as 0. Returns null when the text is not a number.
 */
export function parseInputText(type: SplitType, text: string): number | null {
  if (type === 'exact') {
    try {
      return parseToPaise(text);
    } catch {
      return null;
    }
  }
  return parseUnits(text);
}

function parseUnits(text: string): number | null {
  if (text.trim() === '') return 0;
  const cleaned = text.replace(/[^0-9.]/g, '');
  if (cleaned === '' || !/^\d*\.?\d*$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** One line under the editor: what the current split means, in the user's currency. */
export function summariseSplit(amountPaise: number, split: SplitInput, currency: CurrencyFormat): string {
  const values = Object.values(split.values).map((value) => (Number.isFinite(value) ? value : 0));
  const entered = values.reduce((sum, value) => sum + value, 0);

  if (split.type === 'equal') {
    const count = values.filter((value) => value > 0).length;
    return count === 0
      ? 'Select who this was for'
      : `Split equally between ${count} · ${formatPaise(Math.floor(amountPaise / count), currency)} each`;
  }
  if (split.type === 'exact') {
    return `Entered ${formatPaise(entered, currency)} of ${formatPaise(amountPaise, currency)}`;
  }
  if (split.type === 'percent') return `Adds up to ${Number(entered.toFixed(2))}%`;
  return entered > 0
    ? `Each share is about ${formatPaise(Math.floor(amountPaise / entered), currency)}`
    : 'Enter at least one share';
}
