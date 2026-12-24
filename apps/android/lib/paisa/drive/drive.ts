import { DriveError, send, type Fetch } from './errors';

export const DRIVE_FOLDER_NAME = 'Paisa Backups';
export const DRIVE_FILE_NAME = 'paisa-backup.json';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export interface DriveApi {
  fetch: Fetch;
  accessToken: string;
}
export interface DriveSpot {
  folderId: string;
  fileId: string;
}

async function call(api: DriveApi, url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; text: string }> {
  const response = await send(api.fetch, url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${api.accessToken}` } });
  const text = await response.text();
  if (response.ok || response.status === 404) return { status: response.status, text };
  if (response.status === 401) throw new DriveError('signed-out');
  if (response.status === 403 && text.includes('storageQuotaExceeded')) throw new DriveError('storage-full');
  throw new DriveError('failed');
}

function json<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DriveError('failed');
  }
}

interface Listed {
  files?: { id: string; modifiedTime?: string }[];
}
async function list(api: DriveApi, q: string): Promise<{ id: string; modifiedTime?: string }[]> {
  const url = `${FILES}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,modifiedTime)')}&orderBy=${encodeURIComponent('modifiedTime desc')}&spaces=drive&pageSize=10`;
  const { status, text } = await call(api, url);
  if (status === 404) throw new DriveError('failed');
  return json<Listed>(text).files ?? [];
}

/** The Google account the backup goes to, shown so the person knows which Drive it is. */
export async function driveAccount(api: DriveApi): Promise<string | null> {
  const { status, text } = await call(api, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
  if (status === 404) return null;
  return json<{ user?: { emailAddress?: string } }>(text).user?.emailAddress ?? null;
}

/** The newest Paisa backup in this Drive, or null. Paisa can only see folders and files it made itself. */
export async function latestDriveBackup(api: DriveApi): Promise<(DriveSpot & { savedAt: string | null }) | null> {
  const folders = await list(api, `name = '${DRIVE_FOLDER_NAME}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  for (const folder of folders) {
    const [file] = await list(api, `'${folder.id}' in parents and name = '${DRIVE_FILE_NAME}' and trashed = false`);
    if (file) return { folderId: folder.id, fileId: file.id, savedAt: file.modifiedTime ?? null };
  }
  return null;
}

async function createFolder(api: DriveApi): Promise<string> {
  const { status, text } = await call(api, `${FILES}?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: FOLDER_TYPE }),
  });
  if (status === 404) throw new DriveError('failed');
  return json<{ id: string }>(text).id;
}

async function createFile(api: DriveApi, folderId: string, contents: string): Promise<string | null> {
  const boundary = 'paisa-backup-part';
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify({ name: DRIVE_FILE_NAME, parents: [folderId] }),
    `--${boundary}`, 'Content-Type: application/json', '', contents,
    `--${boundary}--`, '',
  ].join('\r\n');
  const { status, text } = await call(api, `${UPLOAD}?uploadType=multipart&fields=id`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  return status === 404 ? null : json<{ id: string }>(text).id;
}

/**
 * Saves the backup text as the one file in "Paisa Backups", replacing the last one. `known` is where it went
 * last time; if the person deleted the file or the folder since, they are made again.
 */
export async function saveToDrive(api: DriveApi, known: { folderId?: string | null; fileId?: string | null } | null, contents: string): Promise<DriveSpot> {
  if (known?.folderId && known.fileId) {
    const { status } = await call(api, `${UPLOAD}/${known.fileId}?uploadType=media&fields=id`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: contents,
    });
    if (status !== 404) return { folderId: known.folderId, fileId: known.fileId };
  }
  const found = await latestDriveBackup(api);
  if (found) return saveToDrive(api, found, contents);
  const [folder] = await list(api, `name = '${DRIVE_FOLDER_NAME}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  const folderId = folder?.id ?? (await createFolder(api));
  const fileId = await createFile(api, folderId, contents);
  if (!fileId) throw new DriveError('failed');
  return { folderId, fileId };
}

/** The text of the backup file, ready for the usual restore. */
export async function readFromDrive(api: DriveApi, fileId: string): Promise<string> {
  const { status, text } = await call(api, `${FILES}/${fileId}?alt=media`);
  if (status === 404) throw new DriveError('no-backup');
  return text;
}
