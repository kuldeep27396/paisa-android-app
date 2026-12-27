import { MONTHS, monthLabel, rangeLastDays, rangeLastMonth, rangeLastWeek, rangeOfMonth, rangeThisMonth, rangeThisWeek, type DateRange } from '../analytics/ranges';
import { addDaysIso, addMonthsIso, monthRangeOf } from '../utils/date';

const names = MONTHS.map((name) => name.toLowerCase());

/**
 * The time span a question is about: today, yesterday, this/last week, this/last month, "last 10 days",
 * or the period starting in a named calendar month. No time words means this month.
 */
export function resolveRange(text: string, today: string, startDay = 1): DateRange {
  const q = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  if (q.includes(' day before yesterday ')) {
    const day = addDaysIso(today, -2);
    return { from: day, to: day, label: 'the day before yesterday' };
  }
  if (q.includes(' yesterday ')) {
    const day = addDaysIso(today, -1);
    return { from: day, to: day, label: 'yesterday' };
  }
  if (q.includes(' today ')) return { from: today, to: today, label: 'today' };
  const days = / (?:last|past) (\d{1,3}) days? /.exec(q);
  if (days) return rangeLastDays(today, Math.max(1, Number(days[1])));
  if (q.includes(' last week ')) return rangeLastWeek(today);
  if (q.includes(' this week ')) return rangeThisWeek(today);
  if (q.includes(' last month ')) return rangeLastMonth(today, startDay);
  if (q.includes(' this month ')) return rangeThisMonth(today, startDay);
  const named = names.findIndex((month) => q.includes(` ${month} `) || q.includes(` ${month.slice(0, 3)} `));
  if (named >= 0) {
    const currentMonth = Number(today.slice(5, 7)) - 1;
    const back = (currentMonth - named + 12) % 12;
    // The calendar month's last day always falls in the period that started that month.
    const range = rangeOfMonth(monthRangeOf(addMonthsIso(today, -back)).to, startDay);
    return { ...range, label: monthLabel(range, true) };
  }
  return rangeThisMonth(today, startDay);
}
