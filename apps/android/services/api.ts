import { randomBytes } from "@/lib/device/files";
import type { CardOffer } from "@/lib/paisa/cards/catalog";
import type { AiDraft, FriendAccount } from "@/lib/paisa/social";
import type { SplitType } from "@/lib/paisa/domain/types";
import { makeAuthRetry, type Tokens } from "@/lib/paisa/sync/authRetry";
import type { PullPage } from "@/lib/paisa/sync/pull";
import { uuidv7 } from "@/lib/paisa/sync/uuid7";

import { API_BASE_URL, USE_MOCK_API, inviteUrl } from "./config";
import { mockApi } from "./mock";
import { ApiError, type Api, type ApiProblem, type ApiUser, type BackupCapabilities, type BackupSnapshotMeta, type FriendRequest, type InvitePreview, type LookupUser, type Session } from "./types";

export * from "./types";
export { API_BASE_URL, USE_MOCK_API } from "./config";

// The one place the app talks to the server. Screens call `api.*`; nothing else calls fetch for app data.

let authToken: string | null = null;
let refreshToken: string | null = null;
let onSignedOut: (() => void) | null = null;
let onRenewed: ((tokens: Tokens) => void) | null = null;

/** The session module hands over the tokens after sign-in and takes them back on sign-out. */
export function setAuthTokens(access: string | null, refresh: string | null): void {
  authToken = access;
  refreshToken = refresh;
}
/** Called when the sign-in is over: the refresh token was refused, or a request was refused again after renewing. */
export function onUnauthorized(listener: () => void): void {
  onSignedOut = listener;
}
/** Called with the new tokens after a silent renewal, so they can be saved. */
export function onTokensRefreshed(listener: (tokens: Tokens) => void): void {
  onRenewed = listener;
}

/** POST /api/v1/auth/refresh. Sent without the old access token and never retried. */
async function refreshOnServer(held: string): Promise<Tokens | null> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: held }),
    });
  } catch {
    throw new ApiError("offline");
  }
  if (response.status >= 500) throw new ApiError("server");
  if (!response.ok) return null;
  const renewed = (await response.json()) as { access_token?: string; refresh_token?: string };
  if (!renewed.access_token) return null;
  // A server that does not rotate refresh tokens sends none back: the one held stays good.
  return { token: renewed.access_token, refreshToken: renewed.refresh_token ?? held };
}

const withAuthRetry = makeAuthRetry({
  refreshToken: () => refreshToken,
  refresh: refreshOnServer,
  onTokens: (tokens) => {
    setAuthTokens(tokens.token, tokens.refreshToken);
    onRenewed?.(tokens);
  },
  onSignedOut: () => onSignedOut?.(),
});

/** A fresh key for one write. Sent again unchanged if that write is retried. */
export function newIdempotencyKey(): string {
  return uuidv7(Date.now(), randomBytes(10));
}

const PROBLEMS: Record<number, ApiProblem> = { 401: "unauthorized", 403: "unauthorized", 404: "not-found", 409: "conflict", 400: "invalid", 422: "invalid", 429: "invalid" };

interface RequestOptions {
  body?: unknown;
  rawBody?: string;
  accept?: string;
  form?: FormData;
  /** A write gets an idempotency key; pass one to reuse it on a retry. */
  idempotencyKey?: string;
  headers?: Record<string, string>;
  text?: boolean;
  /** Signing in and proving a password: a refusal there means "wrong details", not "signed out", so nothing is renewed or retried. */
  credentials?: boolean;
}

