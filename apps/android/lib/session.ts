import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { sweepStatementPdfCache } from "@/lib/device/cardBill";
import { activateBook, GUEST_OWNER } from "@/lib/paisa/store";
import { onTokensRefreshed, onUnauthorized, setAuthTokens, USE_MOCK_API, type ApiUser, type Session } from "@/services/api";
import { setMockToken } from "@/services/mock";

import { SecureStore } from "./device/modules";

const KEY = "paisa.session.v1";

let session: Session | null = null;
let signInPending = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => {
  for (const listener of listeners) listener();
};

export const isSignInPending = (): boolean => signInPending;
export function setSignInPending(pending: boolean): void {
  if (signInPending === pending) return;
  signInPending = pending;
  emit();
}
export function useSignInPending(): boolean {
  return useSyncExternalStore(subscribe, isSignInPending, isSignInPending);
}

function apply(next: Session | null) {
  session = next;
  setAuthTokens(next?.token ?? null, next?.refreshToken ?? null);
  if (USE_MOCK_API) setMockToken(next?.token ?? null);
  emit();
}

// Both tokens are kept together in the phone's protected storage. Quick view has none, so it uses the browser's own storage there.
const store = {
  get: () => (SecureStore ? SecureStore.getItemAsync(KEY) : Platform.OS === "web" ? AsyncStorage.getItem(KEY) : Promise.resolve(null)),
  set: (value: string) => (SecureStore ? SecureStore.setItemAsync(KEY, value) : Platform.OS === "web" ? AsyncStorage.setItem(KEY, value) : Promise.resolve()),
  clear: () => (SecureStore ? SecureStore.deleteItemAsync(KEY) : AsyncStorage.removeItem(KEY)),
};

/** Reads the saved sign-in when the app opens, so the person stays signed in. */
export async function hydrateSession(): Promise<void> {
  try {
    const raw = await store.get();
    if (raw) apply(JSON.parse(raw) as Session);
  } catch {
    // Unreadable: the person is asked to sign in again when they next need to.
  }
}

export const getSession = (): Session | null => session;
export function useSession(): Session | null {
  return useSyncExternalStore(subscribe, getSession, getSession);
}

export type BookMode = "switch" | "attachGuest" | "swapGuest";

/**
 * Signs in. The book that opens is this account's own: the previous account's book is put away
 * untouched, and the guest book is only attached when the person chose it at sign-in (`mode`).
 * Coming back to an account that was signed out keeps its sync cursor and unsent changes.
 */
export async function startSession(next: Session, mode: BookMode = "switch"): Promise<void> {
  if (session?.user.id !== next.user.id) {
    // The book switches before the tokens do, so nothing can be sent under the new sign-in from the old book.
    const opened = await activateBook(next.user.id, mode);
    if (!opened.ok) {
      throw new Error(
        opened.reason === "damaged"
          ? "Your saved records for this account could not be read. Nothing was changed."
          : "Your saved records for this account could not be opened just now. Try again.",
      );
    }
  }
  apply(next);
  await store.set(JSON.stringify(next)).catch(() => {});
}

export async function updateSessionUser(user: ApiUser): Promise<void> {
  // An answer that left for the previous account must not land on this one.
  if (!session || session.user.id !== user.id) return;
  apply({ ...session, user });
  await store.set(JSON.stringify(session)).catch(() => {});
}

/** Signs out on this phone. This account's book is put away whole and the guest book opens; nothing is deleted. */
export async function endSession(opts: { skipBookSwitch?: boolean } = {}): Promise<void> {
  void sweepStatementPdfCache();
  if (!session) {
    apply(null);
    await store.clear().catch(() => {});
    return;
  }
  apply(null);
  if (!opts.skipBookSwitch) {
    await activateBook(GUEST_OWNER, "switch", { hideOnFailure: true }).catch(() => {});
  }
  await store.clear().catch(() => {});
}

// The server refusing the refresh token, or a request again after renewing, signs the person out here too.
onUnauthorized(() => void endSession());

// A silent renewal: the new pair replaces the old one in memory and in the protected storage.
onTokensRefreshed((tokens) => {
  if (!session) return;
  apply({ ...session, token: tokens.token, refreshToken: tokens.refreshToken });
  void store.set(JSON.stringify(session)).catch(() => {});
});
