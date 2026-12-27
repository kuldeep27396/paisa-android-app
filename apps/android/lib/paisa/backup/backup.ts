import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

import { emptyDb, type Db } from '../db';
import { isValidAmountMinor } from '../domain/money';
import { fromBase64, toBase64, utf8Decode, utf8Encode } from './bytes';

export const KDF_ITERATIONS = 150_000;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;

export type BackupProblem = 'not-a-backup' | 'needs-passphrase' | 'wrong-passphrase' | 'damaged' | 'newer-version';

const MESSAGES: Record<BackupProblem, string> = {
  'not-a-backup': 'That file is not a Paisa backup.',
  'needs-passphrase': 'This backup is locked. Enter its passphrase.',
  'wrong-passphrase': 'That passphrase does not open this backup. Nothing was changed.',
  damaged: 'This backup is damaged and cannot be read. Nothing was changed.',
  'newer-version': 'This backup was made by a newer version of the app.',
};

export class BackupError extends Error {
  constructor(public readonly problem: BackupProblem) {
    super(MESSAGES[problem]);
    this.name = 'BackupError';
  }
}

interface PlainBackup {
  app: 'paisa';
  kind: 'backup';
  backupVersion: 1;
  exportedAt: string;
  data: Db;
}

interface LockedBackup {
  app: 'paisa';
  kind: 'locked-backup';
  backupVersion: 1;
  cipher: 'AES-256-GCM';
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string };
  nonce: string;
  data: string;
}

const deriveKey = (passphrase: string, salt: Uint8Array, iterations: number) =>
  pbkdf2Async(sha256, utf8Encode(passphrase.normalize('NFKC')), salt, { c: iterations, dkLen: 32 });

/**
 * The whole book as one file. With a passphrase the contents are sealed (AES-256-GCM, key from
 * PBKDF2-SHA256); without one the file is readable by anyone who has it.
 * `randomBytes` comes from the phone, so this file needs nothing from it.
 */
export async function writeBackup(
  db: Db,
  options: { exportedAt: string; passphrase?: string; randomBytes: (count: number) => Uint8Array; iterations?: number },
): Promise<string> {
  // File, Drive and managed backups all leave bill reviews and these preferences on the phone.
  const { cardBillReviews: _omittedReviews, ...sanitizedDb } = db;
  const { cardBillSyncEnabled: _omittedSyncFlag, monthStartDay: _localDay, ...sanitizedSettings } = sanitizedDb.settings;
  const plain: PlainBackup = {
    app: 'paisa',
    kind: 'backup',
    backupVersion: 1,
    exportedAt: options.exportedAt,
    data: { ...sanitizedDb, settings: sanitizedSettings },
  };
  const text = JSON.stringify(plain);
  if (!options.passphrase) return text;
  const iterations = options.iterations ?? KDF_ITERATIONS;
  const salt = options.randomBytes(SALT_BYTES);
  const nonce = options.randomBytes(NONCE_BYTES);
  const key = await deriveKey(options.passphrase, salt, iterations);
  const sealed = gcm(key, nonce).encrypt(utf8Encode(text));
  const locked: LockedBackup = {
    app: 'paisa', kind: 'locked-backup', backupVersion: 1, cipher: 'AES-256-GCM',
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: toBase64(salt) },
    nonce: toBase64(nonce),
    data: toBase64(sealed),
  };
  return JSON.stringify(locked);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isPaise = (value: unknown): boolean => isValidAmountMinor(value);
const TABLES = ['people', 'accounts', 'categories', 'groups', 'members', 'expenses', 'settlements', 'budgets'] as const;

