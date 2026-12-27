import { budgetProgress } from './analytics/budgets';
import { monthLabel, rangeOfMonth } from './analytics/ranges';
import { biggestExpense, myShareOf, paidByAccount, percentChange, spendByCategory, totalShare, weekdayWeekendSplit } from './analytics/spend';
import type { Db } from './db';
import { formatPaise } from './domain/money';
import * as svc from './services';
import { addDaysIso, isValidIsoDate, todayIso } from './utils/date';

export type InsightKind =
  | 'month_change' | 'top_category' | 'biggest_expense' | 'budget_near' | 'over_budget'
  | 'owed_to_you' | 'you_owe' | 'logging' | 'weekend';

export interface Insight {
  kind: InsightKind;
  severity: 'good' | 'info' | 'warn';
  text: string;
}

/** Open the period a reminder summarized. An ordinary visit or a bad link opens today. */
export function insightsDate(monthStart: unknown, today: string): string {
  return typeof monthStart === 'string' && isValidIsoDate(monthStart) && monthStart <= today ? monthStart : today;
}

/** Figures for the reporting month containing the given date, computed from saved expenses. */
export function insightsForMonth(db: Db, referenceIso: string): Insight[] {
  const meId = db.settings.meId ?? '';
  const currency = svc.currencyOf(db);
  const money = (paise: number) => formatPaise(paise, currency);
  const all = svc.expenses(db).filter((e) => svc.activeGroups(db).some((g) => g.id === e.groupId));
  const startDay = db.settings.monthStartDay;
  const range = rangeOfMonth(referenceIso, startDay);
  const previous = rangeOfMonth(addDaysIso(range.from, -1), startDay);
  const isCurrentMonth = rangeOfMonth(todayIso(), startDay).from === range.from;
  const out: Insight[] = [];

  const spend = totalShare(all, meId, range);
  const before = totalShare(all, meId, previous);
  const change = percentChange(spend, before);
  if (spend > 0 && change !== null) {
    out.push({
      kind: 'month_change',
      severity: change <= 0 ? 'good' : 'info',
      text: change === 0
        ? `You spent ${money(spend)}, the same as ${monthLabel(previous)}.`
        : `You spent ${money(spend)}, ${Math.abs(change)}% ${change < 0 ? 'less' : 'more'} than ${monthLabel(previous)}.`,
    });
  } else if (spend > 0) {
    out.push({ kind: 'month_change', severity: 'info', text: `You spent ${money(spend)} in ${monthLabel(range)}.` });
  }

  const byCategory = spendByCategory(all, meId, range);
  const top = byCategory[0];
  if (top && spend > 0) {
    const name = svc.categories(db).find((c) => c.id === top.categoryId)?.name ?? 'Uncategorised';
    out.push({ kind: 'top_category', severity: 'info', text: `${name} is your biggest category at ${Math.round((top.totalPaise / spend) * 100)}% of spending (${money(top.totalPaise)}).` });
  }

  const biggest = biggestExpense(all, meId, range);
  if (biggest) out.push({ kind: 'biggest_expense', severity: 'info', text: `Your largest expense was ${money(myShareOf(biggest, meId))} on ${biggest.description}.` });

  for (const status of budgetProgress(all, db.budgets, meId, range.from, startDay)) {
    const name = svc.categories(db).find((c) => c.id === status.categoryId)?.name ?? 'This category';
    if (status.status === 'over') out.push({ kind: 'over_budget', severity: 'warn', text: `${name} is ${money(status.spentPaise - status.budgetPaise)} over budget.` });
    else if (status.status === 'near') out.push({ kind: 'budget_near', severity: 'warn', text: `You've used ${Math.round(status.usedRatio * 100)}% of your ${name} budget.` });
  }

  if (isCurrentMonth) {
    const totals = svc.totalsForMe(db);
    if (totals.owedToMe > 0) out.push({ kind: 'owed_to_you', severity: 'good', text: `You are owed ${money(totals.owedToMe)} in total.` });
    if (totals.iOwe > 0) out.push({ kind: 'you_owe', severity: 'warn', text: `You owe ${money(totals.iOwe)} in total.` });
  }

  const inMonth = all.filter((e) => e.date >= range.from && e.date <= range.to);
  if (inMonth.length > 0) {
    const account = paidByAccount(all, meId, range)[0];
    const accountName = svc.accounts(db).find((a) => a.id === account?.accountId)?.name;
    out.push({
      kind: 'logging',
      severity: 'info',
      text: accountName
        ? `You logged ${inMonth.length} expenses, most paid by ${accountName}.`
        : `You logged ${inMonth.length} expenses.`,
    });
  }

  const split = weekdayWeekendSplit(all, meId, range);
  const mine = inMonth.filter((e) => myShareOf(e, meId) > 0).length;
  if (mine >= 6 && spend > 0) {
    out.push({ kind: 'weekend', severity: 'info', text: `Weekends account for ${Math.round((split.weekendPaise / spend) * 100)}% of your spending.` });
  }
  return out;
}

/** One or two sentences for the month, built from the same facts. */
export function monthSummary(db: Db, referenceIso: string): string {
  const cards = insightsForMonth(db, referenceIso);
  const first = cards.find((c) => c.kind === 'month_change');
  const second = cards.find((c) => c.kind === 'top_category');
  if (!first) return `Nothing logged for ${monthLabel(rangeOfMonth(referenceIso, db.settings.monthStartDay))} yet.`;
  return second ? `${first.text} ${second.text}` : first.text;
}
