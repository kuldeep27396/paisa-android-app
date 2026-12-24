import type { ExpenseDraft } from '@/lib/paisa/domain/types';
import { addDaysIso, parseIsoDate, WEEKDAYS } from '@/lib/paisa/utils/date';
import { capitalize } from '@/lib/paisa/utils/text';
import {
  ACCOUNT_TYPE_ORDER,
  accountTypePhrases,
  categoryKeywords,
  distinctiveAccountWords,
  FILLERS,
  GENERIC_ACCOUNT_WORDS,
  longestPhraseAt,
} from './keywords';
import type { VoiceContext } from './context';
import type { Token } from './tokenize';

type NumberToken = Extract<Token, { kind: 'num' }>;

/** Rupees. Numbers outside this range are ignored. */
const MIN_AMOUNT_RUPEES = 1;
const MAX_AMOUNT_RUPEES = 10_000_000;

const DAY_OFFSETS: Record<string, number> = { today: 0, yesterday: -1, tomorrow: 1, 'day before yesterday': -2 };

interface WordSlot {
  /** Index of the token this word came from. */
  index: number;
  value: string;
}

const isWeekday = (word: string | undefined): boolean => word !== undefined && WEEKDAYS.some((name) => name === word);

/** 1 to 7 days back: the most recent strictly-past date with this weekday. */
function daysBackTo(today: string, weekday: string): number {
  const target = WEEKDAYS.findIndex((name) => name === weekday);
  const distance = (parseIsoDate(today).getDay() - target + 7) % 7 || 7;
  return -distance;
}

/**
 * Fill a draft from tokens using rules only (§8.3). Every field is either found by a rule or left null.
 * The fields are read in order of certainty: amount, payer, date, category, account. Whatever words
 * are left over become the description.
 */
export function ruleParseExpense(tokens: Token[], ctx: VoiceContext): ExpenseDraft {
  const used = new Set<number>();
  const words: WordSlot[] = tokens.flatMap((token, index): WordSlot[] =>
    token.kind === 'word' ? [{ index, value: token.value }] : [],
  );
  const consume = (position: number, length: number) => {
    for (let offset = 0; offset < length; offset += 1) {
      const slot = words[position + offset];
      if (slot) used.add(slot.index);
    }
  };

  // 1. Amount: the first number in range. A number equal to an account's last-4 digits names that
  //    account — unless it is the only number, when it is the amount.
  const numbers = tokens.flatMap((token, index): { token: NumberToken; index: number }[] =>
    token.kind === 'num' ? [{ token, index }] : [],
  );
  const accountByLast4 = (token: NumberToken) => {
    const digits = String(token.value);
    return /^\d{4}$/.test(digits) ? ctx.accounts.find((account) => account.last4 === digits) : undefined;
  };
  const inRange = numbers.filter(({ token }) => token.value >= MIN_AMOUNT_RUPEES && token.value <= MAX_AMOUNT_RUPEES);
  const amountEntry = inRange.find(({ token }) => !accountByLast4(token)) ?? inRange[0];
  const last4Entry = inRange.find((entry) => entry !== amountEntry && accountByLast4(entry.token));
  if (amountEntry) used.add(amountEntry.index);
  if (last4Entry) used.add(last4Entry.index);
  const amountPaise = amountEntry ? Math.round(amountEntry.token.value * 100) : null;
  let accountId = last4Entry ? accountByLast4(last4Entry.token)?.id ?? null : null;

  // 2. Payer: "<name> paid" or "paid by <name>", where <name> is a member's first name.
  const memberNamed = (word: string) => {
    const matches = ctx.members.filter((member) => member.name.trim().toLowerCase().split(/\s+/)[0] === word);
    return matches.length === 1 ? matches[0] : undefined;
  };
  let payerPersonId: string | null = null;
  for (const [position, slot] of words.entries()) {
    if (slot.value !== 'paid' || payerPersonId) continue;
    const before = memberNamed(words[position - 1]?.value ?? '');
    const byAfter = words[position + 1]?.value === 'by' ? memberNamed(words[position + 2]?.value ?? '') : undefined;
    const payer = before ?? byAfter;
    if (!payer) continue;
    payerPersonId = payer.id;
    consume(position, 1);
    if (before) consume(position - 1, 1);
    if (byAfter) consume(position + 1, 2);
  }

  // 3. Date: today, yesterday, tomorrow, day before yesterday, last <weekday>, <weekday>.
  let date: string | null = null;
  for (const [position, slot] of words.entries()) {
    if (used.has(slot.index)) continue;
    const named = longestPhraseAt(words, position, Object.keys(DAY_OFFSETS));
    let offset: number | null = named ? DAY_OFFSETS[named] ?? null : null;
    let length = named?.split(' ').length ?? 0;
    if (offset === null) {
      const weekdayPosition = slot.value === 'last' ? position + 1 : position;
      const weekday = words[weekdayPosition]?.value;
      if (isWeekday(weekday)) {
        offset = daysBackTo(ctx.today, weekday);
        length = weekdayPosition - position + 1;
      }
    }
    if (offset === null) continue;
    date = addDaysIso(ctx.today, offset);
    consume(position, length);
    break;
  }

  // 4. Category: the earliest keyword phrase wins; at one position the longest phrase wins.
  const keywords = categoryKeywords(ctx.categories);
  const phrases = keywords.map((keyword) => keyword.phrase);
  let categoryId: string | null = null;
  for (const [position, slot] of words.entries()) {
    if (used.has(slot.index)) continue;
    const phrase = longestPhraseAt(words, position, phrases);
    if (!phrase) continue;
    categoryId = keywords.find((keyword) => keyword.phrase === phrase)?.categoryId ?? null;
    consume(position, phrase.split(' ').length);
    break;
  }

  // 5. Account by words: an account's own name first, then its type when the user has exactly one of it.
  const findAccount = () => {
    for (const [position, slot] of words.entries()) {
      if (used.has(slot.index)) continue;
      const byName = ctx.accounts.find((account) => distinctiveAccountWords(account).includes(slot.value));
      if (byName) {
        accountId = byName.id;
        consume(position, 1);
        return;
      }
      for (const type of ACCOUNT_TYPE_ORDER) {
        const ofType = ctx.accounts.filter((account) => account.type === type);
        const phrase = ofType.length === 1 ? longestPhraseAt(words, position, accountTypePhrases(type)) : null;
        const account = ofType[0];
        if (phrase && account) {
          accountId = account.id;
          consume(position, phrase.split(' ').length);
          return;
        }
      }
    }
  };
  if (accountId === null) {
    findAccount();
    if (accountId !== null) {
      // "on hdfc card": once the card is known, "card" is not part of the description.
      for (const slot of words) {
        if (GENERIC_ACCOUNT_WORDS.has(slot.value)) used.add(slot.index);
      }
    }
  }

  // 6. Description: what is left once numbers, names and keywords are removed.
  const leftovers = words
    .filter((slot) => !used.has(slot.index) && !FILLERS.has(slot.value))
    .map((slot) => slot.value);
  const description =
    leftovers.length > 0
      ? capitalize(leftovers.join(' '))
      : ctx.categories.find((category) => category.id === categoryId)?.name ?? 'Expense';

  return {
    amountPaise,
    description,
    accountId,
    categoryId,
    payerPersonId,
    date,
    rawText: tokens.map((token) => (token.kind === 'num' ? token.text : token.value)).join(' '),
  };
}
