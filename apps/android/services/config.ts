/**
 * The address of the hosted FastAPI server. This is the one line to change when the server moves; the app is then
 * built against it. The EXPO_PUBLIC_API_BASE_URL setting, when given, wins over it. Must be https: Android refuses
 * plain http in an installed app. EXPO_PUBLIC_USE_MOCK_API=true builds the app on stand-in data instead.
 */
export const SERVER_ADDRESS = "https://paisa-server.vercel.app";

/** The address the app uses, without a trailing slash. Empty when the app runs on stand-in data. */
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_BASE_URL || SERVER_ADDRESS).replace(/\/+$/, "");

/**
 * True while the app runs on the stand-in server that lives on this phone. It is on whenever no server address
 * is set, and can be forced on with EXPO_PUBLIC_USE_MOCK_API=true.
 */
export const USE_MOCK_API = API_BASE_URL === "" || process.env.EXPO_PUBLIC_USE_MOCK_API === "true";

/**
 * Clerk's publishable key (pk_test_… or pk_live_…), set at build time. Empty keeps Clerk switched off:
 * the app then offers only the built-in email/password and direct Google sign-in, exactly as before.
 */
export const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
export const clerkConfigured: boolean = CLERK_PUBLISHABLE_KEY !== "" && !USE_MOCK_API;

/** Invite links open this website, which hands over to the app. */
export const INVITE_BASE_URL = (process.env.EXPO_PUBLIC_INVITE_BASE_URL ?? "https://paisa-pals.vercel.app").replace(/\/+$/, "");

export const inviteUrl = (token: string): string => `${INVITE_BASE_URL}/invite/${encodeURIComponent(token)}`;

/** Lookups take a whole @username, email address or phone number, never part of one. */
export function lookupKind(query: string): "username" | "email" | "phone" | null {
  const text = query.trim();
  if (/^@[a-z0-9_]{3,30}$/i.test(text)) return "username";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text)) return "email";
  if (/^\+?\d{10,15}$/.test(text.replace(/[\s-]/g, ""))) return "phone";
  return null;
}

export const isValidUsername = (value: string): boolean => /^[a-z0-9_]{3,30}$/.test(value);
export const isValidEmail = (value: string): boolean => lookupKind(value) === "email";
export const MIN_PASSWORD = 8;
