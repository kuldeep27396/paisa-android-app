import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { resetSync } from "@/lib/paisa/sync/sync";
import { act } from "@/lib/paisa/store";
import { onTokensRefreshed, onUnauthorized, setAuthTokens, USE_MOCK_API, type ApiUser, type Session } from "@/services/api";
import { setMockToken } from "@/services/mock";

import { SecureStore } from "./device/modules";

const KEY = "paisa.session.v1";

let session: Session | null = null;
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

export async function startSession(next: Session): Promise<void> {
  // A different account's server has none of this phone's records yet.
  if (session?.user.id !== next.user.id) act(resetSync);
  apply(next);
  await store.set(JSON.stringify(next)).catch(() => {});
}

export async function updateSessionUser(user: ApiUser): Promise<void> {
  if (!session) return;
  apply({ ...session, user });
  await store.set(JSON.stringify(session)).catch(() => {});
}

/** Signs out on this phone. What is saved on the phone stays. */
export async function endSession(): Promise<void> {
  apply(null);
  act(resetSync);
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
