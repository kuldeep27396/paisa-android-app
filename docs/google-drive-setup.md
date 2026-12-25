# Google sign-in and the Drive backup: switching them on

Paisa signs people in to Google directly from the phone, so Google needs to know the app. This is free and takes about ten minutes at https://console.cloud.google.com. Until it is done, the app honestly shows Google sign-in and the Drive backup as not switched on — that is the expected state, not a bug.

1. **New project.** Create a project and name it "Paisa".
2. **Turn on Drive.** APIs & Services → Library → search "Google Drive API" → Enable.
3. **Describe the app.** Google Auth Platform → Branding: app name "Paisa", your support email, and the privacy policy link `https://paisa-pals.vercel.app/privacy-policy`.
4. **Who can use it.** Google Auth Platform → Audience: choose **External**, then press **Publish app**. If it stays in "Testing", Google signs everyone out after 7 days.
5. **What Paisa may do.** Google Auth Platform → Data access → Add scopes → tick `.../auth/drive.file` ("See, edit, create and delete only the specific Google Drive files you use with this app").
6. **Create the ID, once per signing certificate.** Google Auth Platform → Clients → Create client:
   - Application type: **Android**
   - Package name: `app.pb4a59ab3ebd447d6b6805a593f9fb4e4`
   - SHA-1 certificate fingerprint: the fingerprint of the key that signs the build being installed.
     - For test builds signed with your own keystore (including the debug-key APK on GitHub Actions), that key's SHA-1: `keytool -list -v -keystore <keystore> -alias <alias>`.
     - For builds installed from Google Play, the **Play app-signing** key's SHA-1 (Play Console → Test and release → Setup → App signing), not your upload key's — Play re-signs the app with its own key before delivering it.
     - One Android client per fingerprint is fine; the server accepts a comma-separated list of client IDs.
   - The app's browser sign-in comes back to `app.pb4a59ab3ebd447d6b6805a593f9fb4e4:/oauth2redirect` (its package name as the scheme). Google's current installed-app guidance does not support arbitrary custom URI schemes on Android, so check what the console offers for this client type when you create it: if it asks for authorised redirect URIs, enter exactly that value; if the Android client type offers no such field and sign-in then fails with `invalid_request`, the flow has to move to a supported installed-app method (for example Credential Manager) before it can be switched on. Do not switch the app on until a real install has completed the round trip.
7. **Copy the Client ID(s).** Each ends in `.apps.googleusercontent.com`. It is public, not a secret:
   - Put it in `GOOGLE_CLIENT_IDS` on the server (comma-separated when there are several), so the server accepts ID tokens minted for it.
   - Put it in the app build: either fill it into `GOOGLE_CLIENT_ID` in `apps/android/lib/paisa/drive/config.ts`, or set `EXPO_PUBLIC_GOOGLE_CLIENT_ID` in the build environment. The committed line is the simpler path for Play builds.
8. **Prove it on a phone before calling it on:** fresh install → Google sign-in creates/signs into the right account → sign out → Google sign-in again → Drive backup to the "Paisa Backups" folder → wipe the app's data → restore from Drive over a slow connection → records back, wrong passphrase refused with the current book untouched. Record the result in `docs/beta-test-results.md`.

Switching Google sign-in on also switches on Google re-authentication for account deletion; test that too (delete a throwaway account).
