import { describe, expect, it } from "bun:test";
import { CURRENCIES, INR, MoneyError, formatPaise, groupDigits, paiseToInputValue, parseToPaise } from '../money';

describe('parseToPaise', () => {
  it.each([
    ['250', 25000],
    ['250.5', 25050],
    ['2,500.50', 250050],
    ['₹1,999', 199900],
    ['.5', 50],
    ['250.', 25000],
    ['0', 0],
    ['  42  ', 4200],
  ])('parses "%s" to %d paise', (input, expected) => {
    expect(parseToPaise(input)).toBe(expected);
  });

  it.each(['', '.', 'abc', '1.234', '-5', '200000000000'])('rejects "%s"', (input) => {
    expect(() => parseToPaise(input)).toThrow(MoneyError);
  });
});

describe('paiseToInputValue', () => {
  it('is the inverse of parseToPaise', () => {
    expect(paiseToInputValue(25050)).toBe('250.50');
    expect(parseToPaise(paiseToInputValue(199900))).toBe(199900);
  });
});

describe('groupDigits', () => {
  it('groups Indian style in lakhs and crores', () => {
    expect(groupDigits('1234567', 'indian')).toBe('12,34,567');
    expect(groupDigits('123456789', 'indian')).toBe('12,34,56,789');
    expect(groupDigits('999', 'indian')).toBe('999');
  });
  it('groups western style in thousands', () => {
    expect(groupDigits('1234567', 'western')).toBe('1,234,567');
  });
});

describe('formatPaise', () => {
  it('formats with the symbol and two decimals', () => {
    expect(formatPaise(25050)).toBe('₹250.50');
    expect(formatPaise(1234567890)).toBe('₹1,23,45,678.90');
  });
  it('uses a true minus sign for negative amounts', () => {
    expect(formatPaise(-42000)).toBe('−₹420.00');
  });
  it('honours the currency and symbol options', () => {
    const usd = CURRENCIES.find((c) => c.code === 'USD') ?? INR;
    expect(formatPaise(1234567, usd)).toBe('$12,345.67');
    expect(formatPaise(250, INR, { showSymbol: false })).toBe('2.50');
  });
  it('rounds stray fractions', () => {
    expect(formatPaise(250.4)).toBe('₹2.50');
  });
});
