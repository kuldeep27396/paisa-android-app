import type { CardOffer } from "@/lib/paisa/cards/catalog";
import type { CardSuggestion } from "@/lib/paisa/cards/suggestions";
import type { AiDraft, FriendAccount, IncomingPayment } from "@/lib/paisa/social";
import type { Tokens } from "@/lib/paisa/sync/authRetry";
import type { PullPage, SyncExpense, SyncGroup, SyncItem, SyncPerson, SyncSettlement } from "@/lib/paisa/sync/pull";
import type { SyncEntity } from "@/lib/paisa/sync/sync";

export type { AiDraft, FriendAccount, IncomingPayment, PullPage, SyncExpense, SyncGroup, SyncItem, SyncPerson, SyncSettlement, Tokens };

/**
 * What an exact-match lookup, or a request that has not been accepted, says about someone: enough to recognise
 * them and nothing more. It has no UPI ID on purpose; that is only ever read from an accepted friend or a shared group.
 */
export interface LookupUser {
  userId: string;
  displayName: string;
  username: string | null;
}

export interface ApiUser {
  id: string;
  email: string | null;
  displayName: string;
  username: string | null;
  upiVpa: string | null;
  provider: "email" | "google" | "clerk";
  /** True once the address was confirmed with an emailed link. Absent on servers older than v4 of the contract. */
  emailVerified?: boolean;
  /** When the person accepted the terms. Absent or null until they have; sync is refused until then. */
  termsAcceptedAt?: string | null;
  /** The Clerk user id when this account signs in through Clerk. Used to confirm a deletion. */
  clerkId?: string | null;
}

export type ReportKind = "user" | "expense" | "settlement" | "group";

export interface ReportInput {
  /** The account being reported, for a user report. */
  targetUserId: string | null;
  kind: ReportKind;
  /** The shared entry being reported, when there is one. */
  referenceId: string | null;
  details: string | null;
}

/** Whether this server can read bill photos and payment screenshots right now. */
export interface AiCapabilities {
  receiptReading: boolean;
  screenshotReading: boolean;
}

export interface Session {
  /** The short-lived access token sent with every request. */
  token: string;
  /** Exchanged for a new access token when the old one runs out. Missing on a sign-in saved before refresh existed. */
  refreshToken?: string | null;
  user: ApiUser;
}

export interface FriendRequest {
  id: string;
  direction: "incoming" | "outgoing";
  user: LookupUser;
  createdAt: string;
}

export type InviteKind = "friend" | "group";

export interface Invite {
  token: string;
  url: string;
  kind: InviteKind;
  groupId: string | null;
  expiresAt: string;
}

export interface InvitePreview {
  token: string;
  kind: InviteKind;
  inviterName: string;
  groupId: string | null;
  groupName: string | null;
  memberCount: number | null;
  /** People added by name only, one of whom the person opening the invite may be. */
  guestSlots: { id: string; name: string }[];
  expiresAt: string;
  /** The person looking at it made it themselves. */
  mine: boolean;
}

export interface ClaimResult {
  friend: FriendAccount;
  groupId: string | null;
  claimedGuestId: string | null;
}

export interface ScreenshotReading {
  amountPaise: number | null;
  /** The 12-digit UPI reference, when one could be read. */
  utr: string | null;
  /** False when no server is connected, so nothing was read. */
  read: boolean;
}

export type ApiProblem = "offline" | "unauthorized" | "not-found" | "conflict" | "invalid" | "server";

/** Every failure of the API layer. `message` is written for the person using the app. */
export class ApiError extends Error {
  constructor(
    public problem: ApiProblem,
    message?: string,
  ) {
    super(message ?? API_MESSAGES[problem]);
    this.name = "ApiError";
  }
}

export const API_MESSAGES: Record<ApiProblem, string> = {
  offline: "No connection. Check the internet and try again.",
  unauthorized: "You have been signed out. Sign in again to continue.",
  "not-found": "That could not be found.",
  conflict: "That has already been done.",
  invalid: "Something in that request was not accepted. Check it and try again.",
  server: "The server had a problem. Try again in a moment.",
};

export const messageOf = (error: unknown): string => (error instanceof ApiError ? error.message : API_MESSAGES.server);

export interface VoiceInput {
  /** The recording on this phone, sent to the server to be read. */
  audioUri: string | null;
  /** Text the phone already heard; only the stand-in server uses it. */
  transcript: string | null;
  groupId: string | null;
  memberNames: string[];
}

export interface ProfilePatch {
  displayName?: string;
  username?: string | null;
  upiVpa?: string | null;
}

export type Reauth = { password: string } | { clerkToken: string };

export interface BackupCapabilities {
  enabled: boolean;
  supportedFormat: string;
  backupVersion: number;
  maxBytes: number;
  keepCount: number;
}

export interface BackupSnapshotMeta {
  id: string;
  formatVersion: number;
  sizeBytes: number;
  sha256: string;
  state: string;
  createdAt: string;
}

