# Android App Links for invite links

`public/.well-known/assetlinks.json` is what lets Android open `https://<your site>/invite/<token>` straight in
Paisa instead of the browser. JSON cannot hold comments, so the notes that would sit inside the file are here.

The file is a **placeholder** until the fingerprint is filled in. Until then Android does not verify the link and
shows the website's invite page, which still works and hands over to the app.

## What to fill in

| Field | Value | Status |
| --- | --- | --- |
| `package_name` | `app.pb4a59ab3ebd447d6b6805a593f9fb4e4` | Filled in. It is `android.package` in `apps/android/app.json`. Change both together if the package id ever changes. |
| `sha256_cert_fingerprints` | The SHA-256 fingerprint of the certificate the installed app is signed with, as 32 colon-separated pairs, e.g. `14:6D:E9:…:B3` | **Placeholder.** Replace `REPLACE_WITH_THE_SHA256_FINGERPRINT_OF_YOUR_SIGNING_CERTIFICATE`. |

## Where the fingerprint comes from

- **App installed from Google Play (Play App Signing):** Play Console → your app → Test and release → Setup → App
  signing (called App integrity in some console versions) → "App signing key certificate" → SHA-256. This is the one
  that matters for people who install from Play. The same page offers a ready-made `assetlinks.json` snippet.
- **An APK you signed yourself:** `keytool -list -v -keystore <your.keystore> -alias <alias>` and copy the SHA256 line.
- You can list more than one fingerprint in the array (for example the Play key and your own upload key for test builds).

## After filling it in

1. Publish the website again, then check `https://<your site>/.well-known/assetlinks.json` opens and shows the JSON.
2. The app must also claim the links. `apps/android/app.json` already has an `intentFilters` entry for
   `https://paisa-pals-spending-circle.lovable.app` with path prefix `/invite`. Check that it has `"autoVerify": true`
   and, if the website moves to another domain, change the `host` there and `EXPO_PUBLIC_INVITE_BASE_URL`.
3. Changes to `app.json` need a new build of the app before they take effect.
4. Verify on a phone: `adb shell pm get-app-links app.pb4a59ab3ebd447d6b6805a593f9fb4e4` should say `verified` for the host.
