# Google Drive backup (deferred until after the beta)

Drive backup is off in the beta build — `GOOGLE_CLIENT_ID` is empty in `apps/android/lib/paisa/drive/config.ts`, and the app shows it as unavailable. It is not part of sign-in: sign-in now goes through Clerk (email code, Google through Clerk, or Clerk password) or the built-in email and password.

If you switch Drive backup on later, it needs its own Google Cloud setup separate from Clerk:

1. **Turn on Drive.** APIs & Services → Library → search "Google Drive API" → Enable.
2. **Describe the app.** Google Auth Platform → Branding: app name "Paisa", your support email, and the privacy policy link `https://paisa-pals.vercel.app/privacy-policy`.
3. **Who can use it.** Audience: External, then Publish app.
4. **What Paisa may do.** Data access → Add scopes → tick `.../auth/drive.file`.
5. **Create the client.** Android client, package `app.pb4a59ab3ebd447d6b6805a593f9fb4e4`, with the SHA-1 fingerprint of the key that signs the installed build (Play app-signing key for Play installs).
6. **Copy the Client ID** into `GOOGLE_CLIENT_ID` in `apps/android/lib/paisa/drive/config.ts` (or `EXPO_PUBLIC_GOOGLE_CLIENT_ID` at build time). It is public, not a secret.

Drive backup sends an encrypted file straight from the phone to the person's own Google Drive — never through your server, and never with your passphrase. Re-test the installed-device backup/restore round trip before switching it on.
