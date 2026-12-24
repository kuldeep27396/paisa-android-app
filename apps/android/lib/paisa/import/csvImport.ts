import { parseToPaise } from '../domain/money';
import { isValidIsoDate } from '../utils/date';

export const IMPORT_LIMIT = 5000;

/** Splits CSV text into rows of cells: quoted cells, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((cells) => cells.some((c) => c.trim() !== ''));
}

export interface ImportRow {
  date: string;
  description: string;
  amountPaise: number;
  category: string | null;
  note: string | null;
}

export interface ImportRead {
  rows: ImportRow[];
  /** Lines left out, with the line number in the file and why. */
  skipped: { line: number; reason: string }[];
}

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

const COLUMNS = {
  date: ['date', 'day', 'when'],
  description: ['description', 'details', 'narration', 'title', 'name', 'what', 'item'],
  amount: ['amount', 'cost', 'total', 'price', 'debit'],
  myShare: ['my share'],
  category: ['category'],
  note: ['note', 'notes', 'remarks'],
} as const;

/** 2026-12-21, or day first as written in India: 21/12/2026, 21-12-2026, 21.12.26. */
export function readDate(text: string): string | null {
  const value = text.trim();
  if (isValidIsoDate(value)) return value;
  const match = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$/.exec(value);
  if (!match) return null;
  const year = match[3]?.length === 2 ? `20${match[3]}` : match[3];
  const iso = `${year}-${match[2]?.padStart(2, '0')}-${match[1]?.padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

/** A spreadsheet export guards cells that look like formulas with a leading apostrophe. */
const plain = (cell: string | undefined): string => (cell ?? '').trim().replace(/^'(?=[=+\-@])/, '');

/** Reads a spreadsheet of expenses. The first line names the columns; Date and Amount are required. */
export function readImport(text: string): ImportRead {
  const table = parseCsv(text);
  const header = table[0]?.map((cell) => cell.trim().toLowerCase()) ?? [];
  const find = (names: readonly string[]) => header.findIndex((cell) => names.includes(cell));
  const at = {
    date: find(COLUMNS.date), description: find(COLUMNS.description), amount: find(COLUMNS.amount),
    myShare: find(COLUMNS.myShare), category: find(COLUMNS.category), note: find(COLUMNS.note),
  };
  if (at.date < 0 || at.amount < 0) throw new ImportError('The first line needs a Date column and an Amount column.');
  if (table.length - 1 > IMPORT_LIMIT) throw new ImportError(`That file has more than ${IMPORT_LIMIT} lines. Split it into smaller files.`);
  const rows: ImportRow[] = [];
  const skipped: ImportRead['skipped'] = [];
  table.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const date = readDate(cells[at.date] ?? '');
    if (!date) return void skipped.push({ line, reason: 'the date could not be read' });
    // "My share" is what the expense cost me; a plain sheet only has the amount.
    const shareText = at.myShare >= 0 ? plain(cells[at.myShare]) : '';
    const amountText = shareText || plain(cells[at.amount]);
    let amountPaise = 0;
    try {
      amountPaise = parseToPaise(amountText);
    } catch {
      return void skipped.push({ line, reason: 'the amount could not be read' });
    }
    if (amountPaise <= 0) return void skipped.push({ line, reason: 'the amount is zero' });
    rows.push({
      date,
      description: plain(cells[at.description]) || 'Expense',
      amountPaise,
      category: at.category >= 0 ? plain(cells[at.category]) || null : null,
      note: at.note >= 0 ? plain(cells[at.note]) || null : null,
    });
  });
  return { rows, skipped };
}
