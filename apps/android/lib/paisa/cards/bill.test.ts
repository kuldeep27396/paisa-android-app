import { describe, expect, test } from 'bun:test';

import { writeBackup } from '../backup/backup';
import { hasBookRecords } from '../books';
import { emptyDb } from '../db';
import {
  CARD_BILL_SYNC_UI_ENABLED,
  deleteBillReview,
  formatStatementSummary,
  liveBillReviews,
  parseStatementPages,
  saveBillReview,
  summarizeStatementFacts,
  type CardBillReview,
} from './bill';

const SAMPLE_STATEMENT = `
Statement Period: December 2026
Total Amount Due: ₹12,400.00
Minimum Amount Due: ₹620.00
Payment Due Date: 15 January 2027
Fees & Charges: ₹0.00
Finance Charges: ₹150.00
Purchases: 99,999.00
`;

describe('on-device credit card statement review', () => {
  test('keeps bill-summary auto-sync UI disabled in the first PDF APK', () => {
    expect(CARD_BILL_SYNC_UI_ENABLED).toBe(false);
  });

  test('extracts exact totals, minimum, due date, zero fees and interest without inferring from purchases', () => {
    const parsed = parseStatementPages([SAMPLE_STATEMENT]);
    expect(parsed.totalDueMinor).toBe(1_240_000);
    expect(parsed.minimumDueMinor).toBe(62_000);
    expect(parsed.dueDate).toBe('2027-01-15');
    expect(parsed.feesMinor).toBe(0);
    expect(parsed.interestMinor).toBe(15_000);
    expect(parsed.period).toBe('2026-12');
    expect(parsed.conflicts).toEqual([]);
    expect(parsed.incomplete).toBe(false);
    expect(parsed.sourceHints.totalDue).toBe(1);
  });

  test('reads multi-line Indian issuer labels and detects cross-page conflicts', () => {
    const page1 = `
Statement Date: 2026-12-20
Total Dues
₹18,500.50
Min. Payment Due
Rs. 925.00
Payment Due Date
09/01/2027
Late Payment Fee
₹0.00
Interest Charges
₹210.00
`;
    const page2 = `
Total Payment Due: ₹19,000.00
`;
    const parsed = parseStatementPages([page1, page2]);
    expect(parsed.period).toBe('2026-12');
    expect(parsed.totalDueMinor).toBe(1_850_050);
    expect(parsed.minimumDueMinor).toBe(92_500);
    expect(parsed.dueDate).toBe('2027-01-09');
    expect(parsed.feesMinor).toBe(0);
    expect(parsed.interestMinor).toBe(21_000);
    expect(parsed.sourceHints.totalDue).toBe(1);
    expect(parsed.sourceHints.dueDate).toBe(1);
    expect(parsed.conflicts).toContain('totalDue');
  });

  test('flags missing total due and never substitutes minimum due or purchases', () => {
    const parsed = parseStatementPages(['Purchases: 5000.00\nMinimum Amount Due: ₹250.00\nDue Date: 2027-01-15']);
    expect(parsed.totalDueMinor).toBeNull();
    expect(parsed.minimumDueMinor).toBe(25_000);
    expect(parsed.incomplete).toBe(true);
  });

  test('saves only structured fields separately from expenses, requires explicit replace with local sync off, and excludes from backups', async () => {
    const base = emptyDb('user-a');
    const review: CardBillReview = {
      id: 'rev-1',
      cardId: 'hdfc-regalia-gold',
      period: '2026-12',
      currency: 'INR',
      totalDueMinor: 1_240_000,
      minimumDueMinor: 62_000,
      dueDate: '2027-01-15',
      feesMinor: 0,
      interestMinor: 0,
      reviewedAt: '2026-12-25T10:00:00.000Z',
      updatedAt: '2026-12-25T10:00:00.000Z',
      deletedAt: null,
    };

    const saved = saveBillReview(base, review);
    expect(saved.status).toBe('saved');
    expect(hasBookRecords(saved.db)).toBe(true);
    expect(saved.db.expenses).toEqual([]);
    expect(saved.db.settlements).toEqual([]);

    const stored = liveBillReviews(saved.db)[0];
    expect(Object.keys(stored).sort()).toEqual([
      'cardId',
      'currency',
      'deletedAt',
      'dueDate',
      'feesMinor',
      'id',
      'interestMinor',
      'minimumDueMinor',
      'period',
      'reviewedAt',
      'totalDueMinor',
      'updatedAt',
    ]);

    // Same card and period requires explicit replacement even with sync off.
    const dup = saveBillReview(saved.db, { ...review, id: 'rev-2', totalDueMinor: 1_300_000 });
    expect(dup.status).toBe('duplicate');
    expect(liveBillReviews(dup.db)[0].totalDueMinor).toBe(1_240_000);

    const replaced = saveBillReview(saved.db, { ...review, id: 'rev-2', totalDueMinor: 1_300_000 }, { replaceExisting: true });
    expect(replaced.status).toBe('saved');
    expect(liveBillReviews(replaced.db)).toHaveLength(1);
    expect(liveBillReviews(replaced.db)[0].totalDueMinor).toBe(1_300_000);

    // Backups exclude bill review history and sync opt-in flag by default.
    const json = await writeBackup(
      { ...replaced.db, settings: { ...replaced.db.settings, cardBillSyncEnabled: true } },
      { exportedAt: '2026-12-25T10:00:00.000Z', randomBytes: (n) => new Uint8Array(n) },
    );
    const parsedBackup = JSON.parse(json) as { data: Record<string, unknown> };
    expect(parsedBackup.data.cardBillReviews).toBeUndefined();
    expect((parsedBackup.data.settings as Record<string, unknown>).cardBillSyncEnabled).toBeUndefined();

    // Summary falls back to labeled facts if model invents a number.
    const summarized = await summarizeStatementFacts(async () => 'Total due is ₹99,999.00', review);
    expect(summarized.aiPhrased).toBe(false);
    expect(summarized.text).toBe(formatStatementSummary(review));

    const deleted = deleteBillReview(replaced.db, 'rev-2');
    expect(liveBillReviews(deleted)).toEqual([]);
  });
});
