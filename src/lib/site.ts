import { PRIVACY_CONTACT } from "@/lib/privacy-policy";

/**
 * The address of the hosted FastAPI server. Change this one line when the server moves, and the same line in
 * apps/android/services/config.ts. Empty: the pages work without a server.
 */
export const SERVER_ADDRESS = "https://paisa-server.vercel.app";

export const APP_NAME = "Paisa";
export const DEVELOPER_NAME = "Kuldeep Pal";
export const CONTACT_EMAIL = PRIVACY_CONTACT;
export const ANDROID_PACKAGE = "app.pb4a59ab3ebd447d6b6805a593f9fb4e4";
export const APP_SCHEME = "pb4a59ab3ebd447d6b6805a593f9fb4e4";
export const PLAY_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;
