import { describe, expect, it } from "bun:test";
import { capitalize, initials, normalizeWords } from '../text';

describe('text utils', () => {
  it('lower-cases and splits on anything that is not a letter or digit', () => {
    expect(normalizeWords('Two hundred, RUPEES! ₹250')).toEqual(['two', 'hundred', 'rupees', '250']);
  });
  it('capitalises only the first letter', () => {
    expect(capitalize('groceries run')).toBe('Groceries run');
    expect(capitalize('')).toBe('');
  });
  it('takes the initials of the first two words', () => {
    expect(initials('Rahul Dravid')).toBe('RD');
    expect(initials('  ')).toBe('?');
  });
});
