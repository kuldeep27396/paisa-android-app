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

/**
 * Asks the model to say the facts more naturally. The plain sentence is used instead whenever the model
 * fails, says nothing, runs long or mentions a number the app did not work out.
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
    if (!text || wordCount(text) > input.maxWords || !numbersGrounded(text, input.facts)) return fallback;
    return { text, aiPhrased: true };
  } catch {
    return fallback;
  }
}
