import { rangeLastDays, rangeLastMonth, rangeLastWeek, rangeOfMonth, rangeThisMonth, rangeThisWeek, type DateRange } from '../analytics/ranges';
import { addDaysIso, addMonthsIso } from '../utils/date';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/**
 * The time span a question is about: today, yesterday, this/last week, this/last month, "last 10 days",
 * or a named month (the most recent one that is not in the future). No time words means this month.
 */
export function resolveRange(text: string, today: string): DateRange {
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
  if (q.includes(' last month ')) return rangeLastMonth(today);
  if (q.includes(' this month ')) return rangeThisMonth(today);
  const named = MONTHS.findIndex((month) => q.includes(` ${month} `) || q.includes(` ${month.slice(0, 3)} `));
  if (named >= 0) {
    const currentMonth = Number(today.slice(5, 7)) - 1;
    const back = (currentMonth - named + 12) % 12;
    const start = `${addMonthsIso(`${today.slice(0, 7)}-01`, -back).slice(0, 7)}-01`;
    const name = MONTHS[named] ?? '';
    return { ...rangeOfMonth(start), label: `${name[0]?.toUpperCase()}${name.slice(1)} ${start.slice(0, 4)}` };
  }
  return rangeThisMonth(today);
}
