import { budgetProgress } from '../analytics/budgets';
import { rangeLastMonth, rangeThisMonth } from '../analytics/ranges';
import { biggestExpense, myShareOf, percentChange, spendByCategory, totalShare } from '../analytics/spend';
import type { Db } from '../db';
import { formatPaise } from '../domain/money';
import type { ExpenseDraft } from '../domain/types';
import { monthSummary } from '../insights';
import * as svc from '../services';
import type { VoiceContext } from '../voice/context';
import { categoryKeywords } from '../voice/keywords';
import { ruleParseExpense } from '../voice/ruleParser';
import { tokenizeTranscript } from '../voice/tokenize';
import { resolveRange } from './ranges';

export type ChatIntent =
  | 'add_expense' | 'balances' | 'spend_total' | 'spend_by_category'
  | 'budget_status' | 'biggest_expense' | 'compare_months' | 'unknown';

export interface ChatReply {
  intent: ChatIntent;
  /** The answer in plain sentences, every figure worked out by the app. */
  text: string;
  /** The same figures as separate facts: the only numbers an AI rewording may use. */
  facts: string[];
  /** For "add …": what was understood, to be confirmed before anything is saved. */
  draft?: ExpenseDraft;
}

export const CHAT_EXAMPLES = [
  'How much did I spend this month?',
  'Who owes me?',
  'Where did my money go last month?',
  'How are my budgets?',
  'Biggest expense this week',
  'Add 250 chai cash',
];

const HELP =
  'I can answer: how much you spent (today, this week, last month, in March, on petrol), where your money went, who owes whom, how your budgets are doing, your biggest expense, and this month against last month. Start with "add" to log an expense, like "add 250 chai cash".';

/** Everything the rules need to read "add …" as an expense for the default group. */
export function voiceContext(db: Db, today: string, groupId?: string | null): VoiceContext {
  const groups = svc.activeGroups(db);
  const chosen = groups.find((g) => g.id === groupId)?.id ?? groups.find((g) => g.id === db.settings.defaultGroupId)?.id ?? groups[0]?.id ?? null;
  return {
    today,
    meId: db.settings.meId ?? '',
    groupId: chosen,
    accounts: svc.accounts(db),
    categories: svc.categories(db),
    members: chosen ? svc.groupMembers(db, chosen) : [],
  };
}

/** Answers a typed or spoken question from the saved expenses alone. No model is involved. */
export function answerQuestion(db: Db, question: string, today: string): ChatReply {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()} `;
  const has = (...words: string[]) => words.some((word) => q.includes(` ${word} `));
  const meId = db.settings.meId ?? '';
  const money = (paise: number) => formatPaise(paise, svc.currencyOf(db));
  const activeIds = new Set(svc.activeGroups(db).map((g) => g.id));
  const expenses = svc.expenses(db).filter((e) => activeIds.has(e.groupId));
  const categories = svc.categories(db);
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? 'Uncategorised';
  const reply = (intent: ChatIntent, facts: string[]): ChatReply => ({ intent, facts, text: facts.join(' ') });

  if (q.startsWith(' add ')) {
    const draft = ruleParseExpense(tokenizeTranscript(question.trim().slice(4)), voiceContext(db, today));
    return {
      intent: 'add_expense',
      facts: [],
      text: draft.amountPaise === null ? "I didn't catch an amount. Try \"add 250 chai\"." : 'Here is what I understood. Nothing is saved until you tap Save.',
      draft,
    };
  }

  if (has('compare') || q.includes(' vs last month ') || q.includes(' than last month ')) {
    const now = totalShare(expenses, meId, rangeThisMonth(today, db.settings.monthStartDay));
    const before = totalShare(expenses, meId, rangeLastMonth(today, db.settings.monthStartDay));
    const change = percentChange(now, before);
    const facts = [`You spent ${money(now)} this month and ${money(before)} last month.`];
    if (change !== null && change !== 0) facts.push(`That is ${Math.abs(change)}% ${change < 0 ? 'less' : 'more'}.`);
    return reply('compare_months', facts);
  }

  const range = resolveRange(question, today, db.settings.monthStartDay);

  if (has('biggest', 'largest', 'highest') || q.includes(' most expensive ')) {
    const biggest = biggestExpense(expenses, meId, range);
    return reply('biggest_expense', [
      biggest
        ? `Your largest expense ${range.label} was ${money(myShareOf(biggest, meId))} on ${biggest.description}.`
        : `Nothing logged ${range.label}.`,
    ]);
  }

  if (has('budget', 'budgets')) {
    const progress = budgetProgress(expenses, db.budgets, meId, today, db.settings.monthStartDay);
    if (progress.length === 0) return reply('budget_status', ["You haven't set any budgets yet."]);
    return reply('budget_status', progress.map((b) => {
      const used = `${categoryName(b.categoryId)}: ${money(b.spentPaise)} of ${money(b.budgetPaise)} used (${Math.round(b.usedRatio * 100)}%)`;
      return b.status === 'over' ? `${used}, over budget.` : b.status === 'near' ? `${used}, nearly used up.` : `${used}.`;
    }));
  }

  if (has('owe', 'owes', 'owed', 'balance', 'balances', 'settle', 'udhaar')) {
    const totals = svc.totalsForMe(db);
    const owing = totals.friends.filter((f) => f.netPaise !== 0);
    if (owing.length === 0) return reply('balances', ['You are all settled up. Nobody owes anything.']);
    const facts = [`You are owed ${money(totals.owedToMe)} in total and you owe ${money(totals.iOwe)}.`];
    for (const friend of owing) {
      const name = db.people.find((p) => p.id === friend.personId)?.name ?? 'Someone';
      facts.push(friend.netPaise > 0 ? `${name} owes you ${money(friend.netPaise)}.` : `You owe ${name} ${money(-friend.netPaise)}.`);
    }
    return reply('balances', facts);
  }

  if (q.includes(' where did ') || q.includes(' on what ') || has('breakdown', 'categories')) {
    const top = spendByCategory(expenses, meId, range).slice(0, 5);
    if (top.length === 0) return reply('spend_by_category', [`Nothing logged ${range.label}.`]);
    return reply('spend_by_category', [
      `Your spending ${range.label}:`,
      ...top.map((entry) => `${categoryName(entry.categoryId)} ${money(entry.totalPaise)}.`),
    ]);
  }

  if (has('spend', 'spent', 'spending', 'paid', 'cost', 'kharcha') || q.includes(' how much ')) {
    const words = q.trim().split(' ');
    const keyword = categoryKeywords(categories).find((k) => {
      const parts = k.phrase.split(' ');
      return words.some((_, i) => parts.every((part, offset) => words[i + offset] === part));
    });
    const total = totalShare(expenses, meId, range, keyword ? [keyword.categoryId] : undefined);
    return reply('spend_total', [
      keyword
        ? `You spent ${money(total)} on ${categoryName(keyword.categoryId)} ${range.label}.`
        : `You spent ${money(total)} ${range.label}.`,
    ]);
  }

  return { intent: 'unknown', facts: [], text: `${HELP}\n\n${monthSummary(db, today)}` };
}
