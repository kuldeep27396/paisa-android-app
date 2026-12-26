import { describe, expect, test } from 'bun:test';

import { readReceiptAiFields, refineReceiptOcr } from '../aiReceipt';
import { parseReceiptOcrText, parseUpiOcrText } from '../parse';

describe('parseUpiOcrText', () => {
  test('reads GPay confirmation screenshot text', () => {
    const text = `
      Paid to Rohan Verma
      ₹1,250.50
      Completed
      UPI transaction ID
      412345678901
      To: rohan@okhdfcbank
    `;
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 125050,
      utr: '412345678901',
    });
  });

  test('reads PhonePe / Paytm UTR labels', () => {
    const text = 'Transaction Successful\nRs. 450\nUTR: 501928374655\nPaid to Chai Point';
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 45000,
      utr: '501928374655',
    });
  });

  test('fixes OCR letter-for-digit confusion and spaces inside UTR', () => {
    const text = 'UPI Ref No: 4123 4S67 89O1\nPaid ₹800/-\n+91 9876543210';
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 80000,
      utr: '412345678901',
    });
  });

  test('reads BHIM / bank RRN label', () => {
    const text = 'IMPS/UPI Ref\nRRN: 610293847561\nA/c XXXX1234\nAmount INR 2,340.00';
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 234000,
      utr: '610293847561',
    });
  });

  test('reads standalone amount when OCR drops the rupee symbol', () => {
    const text = 'Paid to Rohan\n1,250\nCompleted\nUPI Ref 412345678901';
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 125000,
      utr: '412345678901',
    });
  });

  test('ignores numbers that are not 12 digits', () => {
    const text = 'Ref No: 12345678901234\n₹200';
    expect(parseUpiOcrText(text)).toEqual({
      amountPaise: 20000,
      utr: null,
    });
  });

  test('returns nulls on empty text', () => {
    expect(parseUpiOcrText('   ')).toEqual({ amountPaise: null, utr: null });
  });
});

describe('parseReceiptOcrText', () => {
  test('prefers Grand Total over Subtotal and skips tax invoice header', () => {
    const text = `
      TAX INVOICE
      GSTIN: 29ABCDE1234F1Z5
      Third Wave Coffee
      12th Main Road, Indiranagar, Bangalore 560038
      Date: 25/12/2026
      Cappuccino        220.00
      Croissant         180.00
      Sub Total         400.00
      CGST 2.5%          10.00
      SGST 2.5%          10.00
      Grand Total       ₹420.00
    `;
    expect(parseReceiptOcrText(text)).toEqual({
      title: 'Third Wave Coffee',
      amountPaise: 42000,
      date: '2026-12-25',
      categoryHint: 'Food & Drink',
    });
  });

  test('reads multiline thermal receipt total and ignores cash tendered / change', () => {
    const text = `
      *** D-Mart ***
      Plot 14, Sector 21, Mumbai 400001
      25.12.2026
      Rice 5kg          320.00
      Milk              65.00
      Round Off         -0.20
      Net Payable
      ₹385/-
      Cash Tendered     500.00
      Change Due        115.00
    `;
    expect(parseReceiptOcrText(text)).toEqual({
      title: 'D-Mart',
      amountPaise: 38500,
      date: '2026-12-25',
      categoryHint: 'Groceries',
    });
  });

  test('reads named month date (both DD MMM YYYY and MMM DD, YYYY)', () => {
    const dmy = 'Reliance Fresh\n14 Nov 2026\nNet Payable 105.00';
    expect(parseReceiptOcrText(dmy).date).toBe('2026-11-14');
    const mdy = 'Starbucks\nDec 25, 2026\nTotal 340.00';
    expect(parseReceiptOcrText(mdy)).toEqual({
      title: 'Starbucks',
      amountPaise: 34000,
      date: '2026-12-25',
      categoryHint: 'Food & Drink',
    });
  });

  test('handles OCR spaces around decimal point and comma decimals', () => {
    const text = 'Udupi Upahar\nTotal Rs. 1,245 . 50';
    expect(parseReceiptOcrText(text).amountPaise).toBe(124550);
    const comma = 'Chai Point\nGrand Total 180,50';
    expect(parseReceiptOcrText(comma).amountPaise).toBe(18050);
  });

  test('keeps Total (incl. GST) and Card Paid lines instead of excluding them', () => {
    const gstBill = 'Cafe Goodluck\nSub Total 400.00\nCGST 10.00\nTotal (incl. GST): ₹420.00';
    expect(parseReceiptOcrText(gstBill).amountPaise).toBe(42000);
    const cardPaid = 'Local Bakery\nCard Paid ₹315.50';
    expect(parseReceiptOcrText(cardPaid).amountPaise).toBe(31550);
  });

  test('falls back to largest decimal amount on non-excluded line when total label is missing', () => {
    const text = 'Apollo Pharmacy\nParacetamol 32.50\nBandage 180.00\nCash Tendered 500.00\nThanks';
    const reading = parseReceiptOcrText(text);
    expect(reading.title).toBe('Apollo Pharmacy');
    expect(reading.amountPaise).toBe(18000);
    expect(reading.categoryHint).toBe('Health');
  });

  test('drops invalid dates and out-of-range years', () => {
    expect(parseReceiptOcrText('Local Shop\nDate: 31/02/2026\nTotal: 50').date).toBeNull();
    expect(parseReceiptOcrText('Local Shop\nDate: 01/01/1999\nTotal: 50').date).toBeNull();
  });
});

