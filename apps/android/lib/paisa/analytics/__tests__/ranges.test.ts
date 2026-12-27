import { describe, expect, it } from "bun:test";
import { monthLabel, rangeLastDays, rangeLastMonth, rangeLastWeek, rangeOfMonth, rangeThisMonth, rangeThisWeek } from '../ranges';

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
  it('runs a salary month from salary day to the day before the next', () => {
    expect(rangeOfMonth('2026-12-10', 25)).toEqual({ from: '2026-11-25', to: '2026-12-24', label: '2026-11' });
    expect(rangeOfMonth('2026-12-25', 25)).toEqual({ from: '2026-12-25', to: '2027-01-24', label: '2026-12' });
    expect(rangeThisMonth('2026-12-10', 25)).toEqual({ from: '2026-11-25', to: '2026-12-24', label: 'this month' });
    expect(rangeLastMonth('2026-12-10', 25)).toEqual({ from: '2026-10-25', to: '2026-11-24', label: 'last month' });
    expect(rangeOfMonth('2026-12-01', 25)).toEqual({ from: '2026-11-25', to: '2026-12-24', label: '2026-11' });
  });
  it('clamps a salary day past the end of a short month', () => {
    expect(rangeOfMonth('2026-02-15', 31)).toEqual({ from: '2026-01-31', to: '2026-02-27', label: '2026-01' });
    expect(rangeOfMonth('2026-02-28', 31)).toEqual({ from: '2026-02-28', to: '2026-03-30', label: '2026-02' });
    expect(rangeOfMonth('2028-02-29', 31)).toMatchObject({ from: '2028-02-29', to: '2028-03-30' });
    expect(rangeLastMonth('2028-03-31', 31).from).toBe('2028-02-29');
  });
  it('names calendar months and gives both dates for salary months, including years across January', () => {
    expect(monthLabel(rangeOfMonth('2026-12-10'))).toBe('December');
    expect(monthLabel(rangeOfMonth('2026-12-10', 1), true)).toBe('December 2026');
    expect(monthLabel(rangeOfMonth('2026-12-10', 25))).toBe('25 Nov – 24 Dec');
    expect(monthLabel(rangeOfMonth('2026-12-10', 25), true)).toBe('25 Nov – 24 Dec 2026');
    expect(monthLabel(rangeOfMonth('2026-12-25', 25))).toBe('25 Dec 2026 – 24 Jan 2027');
    expect(monthLabel(rangeOfMonth('2027-01-10', 25), true)).toBe('25 Dec 2026 – 24 Jan 2027');
  });
});
