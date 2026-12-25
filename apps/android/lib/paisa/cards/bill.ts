import type { Db } from '../db';
import { formatPaise, isValidAmountMinor, isValidShareMinor } from '../domain/money';
import { phraseFacts, type Generate } from '../ai/guard';
import { isValidIsoDate, nowIso } from '../utils/date';

/**
 * Private bill-summary sync stays hidden in the first PDF APK until bill history shares the
 * same pending push queue, recovery, deletion and multi-device tests as synced records.
 */
export const CARD_BILL_SYNC_UI_ENABLED = false;

/** Structured summary fields only. Never holds PDFs, paths, passwords, raw text or card numbers. */
export interface CardBillReview {
  id: string;
  cardId: string;
  /** Billing period formatted YYYY-MM. */
  period: string;
  currency: string;
  totalDueMinor: number | null;
  minimumDueMinor: number | null;
  dueDate: string | null;
  feesMinor: number | null;
  interestMinor: number | null;
  reviewedAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ParsedStatementDraft {
  period: string | null;
  currency: string;
  totalDueMinor: number | null;
  minimumDueMinor: number | null;
  dueDate: string | null;
  feesMinor: number | null;
  interestMinor: number | null;
  sourceHints: Partial<Record<'totalDue' | 'minimumDue' | 'dueDate' | 'fees' | 'interest', number>>;
  conflicts: string[];
  incomplete: boolean;
}

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

function parseMinor(raw: string): number | null {
  const cleaned = raw.replace(/[,₹\s]/g, '').replace(/^(?:Rs\.?|INR)/i, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!isValidShareMinor(minor)) return null;
  return minor;
}

function parseDateToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && isValidIsoDate(trimmed)) return trimmed;
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : null;
  }
  const named = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(\d{4})$/);
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    if (!month) return null;
    const candidate = `${named[3]}-${month}-${named[1].padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : null;
  }
  return null;
}

const AMOUNT_CAPTURE = '(?:₹|Rs\\.?|INR)?\\s*([\\d,]+(?:\\.\\d{1,2})?)';

/**
 * Extracts labeled statement totals from page texts on the device.
 * Never infers Total Due from purchases and never substitutes Minimum Due for Total Due.
 */
export function parseStatementPages(pages: readonly string[]): ParsedStatementDraft {
  let totalDueMinor: number | null = null;
  let minimumDueMinor: number | null = null;
  let dueDate: string | null = null;
  let feesMinor: number | null = null;
  let interestMinor: number | null = null;
  let period: string | null = null;
  const sourceHints: ParsedStatementDraft['sourceHints'] = {};
  const conflicts: string[] = [];

  const totalLabelRe = /(?:total\s+(?:amount\s+|payment\s+)?dues?|total\s+balance\s+due|new\s+balance|amount\s+payable)/i;
  const minLabelRe = /(?:minimum\s+(?:amount\s+|payment\s+)?dues?|min\.?\s+(?:amt\.?\s+|payment\s+)?dues?)/i;
  const dueLabelRe = /(?:payment\s+due\s+date|due\s+date)/i;
  const feeLabelRe = /(?:late\s+(?:payment\s+)?fee|annual\s+(?:membership\s+)?fee|fees?\s*(?:&|and)?\s*charges?|total\s+fees?)/i;
  const interestLabelRe = /(?:finance\s+charges?|interest\s+(?:charged|charges?|fees?))/i;

  const totalRe = new RegExp(`(?:total\\s+(?:amount\\s+|payment\\s+)?dues?|total\\s+balance\\s+due|new\\s+balance|amount\\s+payable)\\s*[:\\-]?\\s*${AMOUNT_CAPTURE}`, 'i');
  const minRe = new RegExp(`(?:minimum\\s+(?:amount\\s+|payment\\s+)?dues?|min\\.?\\s+(?:amt\\.?\\s+|payment\\s+)?dues?)\\s*[:\\-]?\\s*${AMOUNT_CAPTURE}`, 'i');
  const dueRe = /(?:payment\s+due\s+date|due\s+date)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2}\s+[A-Za-z]{3,9}[,\s]+\d{4})/i;
  const feeRe = new RegExp(`(?:late\\s+(?:payment\\s+)?fee|annual\\s+(?:membership\\s+)?fee|fees?\\s*(?:&|and)?\\s*charges?|total\\s+fees?)\\s*[:\\-]?\\s*${AMOUNT_CAPTURE}`, 'i');
  const interestRe = new RegExp(`(?:finance\\s+charges?|interest\\s+(?:charged|charges?|fees?))\\s*[:\\-]?\\s*${AMOUNT_CAPTURE}`, 'i');
  const periodRe = /(?:statement\s+period|billing\s+period|statement\s+date)\s*[:\-]?[^\n]{0,40}?(\d{4})-(\d{2})/i;
  const periodMonthRe = /(?:statement\s+period|billing\s+period|statement\s+date)\s*[:\-]?[^\n]{0,40}?\b([A-Za-z]{3,9})\s+(\d{4})\b/i;
  const standaloneAmountRe = new RegExp(`^\\s*${AMOUNT_CAPTURE}\\s*$`, 'i');
  const standaloneDateRe = /^\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2}\s+[A-Za-z]{3,9}[,\s]+\d{4})\s*$/;

  const recordAmount = (
    field: 'totalDue' | 'minimumDue' | 'fees' | 'interest',
    val: number,
    pageNum: number,
  ) => {
    const current = field === 'totalDue' ? totalDueMinor : field === 'minimumDue' ? minimumDueMinor : field === 'fees' ? feesMinor : interestMinor;
    if (current !== null && current !== val) {
      conflicts.push(field);
      return;
    }
    if (current === null) {
      if (field === 'totalDue') totalDueMinor = val;
      else if (field === 'minimumDue') minimumDueMinor = val;
      else if (field === 'fees') feesMinor = val;
      else interestMinor = val;
      sourceHints[field] = pageNum;
    }
  };

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const rawLines = pages[i].split(/\r?\n/);
    const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
    for (let j = 0; j < nonEmpty.length; j++) {
      const line = nonEmpty[j];
      const nextLine = j + 1 < nonEmpty.length ? nonEmpty[j + 1] : '';

      const mTotal = line.match(totalRe);
      if (mTotal) {
        const val = parseMinor(mTotal[1]);
        if (val !== null) recordAmount('totalDue', val, pageNum);
      } else if (totalLabelRe.test(line) && !minLabelRe.test(line) && nextLine) {
        const nextAmt = nextLine.match(standaloneAmountRe);
        const val = nextAmt ? parseMinor(nextAmt[1]) : null;
        if (val !== null) recordAmount('totalDue', val, pageNum);
      }

      const mMin = line.match(minRe);
      if (mMin) {
        const val = parseMinor(mMin[1]);
        if (val !== null) recordAmount('minimumDue', val, pageNum);
      } else if (minLabelRe.test(line) && nextLine) {
        const nextAmt = nextLine.match(standaloneAmountRe);
        const val = nextAmt ? parseMinor(nextAmt[1]) : null;
        if (val !== null) recordAmount('minimumDue', val, pageNum);
      }

      const mDue = line.match(dueRe);
      let dueToken = mDue ? mDue[1] : null;
      if (!dueToken && dueLabelRe.test(line) && nextLine) {
        const nextDate = nextLine.match(standaloneDateRe);
        dueToken = nextDate ? nextDate[1] : null;
      }
      if (dueToken) {
        const parsed = parseDateToken(dueToken);
        if (parsed) {
          if (dueDate !== null && dueDate !== parsed) conflicts.push('dueDate');
          else if (dueDate === null) {
            dueDate = parsed;
            sourceHints.dueDate = pageNum;
          }
        }
      }

      const mFee = line.match(feeRe);
      if (mFee) {
        const val = parseMinor(mFee[1]);
        if (val !== null) recordAmount('fees', val, pageNum);
      } else if (feeLabelRe.test(line) && nextLine) {
        const nextAmt = nextLine.match(standaloneAmountRe);
        const val = nextAmt ? parseMinor(nextAmt[1]) : null;
        if (val !== null) recordAmount('fees', val, pageNum);
      }

      const mInt = line.match(interestRe);
      if (mInt) {
        const val = parseMinor(mInt[1]);
        if (val !== null) recordAmount('interest', val, pageNum);
      } else if (interestLabelRe.test(line) && nextLine) {
        const nextAmt = nextLine.match(standaloneAmountRe);
        const val = nextAmt ? parseMinor(nextAmt[1]) : null;
        if (val !== null) recordAmount('interest', val, pageNum);
      }

      if (!period) {
        const pIso = line.match(periodRe);
        if (pIso) period = `${pIso[1]}-${pIso[2]}`;
        else {
          const pNamed = line.match(periodMonthRe);
          const month = pNamed ? MONTHS[pNamed[1].toLowerCase()] : undefined;
          if (pNamed && month) period = `${pNamed[2]}-${month}`;
        }
      }
    }
  }

  if (!period && dueDate) period = dueDate.slice(0, 7);
  const incomplete = totalDueMinor === null || dueDate === null;
  return {
    period,
    currency: 'INR',
    totalDueMinor,
    minimumDueMinor,
    dueDate,
    feesMinor,
    interestMinor,
    sourceHints,
    conflicts: [...new Set(conflicts)],
    incomplete,
  };
}

/** Deterministic labeled facts recreated strictly from structured fields (no raw text or identifiers). */
export function statementFacts(review: Pick<CardBillReview, 'period' | 'currency' | 'totalDueMinor' | 'minimumDueMinor' | 'dueDate' | 'feesMinor' | 'interestMinor'>): string[] {
  const facts: string[] = [`Statement period: ${review.period}.`];
  if (review.totalDueMinor !== null) facts.push(`Total due: ${formatPaise(review.totalDueMinor)}.`);
  if (review.minimumDueMinor !== null) facts.push(`Minimum due: ${formatPaise(review.minimumDueMinor)}.`);
  if (review.dueDate) facts.push(`Due date: ${review.dueDate}.`);
  if (review.feesMinor !== null) facts.push(`Fees: ${formatPaise(review.feesMinor)}.`);
  if (review.interestMinor !== null) facts.push(`Interest: ${formatPaise(review.interestMinor)}.`);
  return facts;
}

/** Recreates a plain readable summary from stored structured fields alone. */
export function formatStatementSummary(review: Pick<CardBillReview, 'period' | 'currency' | 'totalDueMinor' | 'minimumDueMinor' | 'dueDate' | 'feesMinor' | 'interestMinor'>): string {
  return statementFacts(review).join(' ');
}

/** Optional on-device model phrasing checked against numeric & semantic guards; falls back to labeled facts. */
export async function summarizeStatementFacts(
  generate: Generate | null,
  review: Pick<CardBillReview, 'period' | 'currency' | 'totalDueMinor' | 'minimumDueMinor' | 'dueDate' | 'feesMinor' | 'interestMinor'>,
): Promise<{ text: string; aiPhrased: boolean }> {
  const facts = statementFacts(review);
  const plain = facts.join(' ');
  if (!generate) return { text: plain, aiPhrased: false };
  return phraseFacts(generate, { facts, plain, maxWords: 45 });
}

export function validateBillReview(review: CardBillReview): void {
  if (!review.cardId.trim()) throw new Error('Choose a card first.');
  if (!/^\d{4}-\d{2}$/.test(review.period)) throw new Error('Enter a valid statement period (YYYY-MM).');
  if (review.totalDueMinor !== null && !isValidShareMinor(review.totalDueMinor)) throw new Error('Total due is out of range.');
  if (review.minimumDueMinor !== null && !isValidShareMinor(review.minimumDueMinor)) throw new Error('Minimum due is out of range.');
  if (review.feesMinor !== null && !isValidShareMinor(review.feesMinor)) throw new Error('Fees amount is out of range.');
  if (review.interestMinor !== null && !isValidShareMinor(review.interestMinor)) throw new Error('Interest amount is out of range.');
  if (review.dueDate !== null && !isValidIsoDate(review.dueDate)) throw new Error('Enter a valid due date.');
  if (review.totalDueMinor === null && review.minimumDueMinor === null && review.feesMinor === null && review.interestMinor === null) {
    throw new Error('Enter at least one statement figure before saving.');
  }
  // Never store zero-only placeholder as missing, and require positive valid bounds when set.
  if (review.totalDueMinor !== null && review.totalDueMinor > 0 && !isValidAmountMinor(review.totalDueMinor)) {
    throw new Error('Total due is out of range.');
  }
}

export function saveBillReview(
  db: Db,
  review: CardBillReview,
  options: { replaceExisting?: boolean } = {},
): { db: Db; status: 'saved' | 'duplicate' } {
  validateBillReview(review);
  const list = db.cardBillReviews ?? [];
  const existing = list.find((r) => !r.deletedAt && r.cardId === review.cardId && r.period === review.period && r.id !== review.id);
  if (existing && !options.replaceExisting) {
    return { db, status: 'duplicate' };
  }
  const stamp = nowIso();
  const nextList = list
    .filter((r) => !(existing && options.replaceExisting && r.id === existing.id) && r.id !== review.id)
    .concat({ ...review, updatedAt: stamp, deletedAt: null });
  return { db: { ...db, cardBillReviews: nextList }, status: 'saved' };
}

export function deleteBillReview(db: Db, id: string): Db {
  const stamp = nowIso();
  return {
    ...db,
    cardBillReviews: (db.cardBillReviews ?? []).map((r) => (r.id === id ? { ...r, deletedAt: stamp, updatedAt: stamp } : r)),
  };
}

export function liveBillReviews(db: Db): CardBillReview[] {
  return (db.cardBillReviews ?? [])
    .filter((r) => !r.deletedAt)
    .sort((a, b) => b.period.localeCompare(a.period) || b.reviewedAt.localeCompare(a.reviewedAt));
}
