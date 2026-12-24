import type { Db } from '../db';
import type { ExpenseDraft, NewExpenseInput, Person } from '../domain/types';
import * as svc from '../services';
import { WEEKDAYS } from '../utils/date';
import { capitalize } from '../utils/text';
import type { VoiceContext } from './context';
import { ruleParseExpense } from './ruleParser';
import { tokenizeTranscript, type Token } from './tokenize';

/** What one spoken sentence means in this book. Nothing here is saved: the screen shows it for the person to check. */
export interface Spoken {
  /** The group it belongs in: the one that holds the people who were named, or the usual one. */
  groupId: string | null;
  draft: ExpenseDraft;
  /** Who shares it, by person id. Empty means everyone in the group. */
  participants: string[];
  /** Names that were said but match nobody in the book, as heard. */
  unknown: string[];
  /** People in the book who were named but are not in the chosen group. */
  outside: string[];
}

// "between Rohan and Priya", "among us", "with Kabir": the words that start a list of people.
const STRICT_CUES = new Set(['between', 'among', 'amongst']);
const LOOSE_CUES = new Set(['with']);
const ME_WORDS = new Set(['me', 'i', 'myself', 'us', 'we', 'ourselves']);
// Inside the list: joining words and counts ("the two of us", "both"), which name nobody.
const JOINERS = new Set(['and', 'the', 'both', 'all', 'of', 'these', 'those', 'people', 'persons', 'friends', 'guys', 'equally', 'n', 'also', 'plus']);
// The list is over when the sentence moves on to something else.
const ENDERS = new Set(['for', 'on', 'at', 'paid', 'pay', 'today', 'yesterday', 'tomorrow', 'last', 'using', 'from', 'in', 'by', 'card', 'cash', 'upi', 'rupees', 'rs', ...WEEKDAYS]);
// "…and this should be divided between…": said on the way to the list, never part of what was bought.
const LEAD_IN = new Set(['and', 'this', 'that', 'it', 'should', 'be', 'is', 'to', 'split', 'splitting', 'divide', 'divided', 'share', 'shared', 'equally', 'evenly', 'which', 'will', 'get', 'gets']);
const SPLIT_WORDS = new Set(['split', 'splitting', 'divide', 'divided', 'equally', 'evenly']);

const firstName = (person: Person) => person.name.trim().toLowerCase().split(/\s+/)[0] ?? '';
const wordAt = (tokens: Token[], index: number) => {
  const token = tokens[index];
  return token?.kind === 'word' ? token.value : null;
};

/**
 * Reads a spoken sentence against the whole book: the amount, what it was for, who paid, and who it is split between.
 * "I paid 1200 for dinner, divide it between Rohan and Priya" finds the group Rohan and Priya are in and ticks only them.
 * Everything is found by rules, so the same words always give the same draft, and it works while the person is still speaking.
 */
