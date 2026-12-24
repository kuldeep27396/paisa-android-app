import { describe, expect, it } from "bun:test";
import { SplitError, allocateByWeights, computeShares, defaultSplitValues } from '../splits';

describe('allocateByWeights', () => {
  it('splits 100 paise three ways and gives the extra paise to the first', () => {
    expect(allocateByWeights(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });
  it('gives leftover paise to the largest remainders', () => {
    expect(allocateByWeights(101, [1, 1, 1])).toEqual([34, 34, 33]);
  });
  it('keeps zero-weight entries at zero', () => {
    expect(allocateByWeights(999, [1, 0, 2])).toEqual([333, 0, 666]);
  });
  it('always sums exactly to the total', () => {
    for (let total = 1; total < 400; total++) {
      for (const weights of [[1, 1, 1], [2, 3, 5, 7], [1, 0, 1, 0, 1]]) {
        const parts = allocateByWeights(total, weights);
        expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
        expect(parts.every((p) => p >= 0 && Number.isInteger(p))).toBe(true);
      }
    }
  });
  it('throws when nobody participates', () => {
    expect(() => allocateByWeights(100, [0, 0])).toThrow(SplitError);
  });
});

describe('computeShares', () => {
  it('equal split across three people', () => {
    expect(computeShares(10000, { type: 'equal', values: { a: 1, b: 1, c: 1 } })).toEqual({ a: 3334, b: 3333, c: 3333 });
  });
  it('omits people who are excluded', () => {
    expect(computeShares(1000, { type: 'equal', values: { a: 1, b: 0 } })).toEqual({ a: 1000 });
  });
  it('lets the payer carry the whole expense', () => {
    expect(computeShares(1000, { type: 'equal', values: { a: 1, b: 0, c: 0 } })).toEqual({ a: 1000 });
  });
  it('exact split must add up to the total', () => {
    expect(() => computeShares(1000, { type: 'exact', values: { a: 600, b: 300 } })).toThrow(/add up to/);
    expect(computeShares(1000, { type: 'exact', values: { a: 600, b: 400 } })).toEqual({ a: 600, b: 400 });
  });
  it('percent split tolerates rounding and allocates the difference', () => {
    expect(computeShares(10000, { type: 'percent', values: { a: 33.33, b: 33.33, c: 33.34 } })).toEqual({ a: 3333, b: 3333, c: 3334 });
  });
  it('percent split rejects totals far from 100', () => {
    expect(() => computeShares(1000, { type: 'percent', values: { a: 50, b: 40 } })).toThrow(SplitError);
  });
  it('shares split by weight', () => {
    expect(computeShares(1000, { type: 'shares', values: { a: 2, b: 1 } })).toEqual({ a: 667, b: 333 });
  });
  it.each([0, -5, 12.5])('rejects the invalid total %d', (total) => {
    expect(() => computeShares(total, { type: 'equal', values: { a: 1 } })).toThrow(SplitError);
  });
  it('rejects negative shares and non-numeric values', () => {
    expect(() => computeShares(1000, { type: 'shares', values: { a: -1, b: 1 } })).toThrow(SplitError);
    expect(() => computeShares(1000, { type: 'shares', values: { a: Number.NaN } })).toThrow(SplitError);
  });
});

describe('defaultSplitValues', () => {
  it('gives sensible starting values per split type', () => {
    expect(defaultSplitValues('equal', ['a', 'b'])).toEqual({ a: 1, b: 1 });
    expect(defaultSplitValues('percent', ['a', 'b'])).toEqual({ a: 50, b: 50 });
    expect(defaultSplitValues('shares', ['a', 'b'])).toEqual({ a: 1, b: 1 });
    expect(defaultSplitValues('exact', ['a', 'b'])).toEqual({ a: 0, b: 0 });
  });
});
