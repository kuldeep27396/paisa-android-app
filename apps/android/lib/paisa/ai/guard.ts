const numbersIn = (text: string): string[] =>
  (text.replace(/[,₹$€£]/g, '').match(/\d+(?:\.\d+)?/g) ?? []).map((token) => String(Number(token)));

/**
 * True only when every number in `text` is one of the numbers in `facts` (commas and currency signs ignored,
 * 250.00 equal to 250). The app works out the facts; the model may only repeat them.
 */
export function numbersGrounded(text: string, facts: readonly string[]): boolean {
  const known = new Set(numbersIn(facts.join(' | ')));
  return numbersIn(text).every((token) => known.has(token));
}

export interface GenerateOptions {
  system: string;
  user: string;
  maxTokens: number;
  /** GBNF grammar the whole reply must follow. */
  grammar?: string;
}
export type Generate = (options: GenerateOptions) => Promise<string>;

const PHRASE_SYSTEM =
  'You rewrite facts as one or two friendly sentences. Use only numbers that appear in the facts. Do not add advice or anything that is not in the facts. /no_think';

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

const INCREASE_WORDS = /\b(increased|increase|rose|risen|higher|more than|up by|grew)\b/i;
const DECREASE_WORDS = /\b(decreased|decrease|dropped|fell|lower|less than|down by|reduced)\b/i;
const CURRENCY_MARKERS: readonly [string, RegExp][] = [
  ['INR', /(?:₹|\bINR\b|\bRs\.?\b)/i],
  ['USD', /(?:\$|\bUSD\b)/i],
  ['EUR', /(?:€|\bEUR\b)/i],
  ['GBP', /(?:£|\bGBP\b)/i],
];

/**
 * Checks that generated prose preserves trend direction and currency symbols found in `facts`.
 * Prevents a model from rewriting "spending increased by 12%" as "decreased by 12%" or swapping ₹ for $.
 */
export function semanticsPreserved(text: string, facts: readonly string[]): boolean {
  const joined = facts.join(' | ');
  const factUp = INCREASE_WORDS.test(joined);
  const factDown = DECREASE_WORDS.test(joined);
  const textUp = INCREASE_WORDS.test(text);
  const textDown = DECREASE_WORDS.test(text);
  if (factUp && !factDown && textDown) return false;
  if (factDown && !factUp && textUp) return false;
  if (!factUp && !factDown && (textUp || textDown)) return false;

  const factCurrencies = new Set(CURRENCY_MARKERS.filter(([, re]) => re.test(joined)).map(([code]) => code));
  for (const [code, re] of CURRENCY_MARKERS) {
    if (re.test(text) && !factCurrencies.has(code)) return false;
  }
  return true;
}

/**
 * Asks the model to say the facts more naturally. The plain sentence is used instead whenever the model
 * fails, says nothing, runs long, flips direction/currency, or mentions a number the app did not work out.
 */
export async function phraseFacts(
  generate: Generate,
  input: { facts: readonly string[]; plain: string; maxWords: number; question?: string },
): Promise<{ text: string; aiPhrased: boolean }> {
  const fallback = { text: input.plain, aiPhrased: false };
  try {
    const user = `${input.question ? `Question: ${input.question}\n` : ''}Facts:\n${input.facts.map((fact) => `- ${fact}`).join('\n')}\nWrite at most ${input.maxWords} words.`;
    const raw = await generate({ system: PHRASE_SYSTEM, user, maxTokens: input.maxWords * 3 });
    const text = raw.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/\s+/g, ' ').trim();
    if (!text || wordCount(text) > input.maxWords || !numbersGrounded(text, input.facts) || !semanticsPreserved(text, input.facts)) {
      return fallback;
    }
    return { text, aiPhrased: true };
  } catch {
    return fallback;
  }
}
