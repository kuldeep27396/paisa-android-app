import { PRIVACY_CONTACT } from "@/lib/privacy-policy";

/**
 * The address of the hosted FastAPI server. Change this one line when the server moves, and the same line in
 * apps/android/services/config.ts. Empty: the pages work without a server.
 */
export const SERVER_ADDRESS = "https://paisa-server.vercel.app";

export const WEBSITE_URL = "https://paisa-pals.vercel.app";
export const APP_NAME = "Paisa";
export const DEVELOPER_NAME = "Kuldeep Pal";
export const DEVELOPER_WEBSITE = "https://www.kuldeep-pal.in/";
export const DEVELOPER_WEBSITE_LABEL = "www.kuldeep-pal.in";
export const CONTACT_EMAIL = PRIVACY_CONTACT;
export const ANDROID_PACKAGE = "app.pb4a59ab3ebd447d6b6805a593f9fb4e4";
export const APP_SCHEME = "pb4a59ab3ebd447d6b6805a593f9fb4e4";
export const PLAY_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

/** Repository link shown on the homepage for contributors. */
export const REPO_PUBLIC = true;
export const REPO_URL = "https://github.com/kuldeep27396/paisa-android-app";
export const RELEASES_URL = `${REPO_URL}/releases`;

/**
 * Direct signed APK download URL attached by `.github/workflows/android-release.yml`.
 * Flip `DIRECT_APK_READY = true` once the first signed GitHub Release is published so the button never 404s.
 */
export const DIRECT_APK_READY = false;
export const DIRECT_APK_URL = `${REPO_URL}/releases/latest/download/paisa.apk`;

export function activeDirectApkUrl(): string | null {
  return DIRECT_APK_READY ? DIRECT_APK_URL : null;
}

/** Flip only after a public Google Play listing is verified signed out on Android. */
export const PLAY_PUBLIC = false;
export const PLAY_LISTING_URL = "";

export function activePlayListingUrl(): string | null {
  if (!PLAY_PUBLIC) return null;
  return PLAY_LISTING_URL.trim() || PLAY_URL;
}
