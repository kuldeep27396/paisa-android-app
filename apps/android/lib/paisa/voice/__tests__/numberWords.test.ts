import { describe, expect, it } from "bun:test";
import { parseNumberPhrase } from '../numberWords';

const parse = (text: string) => parseNumberPhrase(text.split(' '), 0);

describe('parseNumberPhrase', () => {
  it.each([
    ['two hundred and fifty', 250],
    ['two hundred fifty', 250],
    ['do sau pachas', 250],
    ['ek hazaar', 1000],
    ['paanch sau', 500],
    ['two fifty', 250],
    ['three seventy five', 375],
    ['twenty five', 25],
    ['nine ninety nine', 999],
    ['two five zero', 250],
    ['one two three', 123],
    ['two hundred and five', 205],
    ['one lakh twenty thousand', 120000],
    ['two crore', 20000000],
    ['250', 250],
    ['2,500.50', 2500.5],
    ['250.5', 250.5],
  ])('parses "%s" as %s', (text, value) => {
    expect(parse(text)).toEqual({ value, nextIndex: text.split(' ').length });
  });

  it('multiplies a literal by a following k', () => {
    expect(parseNumberPhrase(['2.5', 'k'], 0)).toEqual({ value: 2500, nextIndex: 2 });
    expect(parseNumberPhrase(['5', 'k'], 0)).toEqual({ value: 5000, nextIndex: 2 });
    expect(parseNumberPhrase(['do', 'k'], 0)).toEqual({ value: 2000, nextIndex: 2 });
  });

  it('stops at the first word that is not part of the number, and can start anywhere', () => {
    expect(parseNumberPhrase(['do', 'sau', 'rupees', 'petrol'], 0)).toEqual({ value: 200, nextIndex: 2 });
    expect(parseNumberPhrase(['petrol', 'two', 'fifty'], 1)).toEqual({ value: 250, nextIndex: 3 });
  });

  it('returns null for words that are not numbers, and never reads the verb "do" as 2', () => {
    expect(parse('petrol')).toBeNull();
    expect(parse('do the thing')).toBeNull();
    expect(parseNumberPhrase([], 0)).toBeNull();
  });
});
