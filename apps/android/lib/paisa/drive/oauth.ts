import { sha256 } from '@noble/hashes/sha2.js';

import { toBase64, utf8Encode } from '../backup/bytes';
import { DriveError, send, type Fetch } from './errors';

/** Lets Paisa see and change only the files it created itself, nothing else in the person's Drive. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

const base64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const form = (fields: Record<string, string>) =>
  Object.entries(fields).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&');

export interface SignInAttempt {
  verifier: string;
  challenge: string;
  state: string;
}

/** One sign-in attempt: the secret half stays on the phone, and Google gets only its hash. */
export function newSignInAttempt(randomBytes: (count: number) => Uint8Array): SignInAttempt {
  const verifier = base64Url(randomBytes(32));
  return { verifier, challenge: base64Url(sha256(utf8Encode(verifier))), state: base64Url(randomBytes(16)) };
}

/** Asks only who the person is, for signing in to their Paisa account. Nothing in their Drive is touched. */
export const IDENTITY_SCOPE = 'openid email profile';

export function signInUrl(input: { clientId: string; redirectUri: string; attempt: SignInAttempt; scope?: string }): string {
  return `${AUTH_URL}?${form({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: input.scope ?? DRIVE_SCOPE,
    code_challenge: input.attempt.challenge,
    code_challenge_method: 'S256',
    state: input.attempt.state,
    access_type: 'offline',
    prompt: 'consent',
  })}`;
}

/** Reads the address Google sent the person back to. Anything but a code for this attempt counts as cancelled. */
export function readSignInReturn(url: string, attempt: SignInAttempt): string {
  const query = url.split('?')[1]?.split('#')[0] ?? '';
  const fields = new Map(query.split('&').map((pair) => {
    const [key = '', value = ''] = pair.split('=');
    return [decodeURIComponent(key), decodeURIComponent(value.replace(/\+/g, ' '))] as const;
  }));
  const code = fields.get('code');
  if (!code || fields.get('state') !== attempt.state) throw new DriveError('cancelled');
  return code;
}

export interface Access {
  accessToken: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
}

async function tokens(fetcher: Fetch, fields: Record<string, string>, now: number): Promise<Access & { refreshToken?: string; idToken?: string }> {
  const response = await send(fetcher, TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(fields) });
  const text = await response.text();
  if (!response.ok) {
    // Google answers invalid_grant when the person removed Paisa's access or the sign-in ran out.
    throw new DriveError(text.includes('invalid_grant') ? 'signed-out' : 'failed');
  }
  let body: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; id_token?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    throw new DriveError('failed');
  }
  if (typeof body.access_token !== 'string') throw new DriveError('failed');
  const seconds = typeof body.expires_in === 'number' ? body.expires_in : 3600;
  return {
    accessToken: body.access_token,
    expiresAt: now + (seconds - 60) * 1000,
    refreshToken: typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
    idToken: typeof body.id_token === 'string' ? body.id_token : undefined,
  };
}

/** Swaps the one-time code for a lasting sign-in. */
export async function finishSignIn(
  fetcher: Fetch,
  input: { clientId: string; redirectUri: string; code: string; attempt: SignInAttempt; now: number },
): Promise<Access & { refreshToken: string }> {
  const got = await tokens(fetcher, {
    client_id: input.clientId, redirect_uri: input.redirectUri, code: input.code, code_verifier: input.attempt.verifier, grant_type: 'authorization_code',
  }, input.now);
  if (!got.refreshToken) throw new DriveError('failed');
  return { ...got, refreshToken: got.refreshToken };
}

/** Swaps the one-time code for Google's signed statement of who the person is, which the server checks. */
export async function finishIdentity(
  fetcher: Fetch,
  input: { clientId: string; redirectUri: string; code: string; attempt: SignInAttempt; now: number },
): Promise<string> {
  const got = await tokens(fetcher, {
    client_id: input.clientId, redirect_uri: input.redirectUri, code: input.code, code_verifier: input.attempt.verifier, grant_type: 'authorization_code',
  }, input.now);
  if (!got.idToken) throw new DriveError('failed');
  return got.idToken;
}

export const renewAccess = (fetcher: Fetch, input: { clientId: string; refreshToken: string; now: number }): Promise<Access> =>
  tokens(fetcher, { client_id: input.clientId, refresh_token: input.refreshToken, grant_type: 'refresh_token' }, input.now);

/** Tells Google to forget the sign-in. Turning the backup off does not wait on this. */
export async function endSignIn(fetcher: Fetch, refreshToken: string): Promise<void> {
  await send(fetcher, REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ token: refreshToken }) });
}
