import type { ExpenseDraft } from '@/lib/paisa/domain/types';
import { isValidIsoDate } from '@/lib/paisa/utils/date';
import { capitalize } from '@/lib/paisa/utils/text';
import { plainName } from '@/lib/paisa/ai/extract';
import type { Generate } from '@/lib/paisa/ai/guard';
import type { VoiceContext } from './context';

/** GBNF that only lets the model write the six expense fields, each limited to what this book knows. */
export function aiGrammar(ctx: Pick<VoiceContext, 'accounts' | 'categories' | 'members'>): string {
  const accounts = choice(ctx.accounts.map((account) => plainName(account.name)));
  const categories = choice(ctx.categories.map((category) => plainName(category.name)));
  const members = choice(ctx.members.map((member) => plainName(member.name)));
  return [
    'root ::= "{" ws "\\"amount\\":" ws amount "," ws "\\"description\\":" ws desc "," ws "\\"payer\\":" ws payer "," ws "\\"category\\":" ws category "," ws "\\"account\\":" ws account "," ws "\\"date\\":" ws date ws "}"',
    'ws ::= [ ]?',
    'amount ::= "null" | [1-9] [0-9]{0,6} ("." [0-9]{1,2})? | "0." [0-9]{1,2}',
    'desc ::= "null" | "\\"" [a-z0-9 ,.\'-]{0,60} "\\""',
    `payer ::= "null" | ${members}`,
    `category ::= "null" | ${categories}`,
    `account ::= "null" | ${accounts}`,
    'date ::= "null" | "\\"" [0-9]{4} "-" [0-1] [0-9] "-" [0-3] [0-9] "\\""',
  ].join('\n');
}

const choice = (names: readonly string[]): string =>
  ['"null"', ...names.filter(Boolean).map((name) => `"\\"${name}\\""`)].join(' | ');

export const AI_EXTRACT_SYSTEM = [
  'You extract expense details from one short spoken sentence.',
  'Reply with JSON only: {"amount","description","payer","category","account","date"}.',
  'amount: rupee amount from the text (up to two decimals), or null when no amount is mentioned.',
  'description: 2-4 lowercase words naming what was bought. Never include the amount.',
  'payer: one of the allowed people, or null.',
  'category: one of the allowed categories, or null.',
  'account: one of the allowed accounts, or null.',
  'date: YYYY-MM-DD, or null. Today is passed separately.',
  'Use null when unsure. Never invent information.',
  '/no_think',
].join('\n');

export function aiPrompt(transcript: string, ctx: VoiceContext): string {
  return [
    `Allowed people: ${ctx.members.map((member) => plainName(member.name)).join(', ')}`,
    `Allowed categories: ${ctx.categories.map((category) => plainName(category.name)).join(', ')}`,
    `Allowed accounts: ${ctx.accounts.map((account) => plainName(account.name)).join(', ')}`,
    `Today: ${ctx.today}`,
    `Transcript: ${transcript}`,
  ].join('\n');
}

export type AiFields = {
  amountPaise: number | null;
  description: string | null;
  payerPersonId: string | null;
  categoryId: string | null;
  accountId: string | null;
  date: string | null;
};

const none: AiFields = { amountPaise: null, description: null, payerPersonId: null, categoryId: null, accountId: null, date: null };

/** Reads the model's reply. Every name is checked against this book, so the model cannot invent people, categories or accounts. */
export function readAiFields(reply: string, ctx: VoiceContext): AiFields {
  let value: unknown;
  try {
    value = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
  } catch {
    return none;
  }
  if (typeof value !== 'object' || value === null) return none;
  const fields = value as Record<string, unknown>;
  const text = (key: string) => (typeof fields[key] === 'string' ? plainName(fields[key] as string) : '');
  const rawAmount = typeof fields.amount === 'number' && Number.isFinite(fields.amount) && fields.amount > 0 ? Math.round(fields.amount * 100) : null;
  const amount = rawAmount !== null && rawAmount <= 10_000_000_00 ? rawAmount : null;
  const description = text('description') ? capitalize(text('description').replace(/\d+/g, '').replace(/\s+/g, ' ').trim()) : null;
  const payerId = text('payer') ? ctx.members.find((member) => plainName(member.name) === text('payer'))?.id ?? null : null;
  const categoryId = text('category') ? ctx.categories.find((category) => plainName(category.name) === text('category'))?.id ?? null : null;
  const accountId = text('account') ? ctx.accounts.find((account) => plainName(account.name) === text('account'))?.id ?? null : null;
  const date = typeof fields.date === 'string' && isValidIsoDate(fields.date) ? fields.date : null;
  return { amountPaise: amount, description, payerPersonId: payerId, categoryId, accountId, date };
}

/** Asks the on-device model about one sentence. Any failure returns null, so the rules take over unchanged. */
export async function aiParseExpense(generate: Generate, transcript: string, ctx: VoiceContext): Promise<ExpenseDraft | null> {
  try {
    const reply = await generate({ system: AI_EXTRACT_SYSTEM, user: aiPrompt(transcript, ctx), maxTokens: 120, grammar: aiGrammar(ctx) });
    const fields = readAiFields(reply, ctx);
    if (fields.amountPaise === null) return null;
    return {
      amountPaise: fields.amountPaise,
      description: fields.description ?? null,
      accountId: fields.accountId,
      categoryId: fields.categoryId,
      payerPersonId: fields.payerPersonId,
      date: fields.date ?? null,
      rawText: transcript,
    };
  } catch {
    return null;
  }
}
