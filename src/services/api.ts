// The one place this website talks to the FastAPI server. Pages call `api.*` and never fetch for themselves.

import { SERVER_ADDRESS } from "@/lib/site";

const API_BASE_URL = (
  (import.meta.env["VITE_API_BASE_URL"] as string | undefined) || SERVER_ADDRESS
).replace(/\/+$/, "");

/** True while no server address is set (or VITE_USE_MOCK_API=true): the pages then work without one. */
export const USE_MOCK_API =
  API_BASE_URL === "" || (import.meta.env["VITE_USE_MOCK_API"] as string | undefined) === "true";

export interface InvitePreview {
  kind: "friend" | "group";
  inviterName: string;
  groupName: string | null;
  memberCount: number | null;
  expiresAt: string;
}

export interface DeletionRequest {
  email: string;
  username: string | null;
  reason: string | null;
}

export type DeletionOutcome = "sent" | "needs-email";

/** A UUID version 7 (time first, then random), sent with every write so a retry is not applied twice. */
function idempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let time = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ───────── sign-in tokens ─────────
// No page on this website signs anyone in today, so these stay empty. They are here so a page that does can hand
// its tokens over and get the same silent renewal the phone app has. They are held in memory only, never in the
// browser's storage.

export interface Tokens {
  token: string;
  refreshToken: string;
}

let accessToken: string | null = null;
let refreshToken: string | null = null;
let onRenewed: ((tokens: Tokens) => void) | null = null;
let onSignedOut: (() => void) | null = null;
let renewing: Promise<boolean> | null = null;

/** Hands over the tokens after sign-in; pass nulls on sign-out. */
export function setAuthTokens(access: string | null, refresh: string | null): void {
  accessToken = access;
  refreshToken = refresh;
}
export function onTokensRefreshed(listener: (tokens: Tokens) => void): void {
  onRenewed = listener;
}
export function onUnauthorized(listener: () => void): void {
  onSignedOut = listener;
}

/** POST /api/v1/auth/refresh. Null when the server no longer accepts the refresh token. */
export async function refreshTokens(held: string): Promise<Tokens | null> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: held }),
  });
  if (response.status >= 500) throw new Error(`Request failed with ${response.status}`);
  if (!response.ok) return null;
  const renewed = (await response.json()) as { access_token?: string; refresh_token?: string };
  return renewed.access_token
    ? { token: renewed.access_token, refreshToken: renewed.refresh_token ?? held }
    : null;
}

/** One renewal at a time, shared by every request that was refused at that moment. */
function renew(): Promise<boolean> {
  renewing ??= (async () => {
    if (!refreshToken) return false;
    const tokens = await refreshTokens(refreshToken);
    if (!tokens) return false;
    setAuthTokens(tokens.token, tokens.refreshToken);
    onRenewed?.(tokens);
    return true;
  })().finally(() => {
    renewing = null;
  });
  return renewing;
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let payload: string | null = null;
  if (method === "POST") {
    const key = idempotencyKey();
    headers["Content-Type"] = "application/json";
    headers["Idempotency-Key"] = key;
    payload = JSON.stringify({ ...body, idempotency_key: key });
  }
  // The same request, with the same idempotency key, goes again after a renewal, carrying whichever token is current.
  const send = () =>
    fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: accessToken ? { ...headers, Authorization: `Bearer ${accessToken}` } : headers,
      body: payload,
    });
  let response = await send();
  // Refused while signed in: renew once and send it one more time. A second refusal ends the sign-in.
  if (response.status === 401 && accessToken) {
    if (await renew()) response = await send();
    if (response.status === 401) {
      setAuthTokens(null, null);
      onSignedOut?.();
    }
  }
  if (!response.ok) throw new Error(`Request failed with ${response.status}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export type ResetOutcome = "done" | "expired" | "no-server";

export type VerifyOutcome = "done" | "expired" | "no-server";

export const api = {
  /** Sets a new password from the link in a "forgot password" email. */
  async resetPassword(token: string, password: string): Promise<ResetOutcome> {
    if (USE_MOCK_API) return "no-server";
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/password-reset/confirm`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
    if (response.status === 400) return "expired";
    if (!response.ok) throw new Error(`Request failed with ${response.status}`);
    return "done";
  },

  /** Confirms an email address from the link in a verification email. */
  async verifyEmail(token: string): Promise<VerifyOutcome> {
    if (USE_MOCK_API) return "no-server";
    const response = await fetch(`${API_BASE_URL}/api/v1/auth/verify-email/confirm`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (response.status === 400) return "expired";
    if (!response.ok) throw new Error(`Request failed with ${response.status}`);
    return "done";
  },

  /** Who is inviting and to what. Null when it cannot be shown: no server yet, or the invite has expired. */
  async getInvite(token: string): Promise<InvitePreview | null> {
    if (USE_MOCK_API) return null;
    try {
      const r = await request<{
        kind: "friend" | "group";
        inviter_name: string;
        group_name: string | null;
        member_count: number | null;
        expires_at: string;
      }>("GET", `/api/v1/invites/${encodeURIComponent(token)}`);
      return {
        kind: r.kind,
        inviterName: r.inviter_name,
        groupName: r.group_name,
        memberCount: r.member_count,
        expiresAt: r.expires_at,
      };
    } catch {
      return null;
    }
  },

  /** Asks for an account to be deleted. Without a server the page sends the request by email instead. */
  async requestAccountDeletion(input: DeletionRequest): Promise<DeletionOutcome> {
    if (USE_MOCK_API) return "needs-email";
    await request("POST", "/api/v1/account-deletion-requests", {
      email: input.email,
      username: input.username,
      reason: input.reason,
    });
    return "sent";
  },
};
