export interface NumberPhrase {
  /** Rupees. A whole number, except for decimal literals such as "250.5". */
  value: number;
  /** Index of the first word after the phrase. */
  nextIndex: number;
}

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  shunya: 0, ek: 1, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9,
};

const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  das: 10, gyarah: 11, baarah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnees: 19,
};

const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  bees: 20, tees: 30, chalis: 40, chaalish: 40, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
};

/** "hundred" and "sau" stay inside the running number; the larger scales close a group. */
const SCALES: Record<string, number> = {
  hundred: 100, sau: 100,
  thousand: 1000, hazaar: 1000, hazar: 1000, k: 1000,
  lakh: 100_000, lac: 100_000,
  crore: 10_000_000,
};

/** "2,500.50" → 2500.5. A single separator followed by three digits reads as thousands: "2.500" → 2500. */
function parseLiteral(word: string): number | null {
  if (!/^\d+(?:[.,]\d+)*$/.test(word)) return null;
  const [whole = '0', ...rest] = word.replace(/,/g, '').split('.');
  if (rest.length === 0) return Number(whole);
  return rest.length === 1 && rest[0]?.length === 3
    ? Number(`${whole}${rest[0]}`)
    : Number(`${whole}.${rest.join('')}`);
}

function isNumberWord(word: string | undefined): boolean {
  return word !== undefined && (word in UNITS || word in TEENS || word in TENS || word in SCALES);
}

/**
 * Read one number starting at `words[start]`, or return null when no number starts there.
 *
 *   two hundred and fifty | do sau pachas | two fifty | three seventy five | twenty five
 *   two five zero (digit string) | 250 | 2,500.50 | 2.5 k
 *
 * "do" is the Hindi word for 2 only in front of a scale word ("do sau"), so the English verb
 * "do" is never read as an amount.
 */
export function parseNumberPhrase(words: readonly string[], start: number): NumberPhrase | null {
  const first = words[start];
  if (first === undefined) return null;

  // A numeric literal stands alone, except for a "k" suffix.
  const literal = parseLiteral(first);
  if (literal !== null) {
    const suffix = words[start + 1];
    const multiplier = suffix !== undefined && suffix in SCALES ? SCALES[suffix] ?? 1 : 1;
    return { value: literal * multiplier, nextIndex: multiplier === 1 ? start + 1 : start + 2 };
  }

  let total = 0;
  let current = 0;
  let digits = '';
  let lastKind: 'none' | 'unit' | 'tens' | 'scale' | 'digits' = 'none';
  let index = start;

  const takeDigits = () => {
    if (!digits) return;
    current = Number(digits);
    digits = '';
  };

  while (index < words.length) {
    const word = words[index] ?? '';
    const next = words[index + 1];
    const isDo = word === 'do' && next !== undefined && next in SCALES;

    if (isDo || word in UNITS) {
      const value = isDo ? 2 : UNITS[word] ?? 0;
      if (lastKind === 'unit' || lastKind === 'digits') {
        // Two or more unit digits in a row are read as digits: "two five zero" = 250.
        digits = `${digits || current}${value}`;
        lastKind = 'digits';
      } else {
        current += value;
        lastKind = 'unit';
      }
    } else if (word in TEENS || word in TENS) {
      const value = TEENS[word] ?? TENS[word] ?? 0;
      takeDigits();
      // A unit followed by a tens word is hundreds: "two fifty" = 250, "three seventy five" = 375.
      current = lastKind === 'unit' ? current * 100 + value : current + value;
      lastKind = 'tens';
    } else if (word in SCALES) {
      const scale = SCALES[word] ?? 1;
      takeDigits();
      current = (current || 1) * scale;
      if (scale >= 1000) {
        total += current;
        current = 0;
      }
      lastKind = 'scale';
    } else if (word === 'and' && lastKind !== 'none' && isNumberWord(next)) {
      index += 1;
      continue;
    } else {
      break;
    }
    index += 1;
  }

  if (lastKind === 'none') return null;
  return { value: total + (digits ? Number(digits) : current), nextIndex: index };
}
