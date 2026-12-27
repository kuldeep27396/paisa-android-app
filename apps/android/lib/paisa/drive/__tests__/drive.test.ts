import { describe, expect, test } from 'bun:test';

import { emptyDb } from '../../db';
import { bookFingerprint, driveBackupDue, markBackedUp } from '../../extras';
import { completeOnboarding, updateSettings } from '../../services';
import { DRIVE_FILE_NAME, DRIVE_FOLDER_NAME, latestDriveBackup, readFromDrive, saveToDrive, type DriveApi } from '../drive';
import { DriveError, type Fetch } from '../errors';
import { DRIVE_SCOPE, finishSignIn, newSignInAttempt, readSignInReturn, renewAccess, signInUrl } from '../oauth';

/** A stand-in for Google Drive that only knows the files Paisa made, as the real permission does. */
function fakeDrive() {
  const files = new Map<string, { name: string; folder: boolean; parent?: string; contents: string; modifiedTime: string }>();
  let next = 1;
  const calls: string[] = [];
  const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  const fetcher: Fetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.split('?')[0]}`);
    if (init?.headers?.Authorization !== 'Bearer good') return reply(401, {});
    const u = new URL(url);
    if (method === 'GET' && u.pathname === '/drive/v3/files') {
      const q = u.searchParams.get('q') ?? '';
      const parent = /'([^']+)' in parents/.exec(q)?.[1];
      const name = /name = '([^']+)'/.exec(q)?.[1];
      const found = [...files.entries()].filter(([, f]) => f.name === name && (parent ? f.parent === parent : f.folder));
      return reply(200, { files: found.map(([id, f]) => ({ id, modifiedTime: f.modifiedTime })) });
    }
    if (method === 'POST' && u.pathname === '/drive/v3/files') {
      const id = `id${next++}`;
      files.set(id, { name: JSON.parse(init?.body ?? '{}').name, folder: true, contents: '', modifiedTime: '2026-12-21T10:00:00Z' });
      return reply(200, { id });
    }
    if (method === 'POST' && u.pathname === '/upload/drive/v3/files') {
      const parts = (init?.body ?? '').split('\r\n');
      const meta = JSON.parse(parts[3] ?? '{}');
      const id = `id${next++}`;
      files.set(id, { name: meta.name, folder: false, parent: meta.parents[0], contents: parts[7] ?? '', modifiedTime: '2026-12-21T10:00:00Z' });
      return reply(200, { id });
    }
    const id = u.pathname.split('/').pop() ?? '';
    const file = files.get(id);
    if (!file) return reply(404, {});
    if (method === 'PATCH') {
      file.contents = init?.body ?? '';
      file.modifiedTime = '2026-12-22T10:00:00Z';
      return reply(200, { id });
    }
    return reply(200, file.contents);
  };
  return { files, calls, api: { fetch: fetcher, accessToken: 'good' } satisfies DriveApi };
}

describe('saving to Google Drive', () => {
  test('the first backup makes a visible "Paisa Backups" folder with one file in it', async () => {
    const drive = fakeDrive();
    expect(await latestDriveBackup(drive.api)).toBeNull();
    const spot = await saveToDrive(drive.api, null, 'first');
    expect(drive.files.get(spot.folderId)?.name).toBe(DRIVE_FOLDER_NAME);
    expect(DRIVE_FOLDER_NAME).toBe('Paisa Backups');
    expect(drive.files.get(spot.fileId)).toMatchObject({ name: DRIVE_FILE_NAME, parent: spot.folderId, contents: 'first' });
  });

  test('the daily refresh replaces that file instead of adding another', async () => {
    const drive = fakeDrive();
    const spot = await saveToDrive(drive.api, null, 'first');
    expect(await saveToDrive(drive.api, spot, 'second')).toEqual(spot);
    expect(drive.files.size).toBe(2);
    expect(await readFromDrive(drive.api, spot.fileId)).toBe('second');
  });

  test('a new phone finds the backup without knowing where it was', async () => {
    const drive = fakeDrive();
    const spot = await saveToDrive(drive.api, null, 'book');
    const found = await latestDriveBackup(drive.api);
    expect(found).toMatchObject(spot);
    expect(await readFromDrive(drive.api, found?.fileId ?? '')).toBe('book');
    // And it carries on in the same file rather than starting a second one.
    expect(await saveToDrive(drive.api, null, 'newer')).toEqual(spot);
    expect(drive.files.size).toBe(2);
  });

  test('if the person deleted the file, the next backup makes it again', async () => {
    const drive = fakeDrive();
    const spot = await saveToDrive(drive.api, null, 'first');
    drive.files.delete(spot.fileId);
    const again = await saveToDrive(drive.api, spot, 'second');
    expect(again.folderId).toBe(spot.folderId);
    expect(await readFromDrive(drive.api, again.fileId)).toBe('second');
    await expect(readFromDrive(drive.api, spot.fileId)).rejects.toMatchObject({ problem: 'no-backup' });
  });

  test('says what went wrong: signed out, Drive full, no internet', async () => {
    const drive = fakeDrive();
    await expect(latestDriveBackup({ ...drive.api, accessToken: 'stale' })).rejects.toMatchObject({ problem: 'signed-out' });
    const full: Fetch = async () => ({ ok: false, status: 403, text: async () => '{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}' });
    await expect(saveToDrive({ fetch: full, accessToken: 'good' }, null, 'x')).rejects.toMatchObject({ problem: 'storage-full' });
    const down: Fetch = async () => {
      throw new Error('network');
    };
    await expect(saveToDrive({ fetch: down, accessToken: 'good' }, null, 'x')).rejects.toBeInstanceOf(DriveError);
    await expect(saveToDrive({ fetch: down, accessToken: 'good' }, null, 'x')).rejects.toMatchObject({ problem: 'offline' });
  });
});

describe('Google sign-in', () => {
  const bytes = (count: number) => Uint8Array.from({ length: count }, (_, i) => (i * 7 + 3) % 256);
  const attempt = newSignInAttempt(bytes);
  const redirectUri = 'app.example:/oauth2redirect';

  test('asks only for the files Paisa creates', () => {
    expect(DRIVE_SCOPE).toBe('https://www.googleapis.com/auth/drive.file');
    const url = new URL(signInUrl({ clientId: 'abc.apps.googleusercontent.com', redirectUri, attempt }));
    expect(url.searchParams.get('scope')).toBe(DRIVE_SCOPE);
    expect(url.searchParams.get('code_challenge')).toBe(attempt.challenge);
    expect(url.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(url.toString()).not.toContain(attempt.verifier);
  });

  test('a return without a code, or for another attempt, counts as cancelled', () => {
    expect(readSignInReturn(`${redirectUri}?state=${attempt.state}&code=4%2Fabc`, attempt)).toBe('4/abc');
    expect(() => readSignInReturn(`${redirectUri}?error=access_denied&state=${attempt.state}`, attempt)).toThrow(DriveError);
    expect(() => readSignInReturn(`${redirectUri}?state=other&code=4%2Fabc`, attempt)).toThrow(DriveError);
  });

  test('keeps a lasting sign-in, and notices when Google has ended it', async () => {
    const ok: Fetch = async (_url, init) => ({
      ok: true, status: 200,
      text: async () => JSON.stringify(init?.body?.includes('authorization_code') ? { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 } : { access_token: 'a2', expires_in: 3600 }),
    });
    const first = await finishSignIn(ok, { clientId: 'c', redirectUri, code: 'x', attempt, now: 0 });
    expect(first).toMatchObject({ accessToken: 'a1', refreshToken: 'r1' });
    expect((await renewAccess(ok, { clientId: 'c', refreshToken: 'r1', now: 0 })).accessToken).toBe('a2');
    const ended: Fetch = async () => ({ ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' });
    await expect(renewAccess(ended, { clientId: 'c', refreshToken: 'r1', now: 0 })).rejects.toMatchObject({ problem: 'signed-out' });
  });
});

describe('when the daily Drive backup runs', () => {
  const book = completeOnboarding(emptyDb(), 'Kuldeep');
  const mark = bookFingerprint(book);

  test('changing only the reporting day never triggers a Drive backup', () => {
    const changed = updateSettings(book, { monthStartDay: 25 });
    expect(bookFingerprint(changed)).toBe(mark);
    expect(driveBackupDue(changed, { at: '2026-12-21T10:00:00.000Z', fingerprint: mark }, '2026-12-30T10:00:00.000Z')).toBe(false);
  });

  test('right away the first time, then at most once a day', () => {
    expect(driveBackupDue(book, { at: null, fingerprint: null }, '2026-12-21T10:00:00.000Z')).toBe(true);
    const changed = completeOnboarding(emptyDb(), 'Kuldeep Pal');
    expect(driveBackupDue(changed, { at: '2026-12-21T10:00:00.000Z', fingerprint: mark }, '2026-12-22T09:59:00.000Z')).toBe(false);
    expect(driveBackupDue(changed, { at: '2026-12-21T10:00:00.000Z', fingerprint: mark }, '2026-12-22T10:00:00.000Z')).toBe(true);
  });

  test('not when nothing changed, and noting a backup is not a change', () => {
    const noted = markBackedUp(book, '2026-12-21T10:00:00.000Z');
    expect(bookFingerprint(noted)).toBe(mark);
    expect(driveBackupDue(noted, { at: '2026-12-21T10:00:00.000Z', fingerprint: mark }, '2026-12-30T10:00:00.000Z')).toBe(false);
  });

  test('never from a phone that has not been set up, so an empty book cannot replace a real backup', () => {
    expect(driveBackupDue(emptyDb(), { at: null, fingerprint: null }, '2026-12-21T10:00:00.000Z')).toBe(false);
  });
});