/** Checks the shape closely enough that a restored book cannot break the money rules. */
function checkData(data: unknown): Db {
  if (!isObject(data) || !isObject(data.settings)) throw new BackupError('damaged');
  if (typeof data.version === 'number' && data.version > 1) throw new BackupError('newer-version');
  if (data.version !== 1) throw new BackupError('damaged');
  for (const table of TABLES) {
    const rows = data[table];
    if (!Array.isArray(rows) || !rows.every(isObject)) throw new BackupError('damaged');
  }
  const db = data as unknown as Db;
  const ids = (rows: { id: string }[]) => new Set(rows.map((row) => row.id));
  const people = ids(db.people);
  const groups = ids(db.groups);
  for (const table of ['people', 'accounts', 'categories', 'groups', 'expenses', 'settlements', 'budgets'] as const) {
    if (!db[table].every((row) => typeof row.id === 'string' && row.id)) throw new BackupError('damaged');
  }
  for (const member of db.members) {
    if (!groups.has(member.groupId) || !people.has(member.personId)) throw new BackupError('damaged');
  }
  for (const expense of db.expenses) {
    const shares: unknown = expense.shares;
    if (!isPaise(expense.amountPaise) || !groups.has(expense.groupId) || !people.has(expense.payerPersonId) || !Array.isArray(shares)) throw new BackupError('damaged');
    const owed = expense.shares.reduce((sum, share) => sum + share.owedPaise, 0);
    const paid = expense.shares.reduce((sum, share) => sum + share.paidPaise, 0);
    if (owed !== expense.amountPaise || paid !== expense.amountPaise) throw new BackupError('damaged');
    if (!expense.shares.every((share) => people.has(share.personId) && Number.isInteger(share.owedPaise) && share.owedPaise >= 0)) throw new BackupError('damaged');
  }
  for (const settlement of db.settlements) {
    if (!isPaise(settlement.amountPaise) || !groups.has(settlement.groupId) || !people.has(settlement.fromPersonId) || !people.has(settlement.toPersonId)) throw new BackupError('damaged');
  }
  if (!db.budgets.every((budget) => isPaise(budget.amountPaise))) throw new BackupError('damaged');
  // Added after the first version, so an older backup simply has none.
  const recurring: unknown = data.recurring ?? [];
  const incomes: unknown = data.incomes ?? [];
  if (!Array.isArray(recurring) || !Array.isArray(incomes)) throw new BackupError('damaged');
  for (const row of [...recurring, ...incomes] as unknown[]) {
    if (!isObject(row) || typeof row.id !== 'string' || !isPaise(row.amountPaise)) throw new BackupError('damaged');
  }
  if (!(recurring as { groupId: string; payerPersonId: string }[]).every((row) => groups.has(row.groupId) && people.has(row.payerPersonId))) throw new BackupError('damaged');
  const blank = emptyDb();
  const { monthStartDay: _localDay, ...settings } = db.settings;
  return {
    version: 1,
    people: db.people, accounts: db.accounts, categories: db.categories, groups: db.groups, members: db.members,
    expenses: db.expenses, settlements: db.settlements, budgets: db.budgets,
    recurring: recurring as Db['recurring'], incomes: incomes as Db['incomes'],
    settings: { ...blank.settings, ...settings },
  };
}

function parse(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BackupError('not-a-backup');
  }
  if (!isObject(value) || value.app !== 'paisa') throw new BackupError('not-a-backup');
  if (typeof value.backupVersion === 'number' && value.backupVersion > 1) throw new BackupError('newer-version');
  return value;
}

/** True when the file needs a passphrase before it can be read. */
export function isLockedBackup(text: string): boolean {
  return parse(text).kind === 'locked-backup';
}

/** Reads a backup file. Throws a BackupError that says what is wrong; nothing is changed by reading. */
export async function readBackup(text: string, passphrase?: string): Promise<Db> {
  const file = parse(text);
  if (file.kind === 'backup') return checkData(file.data);
  if (file.kind !== 'locked-backup') throw new BackupError('not-a-backup');
  if (!passphrase) throw new BackupError('needs-passphrase');
  const kdf = file.kdf;
  if (!isObject(kdf) || typeof kdf.salt !== 'string' || typeof kdf.iterations !== 'number' || typeof file.nonce !== 'string' || typeof file.data !== 'string') {
    throw new BackupError('damaged');
  }
  // A file cannot ask for a silly amount of work.
  if (kdf.iterations < 1 || kdf.iterations > 2_000_000) throw new BackupError('damaged');
  const key = await deriveKey(passphrase, fromBase64(kdf.salt), kdf.iterations);
  let opened: Uint8Array;
  try {
    opened = gcm(key, fromBase64(file.nonce)).decrypt(fromBase64(file.data));
  } catch {
    throw new BackupError('wrong-passphrase');
  }
  const inner = parse(utf8Decode(opened));
  if (inner.kind !== 'backup') throw new BackupError('damaged');
  return checkData(inner.data);
}
