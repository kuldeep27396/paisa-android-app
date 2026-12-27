# Roadmap

**27 Dec 2026 · Salary month:** implemented in Android and marked as upcoming on the homepage. The start day stays on the phone. Verify the picker, upgrade, report dates, reminders and restore on real devices. Keep the download pinned to `v1.0.0-beta.2` until a signed replacement passes upgrade, digest and public download checks. Then update the link and remove the upcoming notices.

Reviewed on 25 Dec 2026. Built and hardened through the 9-task beta repair pass (`d2f8b3f..66db6c0`), backend security hardening (`fd497e7`), launch-readiness pass (`4cf5409..7a7e597`), and the statement-PDF + cloud-backup hardening pass: bundled `paisa-pdf-reader` (`pdfbox-android` Apache-2.0, local-only, `CARD_BILL_SYNC_UI_ENABLED = false` in first PDF APK, crash/sign-out/owner cache sweep), official `vercel-blob` SDK adapter with `object_url` (`0013`) + Hobby-safe cost limits + SHA-256 checks + `CloudBackup.tsx` + cross-runtime AES-256-GCM restore rehearsal fixture + scheduled `ops-cleanup.yml` (still `BACKUP_STORAGE_PROVIDER=none`), Voice & on-device AI flow showcased on `/` and `README.md`, and tag-pinned `DIRECT_APK_TAG` gating. Still open for release: real-phone checks (including Indian bank statement PDFs, `expo-document-picker` cache cleanup, upgrade rehearsal & Task 20 benchmarks), publishing the first signed GitHub Release APK, switching repo visibility to Public if desired, completing & uploading the Play bundle `.aab`, Play App Signing SHA-256 for `assetlinks.json`, Clerk `production` custom domain, publishing the staged Vercel WAF draft rule, owner decisions on license/commercial Vercel plan/managed Blob enablement, and legal/Hindi reviews.

## Open
- Server: try a local model (`AI_PROVIDER=local`, Ollama) on real bill photos
- Card reward rates are unverified estimates, now also served from `GET /api/v1/card-offers`; replace with figures checked against issuer terms, and review offered cards from the `card_suggestions` table before publishing them
- Hindi: the spoken example sentences and the built-in card conditions are still English; a few lines with changing parts may have been missed

## Waiting on the user, in order
1. Install a build on a real Android phone and try it (list at the end of `play-store/form-answers.md`): the debug APK from the "Android APK" workflow for now, or a Play internal build once the upload-key secrets are set. No Android SDK is needed on your Mac either way
2. A test account (email and password) created in the app on the live server, for Google's reviewers
3. The first upload to Play, then the SHA-256 signing fingerprint from Play Console for `public/.well-known/assetlinks.json` (docs/android-app-links.md); until then invite links open the website first
4. An email service's SMTP details on the server (the `SMTP_*` variables on the `paisa-server` project), so "Forgot password" and "Confirm your email" send their links
5. Clerk sign-in (email code, Google through Clerk, or Clerk password): Clerk keys still wait on you — see `docs/beta-operations.md` for the setup steps. Direct Google sign-in was removed; Clerk covers Google.
6. Bill photos are not read on the hosted server (`AI_PROVIDER=none`, since Vercel cannot run the local model). Decide whether to host the model somewhere or to leave reading off
7. A read of the terms and privacy policy by someone qualified (the policy now says where the data is kept); a Hindi speaker's read of the Hindi wording