async function request<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, options: RequestOptions = {}): Promise<T> {
  const write = method !== "GET";
  const key = write ? (options.idempotencyKey ?? newIdempotencyKey()) : null;
  const headers: Record<string, string> = { Accept: options.accept ?? (options.text ? "text/csv" : "application/json"), ...options.headers };
  if (key) headers["Idempotency-Key"] = key;
  let body: string | FormData | undefined;
  if (options.form) {
    if (key) options.form.append("idempotency_key", key);
    body = options.form;
  } else if (options.rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = options.rawBody;
  } else if (write) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({ ...(options.body as Record<string, unknown> | undefined), idempotency_key: key });
  }
  // The same request, with the same idempotency key, goes again after a renewal, carrying whichever token is current.
  const send = async (): Promise<Response> => {
    try {
      return await fetch(`${API_BASE_URL}${path}`, { method, headers: authToken ? { ...headers, Authorization: `Bearer ${authToken}` } : headers, body });
    } catch {
      throw new ApiError("offline");
    }
  };
  const response = options.credentials ? await send() : await withAuthRetry(send, (answer) => answer.status === 401);
  if (!response.ok) {
    const problem = PROBLEMS[response.status] ?? "server";
    let detail: string | undefined;
    try {
      const parsed = (await response.json()) as { detail?: unknown };
      if (typeof parsed.detail === "string") detail = parsed.detail;
    } catch {
      // No readable reason came back; the general message for this problem is used.
    }
    throw new ApiError(problem, problem === "invalid" || problem === "conflict" || response.status === 403 || (options.credentials && problem === "unauthorized") ? detail : undefined);
  }
  if (response.status === 204) return undefined as T;
  return (options.text ? await response.text() : await response.json()) as T;
}

// ───────── the server's shapes (snake_case, amounts in minor units) ─────────

interface WireUser { id: string; email: string | null; display_name: string; username: string | null; upi_vpa: string | null; provider: "email" | "google" | "clerk"; email_verified?: boolean; terms_accepted_at?: string | null; clerk_id?: string | null }
interface WireFriend { user_id: string; display_name: string; username: string | null; upi_vpa: string | null }
/** GET /users/lookup and friend requests: no `upi_vpa`. If a server sends one anyway it is dropped here. */
interface WireLookupUser { user_id: string; display_name: string; username: string | null }
interface WireDraft {
  title: string | null; amount_minor: number | null; currency: string | null; payer: string | null; split_method: string | null; participants: string[] | null; group_id: string | null; date: string | null;
  /** Bill photos only: the category's name, and the lines printed on the bill. */
  category?: string | null;
  line_items?: { name: string; amount_minor: number }[] | null;
}
interface WireSession { access_token: string; refresh_token?: string | null; user: WireUser }

const user = (w: WireUser): ApiUser => ({ id: w.id, email: w.email, displayName: w.display_name, username: w.username, upiVpa: w.upi_vpa, provider: w.provider, emailVerified: w.email_verified, termsAcceptedAt: w.terms_accepted_at ?? null, clerkId: w.clerk_id ?? null });
const friend = (w: WireFriend): FriendAccount => ({ userId: w.user_id, displayName: w.display_name, username: w.username, upiVpa: w.upi_vpa });
const lookup = (w: WireLookupUser): LookupUser => ({ userId: w.user_id, displayName: w.display_name, username: w.username });
const session = (w: WireSession): Session => ({ token: w.access_token, refreshToken: w.refresh_token ?? null, user: user(w.user) });
const SPLITS: Record<string, SplitType> = { equal: "equal", exact: "exact", percentage: "percent", percent: "percent", shares: "shares" };
const draft = (w: WireDraft, source: "voice" | "receipt"): AiDraft => ({
  title: w.title, amountPaise: w.amount_minor, currency: w.currency ?? "INR", payer: w.payer, splitMethod: SPLITS[w.split_method ?? "equal"] ?? "equal",
  participants: w.participants ?? [], groupId: w.group_id, date: w.date, source, sample: false,
  category: w.category ?? null,
  lineItems: (w.line_items ?? []).filter((line) => typeof line.name === "string" && Number.isInteger(line.amount_minor) && line.amount_minor > 0).map((line) => ({ name: line.name, amountPaise: line.amount_minor })),
});

/** A file on this phone, in the form React Native's upload takes. */
function upload(field: string, uri: string, name: string, type: string, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.append(field, { uri, name, type } as unknown as Blob);
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  return form;
}

