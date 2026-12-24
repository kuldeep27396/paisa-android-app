import type { ExpenseDraft } from '../domain/types';
import { isValidIsoDate } from '../utils/date';
import { capitalize } from '../utils/text';
import type { VoiceContext } from '../voice/context';
import type { Generate } from './guard';

/** A name as the grammar and the model see it: lower-case, with nothing that could break out of a quoted word. */
export const plainName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9 &.'-]/g, ' ').replace(/\s+/g, ' ').trim();

const choice = (names: readonly string[]): string =>
  ['"null"', ...names.filter(Boolean).map((name) => `"\\"${name}\\""`)].join(' | ');

/** GBNF that only lets the model write the five fields, with accounts and categories limited to the user's own. */
export function extractGrammar(ctx: Pick<VoiceContext, 'accounts' | 'categories'>): string {
  return [
    'root ::= "{" ws "\\"amount\\":" ws amount "," ws "\\"description\\":" ws desc "," ws "\\"account\\":" ws account "," ws "\\"category\\":" ws category "," ws "\\"date\\":" ws date ws "}"',
    'ws ::= [ ]?',
    'amount ::= "null" | [1-9] [0-9]{0,8}',
    'desc ::= "null" | "\\"" [a-z0-9 ,.\'-]{0,60} "\\""',
    `account ::= ${choice(ctx.accounts.map((account) => plainName(account.name)))}`,
    `category ::= ${choice(ctx.categories.map((category) => plainName(category.name)))}`,
    'date ::= "null" | "\\"" [0-9]{4} "-" [0-1] [0-9] "-" [0-3] [0-9] "\\""',
  ].join('\n');
}

export const EXTRACT_SYSTEM = [
  'You extract expense details from one short spoken sentence.',
  'Reply with JSON only: {"amount","description","account","category","date"}.',
  'amount: whole rupees from the text, or null.',
  'account: one of the allowed accounts, or null.',
  'category: one of the allowed categories, or null.',
  'date: YYYY-MM-DD, or null.',
  'description: 2-4 lowercase words naming what was bought. Never include the amount.',
  'Use null when unsure. Never invent information.',
  '/no_think',
].join('\n');

export function extractPrompt(transcript: string, ctx: VoiceContext): string {
  return [
    `Allowed accounts: ${ctx.accounts.map((account) => plainName(account.name)).join(', ')}`,
    `Allowed categories: ${ctx.categories.map((category) => plainName(category.name)).join(', ')}`,
    `Today: ${ctx.today}`,
    `Transcript: ${transcript}`,
  ].join('\n');
}

export type ModelFields = Pick<ExpenseDraft, 'description' | 'accountId' | 'categoryId' | 'date'>;

/** Reads the model's reply. Its amount is thrown away; a name that is not the user's own, or a date that is not real, becomes null. */
export function readModelFields(reply: string, ctx: VoiceContext): ModelFields {
  const none: ModelFields = { description: null, accountId: null, categoryId: null, date: null };
  let value: unknown;
  try {
    value = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
  } catch {
    return none;
  }
  if (typeof value !== 'object' || value === null) return none;
  const fields = value as Record<string, unknown>;
  const text = (key: string) => (typeof fields[key] === 'string' ? plainName(fields[key] as string) : '');
  const description = text('description').replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
  const date = typeof fields.date === 'string' && isValidIsoDate(fields.date) ? fields.date : null;
  return {
    description: description ? capitalize(description) : null,
    accountId: ctx.accounts.find((account) => plainName(account.name) === text('account'))?.id ?? null,
    categoryId: ctx.categories.find((category) => plainName(category.name) === text('category'))?.id ?? null,
    date,
  };
}

/** Rules first: the model only fills what the rules left empty, and never touches the amount or the payer. */
export function mergeDraft(rules: ExpenseDraft, model: ModelFields, ctx: VoiceContext): ExpenseDraft {
  const categoryId = rules.categoryId ?? model.categoryId;
  const placeholder = rules.description === null || rules.description === 'Expense';
  const categoryName = ctx.categories.find((category) => category.id === categoryId)?.name;
  return {
    ...rules,
    categoryId,
    accountId: rules.accountId ?? model.accountId,
    date: rules.date ?? model.date,
    description: placeholder ? model.description ?? categoryName ?? rules.description : rules.description,
  };
}

/** Asks the model about one sentence and merges its answer under the rules. Any failure returns the rules' draft unchanged. */
export async function refineDraft(generate: Generate, rules: ExpenseDraft, ctx: VoiceContext): Promise<ExpenseDraft> {
  try {
    const reply = await generate({ system: EXTRACT_SYSTEM, user: extractPrompt(rules.rawText, ctx), maxTokens: 120, grammar: extractGrammar(ctx) });
    return mergeDraft(rules, readModelFields(reply, ctx), ctx);
  } catch {
    return rules;
  }
}

/** True when the model could still add something to this draft. */
export const hasGaps = (draft: ExpenseDraft): boolean =>
  draft.categoryId === null || draft.accountId === null || draft.description === null || draft.description === 'Expense';
