# Roadmap

Reviewed on 25 Dec 2026. Built: the phone app (`apps/android/`, 289 tests), the public website pages (root), the FastAPI server (`apps/backend/`, 92 tests — now also run on PostgreSQL in CI, with migration tests), and the Google Play pack (`play-store/`). A browser copy of the phone app was tried against the server: sign-up, sync of an expense, a friend request and a second phone all worked; the 25 Dec production smoke (33/33) is recorded in `docs/beta-test-results.md`. Per-account books on the phone, terms acceptance, blocking/reporting, the owner deletion/report queues and a Play bundle workflow landed on 25 Dec; see `docs/beta-operations.md`. On-device two-stage OCR (`expo-text-extractor` + pure Indian receipt/UPI rules + optional `Qwen3-0.6B` gap-fill, `n_ctx: 1024`), Wi-Fi-only background model download with opt-out on delete, and rules-first voice parsing with AI fallback landed later on 25 Dec.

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
