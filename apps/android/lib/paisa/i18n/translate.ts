export type Lang = 'en' | 'hi';

export interface Dictionary {
  /** Whole lines, English to the other language. */
  exact: Record<string, string>;
  /** Lines with changing parts: "You owe {0}" matches "You owe Rohan"; the same {0} goes into the translation. */
  patterns: readonly (readonly [string, string])[];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function makeTranslator(dictionary: Dictionary): (text: string) => string {
  const compiled = dictionary.patterns.map(([from, to]) => ({
    regex: new RegExp(`^${escape(from).replace(/\\\{(\d)\\\}/g, '(?<p$1>.+?)')}$`, 's'),
    to,
  }));
  const cache = new Map<string, string>();
  const one = (text: string): string => {
    const exact = dictionary.exact[text];
    if (exact !== undefined) return exact;
    // A report date can be a placeholder inside a longer translated line.
    if (/^\d{1,2} [A-Z][a-z]{2}( \d{4})?$|^[A-Z][a-z]+ \d{4}$/.test(text)) {
      return text.replace(/[A-Za-z]+/, (month) => dictionary.exact[month] ?? month);
    }
    for (const { regex, to } of compiled) {
      const match = regex.exec(text);
      // A changing part may itself be a phrase the dictionary knows ("this month", a category).
      if (match) return to.replace(/\{(\d)\}/g, (_, n: string) => one(match.groups?.[`p${n}`] ?? ''));
    }
    return text;
  };
  return (text) => {
    const key = text.trim();
    if (!key) return text;
    let result = cache.get(key);
    if (result === undefined) {
      result = one(key);
      if (cache.size < 2000) cache.set(key, result);
    }
    return result;
  };
}
