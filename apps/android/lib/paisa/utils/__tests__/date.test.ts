import { describe, expect, it } from "bun:test";
import { addDaysIso, addMonthsIso, isValidIsoDate, monthRangeOf, startOfWeekIso, toIsoDate } from '../date';

describe('date utils', () => {
  it('formats a local date', () => {
    expect(toIsoDate(new Date(2026, 11, 5))).toBe('2026-12-05');
  });
  it('adds days across a year boundary', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('adds months, clamping to the last day of the month', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsIso('2026-12-15', -1)).toBe('2026-11-15');
  });
  it('returns the calendar month range', () => {
    expect(monthRangeOf('2026-12-16')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
  it('starts the week on Monday', () => {
    expect(startOfWeekIso('2026-12-16')).toBe('2026-12-14');
    expect(startOfWeekIso('2026-12-14')).toBe('2026-12-14');
    expect(startOfWeekIso('2026-12-20')).toBe('2026-12-14');
  });
  it('validates ISO dates', () => {
    expect(isValidIsoDate('2026-12-16')).toBe(true);
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('16-12-2026')).toBe(false);
  });
});
