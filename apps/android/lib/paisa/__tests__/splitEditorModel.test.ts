import { describe, expect, it } from "bun:test";
import { INR } from '@/lib/paisa/domain/money';
import { parseInputText, summariseSplit, toInputTexts } from '../splitEditorModel';

describe('splitEditorModel', () => {
  it('pre-fills exact amounts as rupee text and percentages as plain numbers', () => {
    expect(toInputTexts('exact', { a: 25050, b: 0 })).toEqual({ a: '250.50', b: '0.00' });
    expect(toInputTexts('percent', { a: 50, b: 50 })).toEqual({ a: '50', b: '50' });
  });

  it('parses exact text to paise and rejects more than two decimals or an empty field', () => {
    expect(parseInputText('exact', '2,500.5')).toBe(250050);
    expect(parseInputText('exact', '1.234')).toBeNull();
    expect(parseInputText('exact', '')).toBeNull();
  });

  it('treats an empty percent or share field as zero and words as invalid', () => {
    expect(parseInputText('percent', '')).toBe(0);
    expect(parseInputText('shares', 'abc')).toBeNull();
    expect(parseInputText('shares', '1.5')).toBe(1.5);
  });

  it('describes each split type for the summary line', () => {
    expect(summariseSplit(30000, { type: 'equal', values: { a: 1, b: 1, c: 0 } }, INR)).toBe('Split equally between 2 · ₹150.00 each');
    expect(summariseSplit(30000, { type: 'exact', values: { a: 10000, b: 15000 } }, INR)).toBe('Entered ₹250.00 of ₹300.00');
    expect(summariseSplit(30000, { type: 'percent', values: { a: 60, b: 40 } }, INR)).toBe('Adds up to 100%');
    expect(summariseSplit(30000, { type: 'shares', values: { a: 2, b: 1 } }, INR)).toBe('Each share is about ₹100.00');
  });

  it('says so when nobody is selected or no share is given', () => {
    expect(summariseSplit(30000, { type: 'equal', values: { a: 0, b: 0 } }, INR)).toBe('Select who this was for');
    expect(summariseSplit(30000, { type: 'shares', values: { a: 0, b: 0 } }, INR)).toBe('Enter at least one share');
  });
});