export function readSpoken(db: Db, transcript: string, today: string, preferredGroupId: string | null = null): Spoken {
  const tokens = tokenizeTranscript(transcript);
  const meId = db.settings.meId ?? '';
  const others = svc.people(db).filter((person) => !person.isMe);
  const used = new Set<number>();
  const named: Person[][] = [];
  const unknown: string[] = [];
  let includeMe = false;

  for (let at = 0; at < tokens.length; at += 1) {
    const cue = wordAt(tokens, at);
    if (!cue || used.has(at) || (!STRICT_CUES.has(cue) && !LOOSE_CUES.has(cue))) continue;
    const strict = STRICT_CUES.has(cue);
    const run: number[] = [];
    let found = 0;
    for (let next = at + 1; next < tokens.length; next += 1) {
      const token = tokens[next];
      if (!token) break;
      if (token.kind === 'num') {
        // "between two people", "the three of us": a count, not an amount.
        const after = wordAt(tokens, next + 1);
        if (token.value <= 20 && after !== null && (JOINERS.has(after) || ME_WORDS.has(after))) {
          run.push(next);
          continue;
        }
        break;
      }
      const word = token.value;
      if (ENDERS.has(word)) break;
      if (JOINERS.has(word)) {
        run.push(next);
        continue;
      }
      if (ME_WORDS.has(word)) {
        includeMe = true;
        found += 1;
        run.push(next);
        continue;
      }
      const matches = others.filter((person) => firstName(person) === word);
      if (matches.length > 0) {
        named.push(matches);
        found += 1;
        run.push(next);
        continue;
      }
      // "with hdfc card" is not a list of people; "between Rohan and Zoya" names someone the book does not have.
      if (!strict || unknown.length >= 4) break;
      unknown.push(capitalize(word));
      found += 1;
      run.push(next);
    }
    if (found === 0) continue;
    used.add(at);
    for (const index of run) used.add(index);
    for (let back = at - 1; back >= 0; back -= 1) {
      const word = wordAt(tokens, back);
      if (!word || !LEAD_IN.has(word)) break;
      used.add(back);
    }
  }
  tokens.forEach((token, index) => {
    if (token.kind === 'word' && SPLIT_WORDS.has(token.value)) used.add(index);
  });

  // The group: the one asked for if it holds everyone named, otherwise the one that holds the most of them.
  const groups = svc.activeGroups(db)
    .map((group) => ({ id: group.id, memberIds: svc.groupMembers(db, group.id).map((member) => member.id) }))
    .filter((group) => group.memberIds.includes(meId));
  const score = (memberIds: string[]) => named.filter((candidates) => candidates.some((person) => memberIds.includes(person.id))).length;
  const usual = groups.find((group) => group.id === preferredGroupId) ?? groups.find((group) => group.id === db.settings.defaultGroupId) ?? groups[0];
  let group = usual;
  if (named.length > 0) {
    const best = Math.max(0, ...groups.map((candidate) => score(candidate.memberIds)));
    const fits = groups.filter((candidate) => score(candidate.memberIds) === best).sort((a, b) => a.memberIds.length - b.memberIds.length);
    group = usual && score(usual.memberIds) === best ? usual : fits[0] ?? usual;
  }
  const memberIds = group?.memberIds ?? [];

  const inGroup: string[] = [];
  const outside: string[] = [];
  for (const candidates of named) {
    const member = candidates.find((person) => memberIds.includes(person.id));
    const id = member?.id ?? candidates[0]?.id;
    if (!id) continue;
    const list = member ? inGroup : outside;
    if (!list.includes(id)) list.push(id);
  }
  // "split with Rohan" means the two of us; "between Rohan and Priya" means just those two unless I said "me" or "us".
  const withMe = includeMe || inGroup.length + outside.length + unknown.length === 1;
  const participants = inGroup.length === 0 ? [] : withMe && memberIds.includes(meId) ? [meId, ...inGroup] : inGroup;

  const ctx: VoiceContext = {
    today, meId, groupId: group?.id ?? null, accounts: svc.accounts(db), categories: svc.categories(db),
    members: group ? svc.groupMembers(db, group.id) : [],
  };
  const kept = tokens.filter((_, index) => !used.has(index));
  const draft = ruleParseExpense(kept, ctx);
  // "1200 for dinner": the word that named the category is also the best description, better than "Food & Drink".
  const categoryName = ctx.categories.find((category) => category.id === draft.categoryId)?.name;
  const worded = draft.description === categoryName ? ruleParseExpense(kept, { ...ctx, categories: [], accounts: [] }).description : null;
  const description = worded && worded !== 'Expense' ? worded : draft.description;
  return { groupId: group?.id ?? null, draft: { ...draft, description, rawText: transcript.trim() }, participants, unknown, outside };
}

/** True when the sentence can be saved as it stands: an amount, a group, and nobody named that the book could not place. */
export function spokenIsComplete(spoken: Spoken): boolean {
  return spoken.groupId !== null && (spoken.draft.amountPaise ?? 0) > 0 && spoken.unknown.length === 0 && spoken.outside.length === 0;
}

/** The expense a confirmed sentence becomes: I paid unless someone else was named, split equally between the people heard. */
export function spokenToInput(db: Db, spoken: Spoken, today: string): NewExpenseInput {
  if (!spoken.groupId) throw new Error('Choose a group first');
  if (spoken.draft.amountPaise === null || spoken.draft.amountPaise <= 0) throw new Error('Enter an amount');
  const meId = db.settings.meId ?? '';
  const memberIds = svc.groupMembers(db, spoken.groupId).map((member) => member.id);
  const sharing = spoken.participants.filter((id) => memberIds.includes(id));
  const payer = spoken.draft.payerPersonId ?? meId;
  const defaultAccount = svc.accounts(db).find((account) => account.isDefault)?.id ?? null;
  return {
    groupId: spoken.groupId,
    description: spoken.draft.description ?? 'Expense',
    amountPaise: spoken.draft.amountPaise,
    payerPersonId: payer,
    accountId: spoken.draft.accountId ?? (payer === meId ? defaultAccount : null),
    categoryId: spoken.draft.categoryId,
    date: spoken.draft.date ?? today,
    split: { type: 'equal', values: Object.fromEntries(memberIds.map((id) => [id, sharing.length === 0 || sharing.includes(id) ? 1 : 0])) },
    note: null,
    createdBy: 'voice',
  };
}