const realApi: Api = {
  signUpWithEmail: async (input) => session(await request("POST", "/api/v1/auth/signup", { credentials: true, body: { email: input.email, password: input.password, display_name: input.displayName, terms_accepted: input.termsAccepted === true } })),
  signInWithEmail: async (input) => session(await request("POST", "/api/v1/auth/login", { credentials: true, body: input })),
  signInWithClerk: async (input) => session(await request("POST", "/api/v1/auth/clerk", { credentials: true, body: { token: input.token, terms_accepted: input.termsAccepted === true } })),
  // The refresh token goes along so the server can end it too.
  signOut: () => request("POST", "/api/v1/auth/logout", { credentials: true, body: { refresh_token: refreshToken } }),
  refreshTokens: refreshOnServer,
  reauthenticate: async (input) =>
    (await request<{ reauth_token: string }>("POST", "/api/v1/auth/reauth", {
      body: "password" in input ? { password: input.password } : { clerk_token: input.clerkToken },
    })).reauth_token,

  requestPasswordReset: (email) => request("POST", "/api/v1/auth/password-reset", { credentials: true, body: { email: email.trim() } }),
  requestEmailVerification: () => request("POST", "/api/v1/auth/verify-email"),

  getMe: async () => user(await request("GET", "/api/v1/users/me")),
  acceptTerms: async () => user(await request("POST", "/api/v1/users/me/accept-terms")),
  updateMe: async (patch) => user(await request("PATCH", "/api/v1/users/me", { body: { display_name: patch.displayName, username: patch.username, upi_vpa: patch.upiVpa } })),
  exportMyData: () => request<string>("GET", "/api/v1/users/me/export", { text: true }),
  clearAiHistory: () => request("DELETE", "/api/v1/users/me/ai-history"),
  deleteMe: (reauthToken) => request("DELETE", "/api/v1/users/me", { headers: { "X-Reauth-Token": reauthToken } }),

  pushChange: (entity, idempotencyKey, expectedRevision) =>
    request("PUT", `/api/v1/sync/${entity.collection}/${encodeURIComponent(entity.id)}`, {
      body: expectedRevision !== undefined ? { ...entity.body, expected_revision: expectedRevision } : entity.body,
      idempotencyKey,
    }),
  pullSync: async (since) => {
    const page = await request<Partial<PullPage>>("GET", `/api/v1/sync/pull${since ? `?since=${encodeURIComponent(since)}` : ""}`);
    return { cursor: page.cursor ?? since ?? "", people: page.people ?? [], groups: page.groups ?? [], expenses: page.expenses ?? [], settlements: page.settlements ?? [], has_more: page.has_more === true };
  },
  listIncomingPayments: async () =>
    (await request<{ id: string; group_id: string; from_user_id: string; amount_minor: number; date: string; utr: string | null }[]>("GET", "/api/v1/settlements/incoming")).map((p) => ({
      id: p.id, groupId: p.group_id, fromUserId: p.from_user_id, amountPaise: p.amount_minor, date: p.date, utr: p.utr,
    })),

  aiCapabilities: async () => {
    const caps = await request<{ receipt_reading?: boolean; screenshot_reading?: boolean }>("GET", "/api/v1/ai/capabilities");
    return { receiptReading: caps.receipt_reading === true, screenshotReading: caps.screenshot_reading === true };
  },
  parseVoice: async (input) => {
    if (!input.audioUri) throw new ApiError("invalid", "There is no recording to send.");
    const form = upload("audio", input.audioUri, "voice.m4a", "audio/mp4", { group_id: input.groupId ?? "", member_names: JSON.stringify(input.memberNames) });
    return draft(await request("POST", "/api/v1/ai/parse-voice", { form }), "voice");
  },
  parseReceipt: async (input) => {
    if (!input.imageUri) throw new ApiError("invalid", "There is no photo to send.");
    return draft(await request("POST", "/api/v1/ai/parse-receipt", { form: upload("image", input.imageUri, "receipt.jpg", "image/jpeg", { group_id: input.groupId ?? "" }) }), "receipt");
  },
  parseUpiScreenshot: async (input) => {
    const read = await request<{ amount_minor: number | null; utr: string | null }>("POST", "/api/v1/ai/parse-upi-screenshot", { form: upload("image", input.imageUri, "payment.jpg", "image/jpeg") });
    return { amountPaise: read.amount_minor, utr: read.utr, read: true };
  },

  listCardOffers: async () =>
    (await request<{ id: string; bank: string; name: string; base_percent: number; percents: CardOffer["percents"]; where: string }[]>("GET", "/api/v1/card-offers")).map(
      (card): CardOffer => ({ id: card.id, bank: card.bank, name: card.name, basePercent: card.base_percent, percents: card.percents ?? {}, where: card.where ?? "" }),
    ),
  suggestCardOffer: (suggestion) =>
    request("POST", "/api/v1/card-offers/suggestions", { body: { bank: suggestion.bank, name: suggestion.name, base_percent: suggestion.basePercent, percents: suggestion.percents } }),

  listFriends: async () => (await request<WireFriend[]>("GET", "/api/v1/friends")).map(friend),
  listRequests: async () =>
    (await request<{ id: string; direction: "incoming" | "outgoing"; user: WireLookupUser; created_at: string }[]>("GET", "/api/v1/friends/requests")).map(
      (r): FriendRequest => ({ id: r.id, direction: r.direction, user: lookup(r.user), createdAt: r.created_at }),
    ),
  lookupUser: async (query) => {
    try {
      return lookup(await request<WireLookupUser>("GET", `/api/v1/users/lookup?q=${encodeURIComponent(query.trim())}`));
    } catch (error) {
      if (error instanceof ApiError && error.problem === "not-found") return null;
      throw error;
    }
  },
  sendFriendRequest: async (userId) => {
    const r = await request<{ id: string; user: WireLookupUser; created_at: string }>("POST", "/api/v1/friends/requests", { body: { user_id: userId } });
    return { id: r.id, direction: "outgoing", user: lookup(r.user), createdAt: r.created_at };
  },
  answerRequest: async (id, answer) => {
    const r = await request<{ friend: WireFriend | null }>("POST", `/api/v1/friends/requests/${encodeURIComponent(id)}/${answer}`);
    return r.friend ? friend(r.friend) : null;
  },
  cancelRequest: (id) => request("DELETE", `/api/v1/friends/requests/${encodeURIComponent(id)}`),
  blockFriend: (userId) => request("POST", "/api/v1/friends/block", { body: { user_id: userId } }),
  unblockFriend: (userId) => request("POST", "/api/v1/friends/unblock", { body: { user_id: userId } }),
  report: (input) => request("POST", "/api/v1/users/me/reports", { body: { target_user_id: input.targetUserId, kind: input.kind, reference_id: input.referenceId, details: input.details } }),

  createInvite: async (input) => {
    const r = await request<{ token: string; kind: "friend" | "group"; group_id: string | null; expires_at: string }>("POST", "/api/v1/invites", { body: { kind: input.kind, group_id: input.groupId } });
    return { token: r.token, url: inviteUrl(r.token), kind: r.kind, groupId: r.group_id, expiresAt: r.expires_at };
  },
  getInvite: async (token) => {
    const r = await request<{ token: string; kind: "friend" | "group"; inviter_name: string; group_id: string | null; group_name: string | null; member_count: number | null; guest_slots: { id: string; name: string }[]; expires_at: string; mine: boolean }>(
      "GET", `/api/v1/invites/${encodeURIComponent(token)}`,
    );
    const preview: InvitePreview = { token: r.token, kind: r.kind, inviterName: r.inviter_name, groupId: r.group_id, groupName: r.group_name, memberCount: r.member_count, guestSlots: r.guest_slots ?? [], expiresAt: r.expires_at, mine: r.mine };
    return preview;
  },
  claimInvite: async (token, guestId) => {
    const r = await request<{ friend: WireFriend; group_id: string | null; claimed_guest_id: string | null }>("POST", `/api/v1/invites/${encodeURIComponent(token)}/claim`, { body: { guest_id: guestId } });
    return { friend: friend(r.friend), groupId: r.group_id, claimedGuestId: r.claimed_guest_id };
  },

  backupCapabilities: async (): Promise<BackupCapabilities> => {
    const res = await request<{ enabled?: boolean; supported_format?: string; backup_version?: number; max_bytes?: number; keep_count?: number }>("GET", "/api/v1/backups/capabilities");
    return {
      enabled: res.enabled === true,
      supportedFormat: res.supported_format ?? "locked-backup",
      backupVersion: res.backup_version ?? 1,
      maxBytes: res.max_bytes ?? 4_000_000,
      keepCount: res.keep_count ?? 3,
    };
  },
  listBackups: async (): Promise<BackupSnapshotMeta[]> => {
    const res = await request<{ snapshots?: { id: string; format_version: number; size_bytes: number; sha256: string; state: string; created_at: string }[] }>("GET", "/api/v1/backups");
    return (res.snapshots ?? []).map((s) => ({
      id: s.id, formatVersion: s.format_version, sizeBytes: s.size_bytes, sha256: s.sha256, state: s.state, createdAt: s.created_at,
    }));
  },
  createBackup: async (envelopeJson, idempotencyKey): Promise<BackupSnapshotMeta> => {
    const s = await request<{ id: string; format_version: number; size_bytes: number; sha256: string; state: string; created_at: string }>("POST", "/api/v1/backups", {
      rawBody: envelopeJson,
      idempotencyKey,
    });
    return { id: s.id, formatVersion: s.format_version, sizeBytes: s.size_bytes, sha256: s.sha256, state: s.state, createdAt: s.created_at };
  },
  downloadBackup: (snapshotId) =>
    request<string>("GET", `/api/v1/backups/${encodeURIComponent(snapshotId)}`, { text: true, accept: "application/json" }),
  deleteBackup: (snapshotId) => request("DELETE", `/api/v1/backups/${encodeURIComponent(snapshotId)}`),
  deleteAllBackups: (confirm) => request("DELETE", `/api/v1/backups?confirm=${confirm ? "true" : "false"}`),

  listCardBillReviews: async () => {
    const res = await request<{ reviews?: { id: string; card_id: string; period: string; currency: string; total_due_minor: number | null; minimum_due_minor: number | null; due_date: string | null; fees_minor: number | null; interest_minor: number | null; reviewed_at: string; updated_at: string; deleted: boolean }[] }>("GET", "/api/v1/card-bill-reviews");
    return (res.reviews ?? []).map((r) => ({
      id: r.id,
      cardId: r.card_id,
      period: r.period,
      currency: r.currency,
      totalDueMinor: r.total_due_minor,
      minimumDueMinor: r.minimum_due_minor,
      dueDate: r.due_date,
      feesMinor: r.fees_minor,
      interestMinor: r.interest_minor,
      reviewedAt: r.reviewed_at,
      updatedAt: r.updated_at,
      deletedAt: r.deleted ? r.updated_at : null,
    }));
  },
  saveCardBillReview: async (review, expectedRevision) => {
    const res = await request<{ revision: number }>("PUT", `/api/v1/card-bill-reviews/${encodeURIComponent(review.id)}`, {
      body: {
        card_id: review.cardId,
        period: review.period,
        currency: review.currency,
        total_due_minor: review.totalDueMinor,
        minimum_due_minor: review.minimumDueMinor,
        due_date: review.dueDate,
        fees_minor: review.feesMinor,
        interest_minor: review.interestMinor,
        reviewed_at: review.reviewedAt,
        updated_at: review.updatedAt,
        ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
      },
    });
    return { revision: res.revision };
  },
  deleteCardBillReview: (id) => request("DELETE", `/api/v1/card-bill-reviews/${encodeURIComponent(id)}`),
};

/** The server, or its stand-in while `USE_MOCK_API` is on. */
export const api: Api = USE_MOCK_API ? mockApi : realApi;
