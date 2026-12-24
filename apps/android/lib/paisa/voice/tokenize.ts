import { parseNumberPhrase } from './numberWords';

export type Token = { kind: 'num'; value: number; text: string } | { kind: 'word'; value: string };

const PIECE = /[0-9]+(?:[.,][0-9]+)*|[a-z]+/g;

/** Lower-case pieces: words, and numbers with their separators ("2,500.50"). */
export function splitTranscript(text: string): string[] {
  return text.toLowerCase().match(PIECE) ?? [];
}

/**
 * Words with every number phrase collapsed into one `num` token:
 * "do sau pachas rupees petrol" → [num 250] [rupees] [petrol].
 * `text` keeps the words the number came from, for display.
 */
export function tokenizeTranscript(text: string): Token[] {
  const pieces = splitTranscript(text);
  const tokens: Token[] = [];
  let index = 0;
  while (index < pieces.length) {
    const phrase = parseNumberPhrase(pieces, index);
    if (phrase) {
      tokens.push({ kind: 'num', value: phrase.value, text: pieces.slice(index, phrase.nextIndex).join(' ') });
      index = phrase.nextIndex;
    } else {
      tokens.push({ kind: 'word', value: pieces[index] ?? '' });
      index += 1;
    }
  }
  return tokens;
}
