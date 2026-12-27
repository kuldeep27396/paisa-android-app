import { addDaysIso, monthRangeOf, parseIsoDate, startOfWeekIso, toIsoDate } from '@/lib/paisa/utils/date';

/** Inclusive range of local dates. */
export interface DateRange {
  from: string;
  to: string;
  label: string;
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const monthName = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1] ?? '';
export const shortMonth = (iso: string) => monthName(iso).slice(0, 3);

/** Calendar reports keep their month name. Show both years whenever a period crosses New Year. */
export function monthLabel({ from, to }: DateRange, withYear = false): string {
  const startYear = from.slice(0, 4);
  const endYear = to.slice(0, 4);
  if (from.endsWith('-01')) return withYear ? `${monthName(from)} ${startYear}` : monthName(from);
  const date = (iso: string) => `${Number(iso.slice(8))} ${shortMonth(iso)}`;
  const crossesYear = startYear !== endYear;
  return `${date(from)}${crossesYear ? ` ${startYear}` : ''} – ${date(to)}${withYear || crossesYear ? ` ${endYear}` : ''}`;
}

/** A month may start on salary day instead of the 1st. Day 1 (or missing) is the calendar month. */
export const monthStartDayOf = (startDay: number | undefined): number =>
  Math.min(31, Math.max(1, Math.floor(startDay ?? 1) || 1));

/** The salary-day start in one calendar month, clamped to its last day (e.g. day 31 in February). */
function salaryStartIn(year: number, monthIndex: number, startDay: number): string {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return toIsoDate(new Date(year, monthIndex, Math.min(startDay, lastDay), 12));
}

/** The reporting month containing `referenceIso`, ending the day before the next start. */
export function rangeOfMonth(referenceIso: string, startDay = 1): DateRange {
  const day = monthStartDayOf(startDay);
  if (day === 1) return { ...monthRangeOf(referenceIso), label: referenceIso.slice(0, 7) };
  const base = parseIsoDate(referenceIso);
  const year = base.getFullYear();
  const month = base.getMonth();
  const thisStart = salaryStartIn(year, month, day);
  const from = referenceIso >= thisStart ? thisStart : salaryStartIn(year, month - 1, day);
  const nextStart = referenceIso >= thisStart ? salaryStartIn(year, month + 1, day) : thisStart;
  return { from, to: addDaysIso(nextStart, -1), label: from.slice(0, 7) };
}

export function rangeThisMonth(referenceIso: string, startDay = 1): DateRange {
  return { ...rangeOfMonth(referenceIso, startDay), label: 'this month' };
}

export function rangeLastMonth(referenceIso: string, startDay = 1): DateRange {
  const previousEnd = addDaysIso(rangeOfMonth(referenceIso, startDay).from, -1);
  return { ...rangeOfMonth(previousEnd, startDay), label: 'last month' };
}

export function rangeThisWeek(referenceIso: string): DateRange {
  return { from: startOfWeekIso(referenceIso), to: referenceIso, label: 'this week' };
}

export function rangeLastWeek(referenceIso: string): DateRange {
  const from = addDaysIso(startOfWeekIso(referenceIso), -7);
  return { from, to: addDaysIso(from, 6), label: 'last week' };
}

export function rangeLastDays(referenceIso: string, days: number): DateRange {
  return { from: addDaysIso(referenceIso, -(days - 1)), to: referenceIso, label: `last ${days} days` };
}
