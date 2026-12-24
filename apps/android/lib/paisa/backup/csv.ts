import { myShareOf } from '../analytics/spend';
import type { Db } from '../db';
import * as svc from '../services';

/** Quotes a cell when needed, and stops a spreadsheet from running text that starts like a formula. */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const rupees = (paise: number): string => (paise / 100).toFixed(2);

export const CSV_HEADER = ['Date', 'Group', 'Description', 'Amount', 'Paid by', 'Category', 'Paid with', 'My share', 'Split', 'Note'];

/** Every expense that has not been deleted, in every group, oldest first. Amounts are plain numbers in the main unit. */
export function expensesCsv(db: Db): string {
  const meId = db.settings.meId ?? '';
  const name = <T extends { id: string; name: string }>(rows: T[], id: string | null) => rows.find((row) => row.id === id)?.name ?? '';
  const rows = [...svc.expenses(db)]
    .sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)))
    .map((expense) => [
      expense.date,
      name(db.groups, expense.groupId),
      expense.description,
      rupees(expense.amountPaise),
      name(db.people, expense.payerPersonId),
      name(db.categories, expense.categoryId),
      name(db.accounts, expense.accountId),
      rupees(myShareOf(expense, meId)),
      expense.splitType,
      expense.note ?? '',
    ]);
  return [CSV_HEADER, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
