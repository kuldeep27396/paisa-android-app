import { CARD_CATALOG } from "@/lib/paisa/cards/catalog";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { expensesCsv } from "@/lib/paisa/backup/csv";
import type { AiDraft, FriendAccount } from "@/lib/paisa/social";
import { getDb } from "@/lib/paisa/store";
import { todayIso } from "@/lib/paisa/utils/date";
import { uuid } from "@/lib/paisa/utils/ids";
import { ruleParseExpense } from "@/lib/paisa/voice/ruleParser";
import { tokenizeTranscript } from "@/lib/paisa/voice/tokenize";

import { inviteUrl, lookupKind } from "./config";
import { ApiError, type Api, type ApiUser, type FriendRequest, type Invite, type InvitePreview, type LookupUser, type ReportInput, type Session } from "./types";

// A stand-in for the FastAPI server, used while USE_MOCK_API is on. It lives on this phone, answers after a short
// pause like a real server would, and sends nothing anywhere. Its people are made up and say so in their names.

const KEY = "paisa.mock-server.v1";
const PAUSE_MS = 350;
const INVITE_DAYS = 7;

interface MockUser extends ApiUser { password: string | null; token: string }
interface MockState {
  users: MockUser[];
  friends: FriendAccount[];
  requests: FriendRequest[];
  blocked: string[];
  reports: (ReportInput & { userId: string })[];
  invites: (Invite & { inviterName: string; groupName: string | null; memberCount: number | null; guestSlots: { id: string; name: string }[] })[];
}

/** Made-up accounts, so the exact-match lookup and the requests list can be tried before a server exists. */
const DIRECTORY: (FriendAccount & { email: string; phone: string })[] = [
  { userId: "demo-user-1", displayName: "Meera (demo)", username: "meera_demo", upiVpa: "meera@exampleupi", email: "meera@example.com", phone: "+919000000001" },
  { userId: "demo-user-2", displayName: "Arjun (demo)", username: "arjun_demo", upiVpa: "arjun@exampleupi", email: "arjun@example.com", phone: "+919000000002" },
];

let state: MockState | null = null;
let currentToken: string | null = null;
const seenKeys = new Set<string>();

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, PAUSE_MS));
const fresh = (): MockState => ({ users: [], friends: [], requests: [], blocked: [], reports: [], invites: [] });

async function load(): Promise<MockState> {
  if (state) return state;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    state = raw ? { ...fresh(), ...(JSON.parse(raw) as MockState) } : fresh();
  } catch {
    state = fresh();
  }
  return state;
}
const save = () => AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});

/** The session module tells the stand-in which token is signed in, the way a real request would carry it. */
export function setMockToken(token: string | null): void {
  currentToken = token;
}

async function signedIn(): Promise<{ s: MockState; me: MockUser }> {
  await pause();
  const s = await load();
  const me = s.users.find((u) => u.token === currentToken);
  if (!me) throw new ApiError("unauthorized");
  return { s, me };
}

const publicUser = ({ password: _password, token: _token, ...rest }: MockUser): ApiUser => rest;
const asSession = (u: MockUser): Session => ({ token: u.token, refreshToken: `mock-refresh-${u.id}`, user: publicUser(u) });
const asLookup = ({ userId, displayName, username }: LookupUser): LookupUser => ({ userId, displayName, username });
const asFriend = ({ userId, displayName, username, upiVpa }: FriendAccount): FriendAccount => ({ userId, displayName, username, upiVpa });

function newUser(s: MockState, input: Omit<MockUser, "id" | "token" | "username" | "upiVpa">): MockUser {
  const created: MockUser = { ...input, id: uuid(), token: `mock-${uuid()}`, username: null, upiVpa: null };
  s.users.push(created);
  // A first request to answer, so Accept, Decline and Block can be tried.
  const from = DIRECTORY[1];
  if (from && !s.requests.some((r) => r.user.userId === from.userId)) s.requests.push({ id: uuid(), direction: "incoming", user: asLookup(from), createdAt: new Date().toISOString() });
  return created;
}

const sampleDraft = (source: "voice" | "receipt", groupId: string | null): AiDraft => ({
  title: source === "receipt" ? "Sample bill" : null, amountPaise: source === "receipt" ? 124000 : null, currency: "INR", payer: "me",
  splitMethod: "equal", participants: [], groupId, date: todayIso(), source, sample: true,
  // The stand-in bill has a category and lines, so the form's pre-filled category and split by items can be tried.
  category: source === "receipt" ? "Food & Drink" : null,
  lineItems: source === "receipt" ? [{ name: "Paneer tikka", amountPaise: 42000 }, { name: "Dal makhani", amountPaise: 36000 }, { name: "Butter naan", amountPaise: 16000 }, { name: "Sweet lassi", amountPaise: 30000 }] : [],
});

