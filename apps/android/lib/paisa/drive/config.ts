/**
 * The Google sign-in ID of the app's Android client (ends in .apps.googleusercontent.com). It is public, not a secret.
 * Set EXPO_PUBLIC_GOOGLE_CLIENT_ID when building, or fill it in here. While it is empty, Google
 * sign-in and the Drive backup show as not switched on. See docs/google-drive-setup.md.
 */
export const GOOGLE_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '';
