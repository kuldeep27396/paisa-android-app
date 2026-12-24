import { describe, expect, test } from 'bun:test';

import { emptyDb, type Db } from '../../db';
import * as svc from '../../services';
import { alice, makeExpense, makeGroup, makePerson, ME_ID, ALICE_ID } from '../../test/fixtures';
import { BackupError, isLockedBackup, KDF_ITERATIONS, readBackup, writeBackup } from '../backup';
import { fromBase64, toBase64, utf8Decode, utf8Encode } from '../bytes';
import { csvCell, expensesCsv } from '../csv';

const book = (): Db => ({
  ...emptyDb(),
  people: [makePerson(), alice()],
  groups: [makeGroup()],
  members: [{ groupId: 'g1', personId: ME_ID, joinedAt: '' }, { groupId: 'g1', personId: ALICE_ID, joinedAt: '' }],
  expenses: [makeExpense('e1', ME_ID, 25050, [ME_ID, ALICE_ID], { description: 'Chai, samosa "special" ₹' })],
  settings: { ...emptyDb().settings, meId: ME_ID, onboardingDone: true },
});
let counter = 0;
const randomBytes = (count: number) => Uint8Array.from({ length: count }, () => (counter++ * 37) % 256);
const fast = { exportedAt: '2026-12-21T00:00:00.000Z', randomBytes, iterations: 10 };
const problem = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (e) {
    return e instanceof BackupError ? e.problem : 'other';
  }
  return 'none';
};

describe('backup', () => {
  test('the plan asks for 150,000 key-stretching rounds', () => expect(KDF_ITERATIONS).toBe(150_000));

  test('a plain backup reads back as the same book', async () => {
    const text = await writeBackup(book(), fast);
    expect(isLockedBackup(text)).toBe(false);
    expect(await readBackup(text)).toEqual(book());
  });

  test('a locked backup hides the contents and opens with the passphrase', async () => {
    const text = await writeBackup(book(), { ...fast, passphrase: 'खाता-2026' });
    expect(isLockedBackup(text)).toBe(true);
    expect(text).not.toContain('samosa');
    expect(await readBackup(text, 'खाता-2026')).toEqual(book());
  });

  test('a wrong or missing passphrase is refused', async () => {
    const text = await writeBackup(book(), { ...fast, passphrase: 'right' });
    expect(await problem(readBackup(text, 'wrong'))).toBe('wrong-passphrase');
    expect(await problem(readBackup(text))).toBe('needs-passphrase');
  });

  test('other files and broken books are refused', async () => {
    expect(await problem(readBackup('hello'))).toBe('not-a-backup');
    expect(await problem(readBackup('{"app":"other"}'))).toBe('not-a-backup');
    const broken = book();
    broken.expenses[0]!.shares[0]!.owedPaise += 1;
    expect(await problem(readBackup(await writeBackup(broken, fast)))).toBe('damaged');
    const orphan = { ...book(), people: [makePerson()] };
    expect(await problem(readBackup(await writeBackup(orphan, fast)))).toBe('damaged');
  });

  test('restoring replaces everything but keeps this phone\'s lock choice', () => {
    const current = { ...emptyDb(), settings: { ...emptyDb().settings, appLock: true } };
    const restored = svc.restoreBackup(current, book());
    expect(restored.expenses).toHaveLength(1);
    expect(restored.settings.appLock).toBe(true);
    expect(restored.settings.meId).toBe(ME_ID);
  });

  test('text and base64 survive a round trip', () => {
    const text = 'Paisa ₹1,23,456.50 🙂 खाता';
    expect(utf8Decode(utf8Encode(text))).toBe(text);
    for (const length of [0, 1, 2, 3, 4, 31]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 53 + 7) % 256);
      expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes]);
    }
  });
});

describe('csv export', () => {
  test('cells are quoted and formulas are defused', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
  });

  test('one line per expense with my share', () => {
    const lines = expensesCsv(book()).trim().split('\r\n');
    expect(lines[0]).toBe('Date,Group,Description,Amount,Paid by,Category,Paid with,My share,Split,Note');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('2026-12-10,Home,"Chai, samosa ""special"" ₹",250.50,Me,,,125.25,equal,');
  });

  test('deleted expenses are left out', () => {
    const db = book();
    db.expenses[0]!.deletedAt = '2026-12-11T00:00:00.000Z';
    expect(expensesCsv(db).trim().split('\r\n')).toHaveLength(1);
  });
});