export const mockApi: Api = {
  async signUpWithEmail({ email, password, displayName, termsAccepted }) {
    await pause();
    const s = await load();
    const address = email.trim().toLowerCase();
    if (s.users.some((u) => u.email === address)) throw new ApiError("conflict", "An account with this email already exists. Sign in instead.");
    const created = newUser(s, { email: address, password, displayName: displayName.trim() || address.split("@")[0] || "You", provider: "email", emailVerified: true, termsAcceptedAt: termsAccepted ? new Date().toISOString() : null });
    await save();
    return asSession(created);
  },
  async signInWithEmail({ email, password }) {
    await pause();
    const s = await load();
    const found = s.users.find((u) => u.email === email.trim().toLowerCase());
    if (!found || found.password !== password) throw new ApiError("invalid", "That email and password don't match an account.");
    return asSession(found);
  },
  async signInWithClerk(input) {
    await pause();
    const s = await load();
    const found =
      s.users.find((u) => u.provider === "clerk") ??
      newUser(s, { email: "you@example.com", password: null, displayName: "Demo account", provider: "clerk", emailVerified: true, termsAcceptedAt: input.termsAccepted ? new Date().toISOString() : null, clerkId: "user_demo_clerk" });
    if (input.termsAccepted && !found.termsAcceptedAt) found.termsAcceptedAt = new Date().toISOString();
    await save();
    return asSession(found);
  },
  async signOut() {
    await pause();
  },
  async refreshTokens(refreshToken) {
    // The stand-in's sign-in never runs out, so the same tokens come back.
    return currentToken ? { token: currentToken, refreshToken } : null;
  },
  async requestPasswordReset() {
    // The stand-in sends no email; the screen says what a real server would do.
    await pause();
  },
  async requestEmailVerification() {},
  async reauthenticate(input) {
    const { me } = await signedIn();
    if ("password" in input && me.password !== input.password) throw new ApiError("invalid", "That password is not right.");
    if ("clerkToken" in input && (!me.clerkId || input.clerkToken !== `mock-clerk-${me.id}`)) throw new ApiError("invalid", "That is a different account.");
    return `mock-reauth-${uuid()}`;
  },

  async getMe() {
    return publicUser((await signedIn()).me);
  },
  async acceptTerms() {
    const { s, me } = await signedIn();
    if (!me.termsAcceptedAt) me.termsAcceptedAt = new Date().toISOString();
    await save();
    return publicUser(me);
  },
  async updateMe(patch) {
    const { s, me } = await signedIn();
    if (patch.username && s.users.some((u) => u.id !== me.id && u.username === patch.username)) throw new ApiError("conflict", "That username is taken.");
    if (patch.username && DIRECTORY.some((d) => d.username === patch.username)) throw new ApiError("conflict", "That username is taken.");
    if (patch.displayName !== undefined) me.displayName = patch.displayName;
    if (patch.username !== undefined) me.username = patch.username;
    if (patch.upiVpa !== undefined) me.upiVpa = patch.upiVpa;
    await save();
    return publicUser(me);
  },
  async exportMyData() {
    await signedIn();
    return expensesCsv(getDb());
  },
  async clearAiHistory() {
    await signedIn();
  },
  async deleteMe() {
    const { s, me } = await signedIn();
    s.users = s.users.filter((u) => u.id !== me.id);
    s.friends = [];
    s.requests = [];
    s.invites = [];
    s.blocked = [];
    await save();
  },

  async pushChange(_entity, idempotencyKey) {
    const { me } = await signedIn();
    if (!me.termsAcceptedAt) throw new ApiError("invalid", "Accept the Terms to sync your records.");
    // A repeated key is a retry of a write the server already has: accepted, applied once.
    seenKeys.add(idempotencyKey);
  },
  async pullSync(since) {
    await signedIn();
    // Nobody else writes to the stand-in, so there is never anything new: an empty page with a fresh cursor.
    return { cursor: since ?? new Date().toISOString(), people: [], groups: [], expenses: [], settlements: [], has_more: false };
  },
  async listIncomingPayments() {
    await signedIn();
    return [];
  },

  async aiCapabilities() {
    // The stand-in reads no photo for real; the sample bill button is the only reading it offers.
    return { receiptReading: false, screenshotReading: false };
  },
  async parseVoice({ transcript, groupId }) {
    await pause();
    if (!transcript?.trim()) return sampleDraft("voice", groupId);
    const db = getDb();
    const read = ruleParseExpense(tokenizeTranscript(transcript), { today: todayIso(), meId: db.settings.meId ?? "", groupId, accounts: [], categories: [], members: [] });
    return { ...sampleDraft("voice", groupId), title: read.description === "Expense" ? null : read.description, amountPaise: read.amountPaise, date: read.date ?? todayIso(), sample: false };
  },
  async parseReceipt({ groupId }) {
    await pause();
    return sampleDraft("receipt", groupId);
  },
  async parseUpiScreenshot() {
    await pause();
    return { amountPaise: null, utr: null, read: false };
  },

  async listCardOffers() {
    return [...CARD_CATALOG];
  },
  async suggestCardOffer() {},

  async listFriends() {
    return [...(await signedIn()).s.friends];
  },
  async listRequests() {
    return [...(await signedIn()).s.requests];
  },
  async lookupUser(query) {
    const { s, me } = await signedIn();
    const kind = lookupKind(query);
    const text = query.trim().toLowerCase();
    if (!kind) return null;
    const hit = DIRECTORY.find((d) => (kind === "username" ? `@${d.username}` === text : kind === "email" ? d.email === text : d.phone === text.replace(/[\s-]/g, "")));
    if (!hit || s.blocked.includes(hit.userId) || hit.userId === me.id) return null;
    return asLookup(hit);
  },
  async sendFriendRequest(userId) {
    const { s } = await signedIn();
    const target = DIRECTORY.find((d) => d.userId === userId);
    if (!target) throw new ApiError("not-found");
    if (s.friends.some((f) => f.userId === userId)) throw new ApiError("conflict", "You are already friends.");
    const existing = s.requests.find((r) => r.user.userId === userId);
    if (existing) throw new ApiError("conflict", existing.direction === "incoming" ? "They have already asked you. Accept their request below." : "You have already asked them.");
    const request: FriendRequest = { id: uuid(), direction: "outgoing", user: asLookup(target), createdAt: new Date().toISOString() };
    s.requests.push(request);
    await save();
    return request;
  },
  async answerRequest(id, answer) {
    const { s } = await signedIn();
    const request = s.requests.find((r) => r.id === id && r.direction === "incoming");
    if (!request) throw new ApiError("not-found");
    s.requests = s.requests.filter((r) => r.id !== id);
    if (answer === "block") s.blocked.push(request.user.userId);
    // Only now, once accepted, does the friend's UPI ID come with them.
    const accepted = answer === "accept" ? asFriend(DIRECTORY.find((d) => d.userId === request.user.userId) ?? { ...request.user, upiVpa: null }) : null;
    if (accepted) s.friends.push(accepted);
    await save();
    return accepted;
  },
  async cancelRequest(id) {
    const { s } = await signedIn();
    s.requests = s.requests.filter((r) => r.id !== id);
    await save();
  },
  async blockFriend(userId) {
    const { s } = await signedIn();
    if (!s.blocked.includes(userId)) s.blocked.push(userId);
    s.friends = s.friends.filter((f) => f.userId !== userId);
    s.requests = s.requests.filter((r) => r.user.userId !== userId);
    await save();
  },
  async unblockFriend(userId) {
    const { s } = await signedIn();
    s.blocked = s.blocked.filter((id) => id !== userId);
    await save();
  },
  async report(input) {
    const { s, me } = await signedIn();
    s.reports.push({ ...input, userId: me.id });
    await save();
  },

  async createInvite({ kind, groupId, groupName, guestSlots, memberCount }) {
    const { s, me } = await signedIn();
    const token = uuid().replace(/-/g, "").slice(0, 22);
    const invite = { token, url: inviteUrl(token), kind, groupId, expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(), inviterName: me.displayName, groupName, memberCount, guestSlots };
    s.invites.push(invite);
    await save();
    return invite;
  },
  async getInvite(token) {
    await pause();
    const s = await load();
    const invite = s.invites.find((i) => i.token === token);
    if (!invite || new Date(invite.expiresAt).getTime() < Date.now()) throw new ApiError("not-found", "This invite has expired or was never made. Ask for a new one.");
    const preview: InvitePreview = { token, kind: invite.kind, inviterName: invite.inviterName, groupId: invite.groupId, groupName: invite.groupName, memberCount: invite.memberCount, guestSlots: invite.guestSlots, expiresAt: invite.expiresAt, mine: true };
    return preview;
  },
  async claimInvite() {
    await signedIn();
    // On the stand-in every invite was made on this phone, so there is nobody else to accept it.
    throw new ApiError("conflict", "This is your own invite. Send it to a friend and they can accept it on their phone.");
  },

  async backupCapabilities() {
    return { enabled: false, supportedFormat: "locked-backup", backupVersion: 1, maxBytes: 4_000_000, keepCount: 3 };
  },
  async listBackups() {
    await signedIn();
    return [];
  },
  async createBackup() {
    throw new ApiError("unavailable", "Cloud backup is not switched on in this version yet.");
  },
  async downloadBackup() {
    throw new ApiError("not-found", "That backup could not be found.");
  },
  async deleteBackup() {
    return { deleted: true, cleanup: "completed" as const };
  },
  async deleteAllBackups() {
    return { deleted: true, count: 0, cleanup: "completed" as const };
  },

  async listCardBillReviews() {
    return [];
  },
  async saveCardBillReview() {
    return { revision: 1 };
  },
  async deleteCardBillReview() {},
};
