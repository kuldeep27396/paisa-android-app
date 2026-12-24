import { addDaysIso, addMonthsIso, monthRangeOf, startOfWeekIso } from '@/lib/paisa/utils/date';

/** Inclusive range of local dates. */
export interface DateRange {
  from: string;
  to: string;
  label: string;
}

export function rangeOfMonth(monthStartIso: string): DateRange {
  const { from, to } = monthRangeOf(monthStartIso);
  return { from, to, label: from.slice(0, 7) };
}

export function rangeThisMonth(referenceIso: string): DateRange {
  return { ...monthRangeOf(referenceIso), label: 'this month' };
}

export function rangeLastMonth(referenceIso: string): DateRange {
  return { ...monthRangeOf(addMonthsIso(referenceIso, -1)), label: 'last month' };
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
