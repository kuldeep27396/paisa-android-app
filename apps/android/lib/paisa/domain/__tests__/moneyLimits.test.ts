import { describe, expect, test } from 'bun:test';
import { MAX_PAISE, isValidAmountMinor, isValidShareMinor, parseToPaise } from '../money';
import { computeShares } from '../splits';

describe('shared minor-unit amount limits', () => {
  test('accepts int32 boundaries and exact cap, rejects zero/negative/fractions/over-cap', () => {
    expect(MAX_PAISE).toBe(10_000_000_000_000);
    for (const valid of [1, 2_147_483_647, 2_147_483_648, MAX_PAISE]) {
      expect(isValidAmountMinor(valid)).toBe(true);
      expect(isValidShareMinor(valid)).toBe(true);
    }
    expect(isValidAmountMinor(0)).toBe(false);
    expect(isValidShareMinor(0)).toBe(true);
    for (const bad of [-1, 1.5, NaN, Infinity, true, '100', MAX_PAISE + 1]) {
      expect(isValidAmountMinor(bad)).toBe(false);
      expect(isValidShareMinor(bad)).toBe(false);
    }
    expect(parseToPaise('100000000000.00')).toBe(MAX_PAISE);
    expect(() => parseToPaise('100000000000.01')).toThrow('Amount is too large');
  });

  test('splits enforce MAX_PAISE consistently', () => {
    expect(computeShares(2_147_483_648, { type: 'equal', values: { a: 1, b: 1 } })).toEqual({
      a: 1_073_741_824,
      b: 1_073_741_824,
    });
    expect(() => computeShares(MAX_PAISE + 1, { type: 'equal', values: { a: 1 } })).toThrow();
    expect(() => computeShares(100, { type: 'exact', values: { a: MAX_PAISE + 1 } })).toThrow();
  });
});
