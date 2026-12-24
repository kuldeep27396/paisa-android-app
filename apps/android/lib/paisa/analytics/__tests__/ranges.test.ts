import { describe, expect, it } from "bun:test";
import { rangeLastDays, rangeLastMonth, rangeLastWeek, rangeOfMonth, rangeThisMonth, rangeThisWeek } from '../ranges';

describe('date ranges', () => {
  it('covers the calendar month', () => {
    expect(rangeThisMonth('2026-12-15')).toEqual({ from: '2026-12-01', to: '2026-12-31', label: 'this month' });
    expect(rangeOfMonth('2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28', label: '2026-02' });
  });
  it('covers the previous month across a year boundary', () => {
    expect(rangeLastMonth('2026-01-05')).toEqual({ from: '2025-12-01', to: '2025-12-31', label: 'last month' });
  });
  it('uses Monday as the first day of the week', () => {
    expect(rangeThisWeek('2026-12-15')).toEqual({ from: '2026-12-14', to: '2026-12-15', label: 'this week' });
    expect(rangeLastWeek('2026-12-15')).toEqual({ from: '2026-12-07', to: '2026-12-13', label: 'last week' });
  });
  it('counts back a number of days including today', () => {
    expect(rangeLastDays('2026-12-15', 7)).toEqual({ from: '2026-12-09', to: '2026-12-15', label: 'last 7 days' });
  });
});