/** Everything the app asks of the server. The real client and the stand-in both implement it. */
export interface Api {
  signUpWithEmail(input: { email: string; password: string; displayName: string; termsAccepted?: boolean }): Promise<Session>;
  signInWithEmail(input: { email: string; password: string }): Promise<Session>;
  /** Exchanges a Clerk session token for a Paisa session. Clerk proved who this is (password, Google, or email code). */
  signInWithClerk(input: { token: string; termsAccepted?: boolean }): Promise<Session>;
  signOut(): Promise<void>;
  /** Exchanges the refresh token for new tokens. Null when the server no longer accepts it. The API layer calls this itself. */
  refreshTokens(refreshToken: string): Promise<Tokens | null>;
  /** Proves it is still the same person, right before something that cannot be undone. Returns a short-lived token. */
  reauthenticate(input: Reauth): Promise<string>;
  /** Asks for an emailed link to choose a new password. Answers the same whether or not the address has an account. */
  requestPasswordReset(email: string): Promise<void>;
  /** Emails a link that confirms my address. 400 when the server has no email set up. */
  requestEmailVerification(): Promise<void>;

  getMe(): Promise<ApiUser>;
  /** Records that this person has accepted the terms, so their records may be synced and shared. */
  acceptTerms(): Promise<ApiUser>;
  updateMe(patch: ProfilePatch): Promise<ApiUser>;
  exportMyData(): Promise<string>;
  clearAiHistory(): Promise<void>;
  deleteMe(reauthToken: string): Promise<void>;

  pushChange(entity: SyncEntity, idempotencyKey: string, expectedRevision?: number): Promise<{ revision?: number; kept?: string; unchanged?: boolean } | void>;
  /** Everything that changed on the server since `since` (the cursor of the last pull), for this person and what is shared with them. */
  pullSync(since?: string): Promise<PullPage>;
  listIncomingPayments(): Promise<IncomingPayment[]>;

  /** Whether photo reading is switched on at the server, asked before the person is asked for a photo. */
  aiCapabilities(): Promise<AiCapabilities>;
  parseVoice(input: VoiceInput): Promise<AiDraft>;
  parseReceipt(input: { imageUri: string | null; groupId: string | null }): Promise<AiDraft>;
  parseUpiScreenshot(input: { imageUri: string }): Promise<ScreenshotReading>;

  /** The current list of credit cards and what each gives back. Public: it says nothing about the person. */
  listCardOffers(): Promise<CardOffer[]>;
  /** Offers a card the person typed in to the shared list. Name, bank and rates only. */
  suggestCardOffer(suggestion: CardSuggestion): Promise<void>;

  listFriends(): Promise<FriendAccount[]>;
  listRequests(): Promise<FriendRequest[]>;
  /** Exact match only: an @username, a whole email address or a whole phone number. Null when nobody matches. */
  lookupUser(query: string): Promise<LookupUser | null>;
  sendFriendRequest(userId: string): Promise<FriendRequest>;
  answerRequest(id: string, answer: "accept" | "decline" | "block"): Promise<FriendAccount | null>;
  cancelRequest(id: string): Promise<void>;
  /** Blocks an accepted friend: no new requests or invites either way. Shared history stays as it was. */
  blockFriend(userId: string): Promise<void>;
  unblockFriend(userId: string): Promise<void>;
  /** Sends a report about a person or a shared entry to the owner for review. Nothing else is attached. */
  report(input: ReportInput): Promise<void>;

  createInvite(input: { kind: InviteKind; groupId: string | null; groupName: string | null; guestSlots: { id: string; name: string }[]; memberCount: number | null }): Promise<Invite>;
  getInvite(token: string): Promise<InvitePreview>;
  claimInvite(token: string, guestId: string | null): Promise<ClaimResult>;

  /** Optional managed encrypted cloud backup (disabled on server until approved and configured). */
  backupCapabilities(): Promise<BackupCapabilities>;
  listBackups(): Promise<BackupSnapshotMeta[]>;
  createBackup(envelopeJson: string, idempotencyKey: string): Promise<BackupSnapshotMeta>;
  downloadBackup(snapshotId: string): Promise<string>;
  deleteBackup(snapshotId: string): Promise<{ deleted: boolean; cleanup: "completed" | "pending" }>;
  deleteAllBackups(confirm: boolean): Promise<{ deleted: boolean; count: number; cleanup: "completed" | "pending" }>;

  /** Private opt-in sync for structured credit card bill summaries (never PDFs, passwords or raw text). */
  listCardBillReviews(): Promise<import("@/lib/paisa/cards/bill").CardBillReview[]>;
  saveCardBillReview(review: import("@/lib/paisa/cards/bill").CardBillReview, expectedRevision?: number): Promise<{ revision: number }>;
  deleteCardBillReview(id: string): Promise<void>;
}
