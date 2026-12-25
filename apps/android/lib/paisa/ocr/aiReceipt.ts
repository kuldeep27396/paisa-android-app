import { plainName } from '@/lib/paisa/ai/extract';
import type { Generate } from '@/lib/paisa/ai/guard';
import { isValidIsoDate } from '@/lib/paisa/utils/date';
import { capitalize } from '@/lib/paisa/utils/text';
import type { ReceiptOcrReading } from './parse';

export interface ReceiptAiFields {
  title: string | null;
  category: string | null;
  date: string | null;
}

const EMPTY: ReceiptAiFields = { title: null, category: null, date: null };

export function receiptGrammar(categories: readonly string[]): string {
  const allowed = ['"null"', ...categories.map(plainName).filter(Boolean).map((name) => `"\\"${name}\\""`)].join(' | ');
  return [
    'root ::= "{" ws "\\"title\\":" ws title "," ws "\\"category\\":" ws category "," ws "\\"date\\":" ws date ws "}"',
    'ws ::= [ ]?',
    'title ::= "null" | "\\"" [a-z0-9 ,.\'&-]{0,60} "\\""',
    `category ::= "null" | ${allowed}`,
    'date ::= "null" | "\\"" [0-9]{4} "-" [0-1] [0-9] "-" [0-3] [0-9] "\\""',
  ].join('\n');
}

const SYSTEM = [
  'You clean OCR text from an Indian shop or restaurant receipt.',
  'Reply with JSON only: {"title","category","date"}.',
  'title: short merchant name in lowercase, or null.',
  'category: one of the allowed categories, or null.',
  'date: YYYY-MM-DD if printed, or null.',
  'Never invent numbers or amounts.',
  '/no_think',
].join('\n');

export function readReceiptAiFields(reply: string, categories: readonly string[]): ReceiptAiFields {
  let value: unknown;
  try {
    value = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1));
  } catch {
    return EMPTY;
  }
  if (typeof value !== 'object' || value === null) return EMPTY;
  const fields = value as Record<string, unknown>;
  const rawTitle = typeof fields.title === 'string' ? plainName(fields.title).trim() : '';
  const rawCategory = typeof fields.category === 'string' ? plainName(fields.category) : '';
  const matchedCategory = rawCategory ? categories.find((cat) => plainName(cat) === rawCategory) ?? null : null;
  const date = typeof fields.date === 'string' && isValidIsoDate(fields.date) ? fields.date : null;
  return {
    title: rawTitle ? capitalize(rawTitle) : null,
    category: matchedCategory,
    date,
  };
}

/**
 * Uses the optional on-device text model to fill ONLY what the OCR rules left empty.
 * Never overrides amounts or dates already extracted by rules.
 */
export async function refineReceiptOcr(
  generate: Generate,
  ocrText: string,
  rules: ReceiptOcrReading,
  categories: readonly string[],
): Promise<ReceiptOcrReading> {
  if (rules.title && rules.categoryHint && rules.date) return rules;
  const clipped = ocrText.slice(0, 1200);
  try {
    const reply = await generate({
      system: SYSTEM,
      user: `Allowed categories: ${categories.map(plainName).join(', ')}\nReceipt text:\n${clipped}`,
      maxTokens: 96,
      grammar: receiptGrammar(categories),
    });
    const ai = readReceiptAiFields(reply, categories);
    return {
      title: rules.title ?? ai.title,
      amountPaise: rules.amountPaise,
      date: rules.date ?? ai.date,
      categoryHint: rules.categoryHint ?? ai.category,
    };
  } catch {
    return rules;
  }
}