describe('refineReceiptOcr', () => {
  const categories = ['Food & Drink', 'Groceries', 'Transport'];

  test('rejects invented categories and invalid dates', () => {
    const parsed = readReceiptAiFields('{"title":"cafe mocha","category":"Spaceflight","date":"2026-13-45"}', categories);
    expect(parsed).toEqual({ title: 'Cafe mocha', category: null, date: null });
  });

  test('fills only missing fields and never overrides amount or rule date', async () => {
    const rules = { title: null, amountPaise: 42000, date: '2026-12-25', categoryHint: null };
    const result = await refineReceiptOcr(
      async () => '{"title":"third wave coffee","category":"food & drink","date":"2025-01-01"}',
      'some ocr text',
      rules,
      categories,
    );
    expect(result).toEqual({
      title: 'Third wave coffee',
      amountPaise: 42000,
      date: '2026-12-25',
      categoryHint: 'Food & Drink',
    });
  });

  test('returns rules unchanged when model throws', async () => {
    const rules = { title: null, amountPaise: 10000, date: null, categoryHint: null };
    const result = await refineReceiptOcr(async () => { throw new Error('boom'); }, 'raw', rules, categories);
    expect(result).toEqual(rules);
  });

  test('Task 6 edge cases: dates, colons, net payable ranking, inclusive GST, merchant category, UTR context, AI year range', () => {
    expect(parseReceiptOcrText('Date: 25.12.2026').amountPaise).toBeNull();
    expect(parseReceiptOcrText('Tea 50.00\nGrand Total:120').amountPaise).toBe(12000);
    expect(parseReceiptOcrText('Bill Amount 1200\nDiscount 200\nNet Payable 1000').amountPaise).toBe(100000);
    expect(parseReceiptOcrText('Total (Including GST) ₹420.00').amountPaise).toBe(42000);
    expect(parseReceiptOcrText('Starbucks\nCoffee with milk 340.00\nTotal 340.00').categoryHint).toBe('Food & Drink');
    expect(parseUpiOcrText('Account number 123456789012').utr).toBeNull();
    expect(parseUpiOcrText('Amount ₹800 UPI Ref 412345678901')).toEqual({
      amountPaise: 80000,
      utr: '412345678901',
    });
    expect(readReceiptAiFields('{"date":"1999-01-01"}', []).date).toBeNull();
  });

  test('normalizes OCR lookalike O/o/I/l digits inside amounts so ₹29O reads as ₹290 without touching words', () => {
    expect(parseReceiptOcrText('Cafe Bliss\nTotal ₹29O').amountPaise).toBe(29000);
    expect(parseReceiptOcrText('Cafe Bliss\nGrand Total Rs. 29o.00').amountPaise).toBe(29000);
    expect(parseReceiptOcrText('Cafe Bliss\nNet Payable 29O/-').amountPaise).toBe(29000);
    expect(parseReceiptOcrText('Cafe Bliss\nGrand Total 290.').amountPaise).toBe(29000);
    expect(parseReceiptOcrText('Local Shop\nTotal ₹1OO').amountPaise).toBe(10000);
    expect(parseReceiptOcrText('Local Shop\nGrand Total Rs. 290 Only').amountPaise).toBe(29000);
    expect(parseReceiptOcrText('Local Shop\nTotal Oil').amountPaise).toBeNull();
    expect(parseUpiOcrText('Paid ₹29O\nUPI Ref 412345678901')).toEqual({
      amountPaise: 29000,
      utr: '412345678901',
    });
  });
});
