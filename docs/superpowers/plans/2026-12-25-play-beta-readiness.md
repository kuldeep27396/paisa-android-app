# Play Beta Readiness Plan

> **Status:** Proposed on 25 December 2026. Repository implementation landed on 25 December 2026 (per-account books, durable saves, terms/report/block/rate safeguards, owner deletion/report queues, CI incl. PostgreSQL + migrations, Play bundle workflow, honest availability/feedback UX, Play-material and operations docs). Still open and marked below: real-device validation and every owner input (Play signing/secrets, Google SHA-1s and client ID, SMTP, hosted photo reader, Hindi review, reviewer account, tester recruitment). The production API/DB smoke (package 0, server half) passed 33/33; see `docs/beta-test-results.md`.
> **For agentic workers:** Use `executing-plans` after the owner approves this scope. Complete and verify one work package at a time. Delegate only when explicitly requested.

**Goal:** Ship a trustworthy Paisa build through Google Play internal testing, then a closed beta, with every connected app/server/database feature working end to end.

**Architecture:** Keep the local-first phone book, existing pure rules, typed API clients, and FastAPI server. Fix account ownership and persistence at their shared boundaries. Use installed real phones to verify local devices, API calls, and PostgreSQL together. Build signed releases in GitHub Actions; continue deploying the website and server through GitHub pushes to Vercel.

**Tech stack:** The repository's existing Expo/React Native phone app, Bun rule tests, FastAPI/SQLAlchemy/Alembic server, PostgreSQL, public website, GitHub Actions, and existing Google OAuth implementation.

**Spec and evidence:** `CONTEXT.md`, `docs/product.md`, `docs/north-star.md`, `docs/api-contract.md`, `roadmap.md`, `play-store/`, and the source files cited below. Baseline: `e5550a8`. Public requirements were read on 25 December 2026; links are at the end.

## Global constraints

- Preserve existing features and saved records. Deferring an integration means an honest unavailable state, not deleting its implementation.
- Money stays in whole paise; app rules stay under `apps/android/lib/paisa/` with tests.
- An offline or signed-out user can still record expenses. No account may silently inherit another account's book.
- Audio stays on the phone. Bill photos may be read only by an owner-hosted model; no outside AI provider without the owner's decision.
- Keep no ads, analytics, attribution, or SMS reading. Feedback is deliberately submitted by the tester.
- Use the existing UI kit, English/Hindi dictionary, and dark/light theme conventions.
- Every API change reaches the contract, server, phone and website clients where applicable, and tests.
- Cloud builds must not require installing the Android SDK on the owner's Mac.
- Keep package ID `app.pb4a59ab3ebd447d6b6805a593f9fb4e4`. Inspect existing Play state before changing signing keys or choosing a version code.
- Test databases are disposable and separate from the live Neon database. The current pytest fixture drops and recreates tables.

## Recommendation

Ship and verify the existing core end to end: manual/typed/voice expenses, splits, groups and friends, offline use and sync, UPI hand-off with manual confirmation, budgets, insights, export/backup, and app lock.

The main work before beta is reliability and release completion, rather than more finance features.

For the first closed beta, include Google sign-in. Include the optional Google Drive backup only after its signed-device restore flow is tested.

Keep bill and payment-screenshot reading unavailable until an owner-hosted reader is ready. Manual entry stays usable.

Optional on-device AI remains optional and must fail gracefully on unsupported or low-memory phones. Card estimates remain explicitly estimates; verify the starter rates and disclose omitted caps/conditions without marketing them as guaranteed savings.

Specific inoperative integrations are deferred only while their availability and documentation say so, after explicit owner approval.

## 1. What is already done, and what is not proven

| Area | Evidence | Remaining work |
| --- | --- | --- |
| Cloud APK build | Recorded successful run `51735104780`; `.github/workflows/android-apk.yml` builds and uploads an APK | Private-upload-key-signed AAB, release checks, Play installation |
| Server and website | Hosting and successful browser-to-server journeys are recorded in `CONTEXT.md` | Installed-phone end-to-end testing and operational checks |
| Automated tests | Last recorded: 257 phone tests, 78 server tests, 1 website test | Fresh candidate run; complete current server suite on PostgreSQL |
| Email verification and reset | Implemented in `apps/backend/app/routers/auth.py` and phone/website flows | SMTP configuration and real delivery |
| Social/sync, export and deletion | Implemented | Multi-device, failure, account-switch and deletion-completion checks |
| Google sign-in/Drive | Implemented but disabled and untested with Google | OAuth identity/fingerprint setup, custom URI availability check, installed-device testing, and backend audience configuration |
| Photo reading | Endpoint and client exist; production was configured with `AI_PROVIDER=none` | Availability UI now; actual reader can be a later release |
| Card suggestions | Already implemented in `apps/backend/app/routers/ai.py` | Review submitted suggestions operationally; verify published rates |
| Store materials | Listing, images and form answers exist | Reconcile them with the actual beta artifact and configuration |

The earlier APK inspection found a v2 signature marker; it did **not** establish successful signature verification. Use Android's verifier in the release workflow.

## 2. Priority work packages

### 0. Prove and fix the installed app ↔ API ↔ database path — first

Use the current debug-key artifact only as a development build with controlled data. Do not rely on the API's public `/health`, which reads no database. Do not assume the local test environment reproduces Vercel's routing, packaging, migration or database behavior.

**Files:** `apps/android/services/api.ts`, `apps/android/lib/sync.ts`, `apps/android/lib/paisa/sync/`, `apps/backend/app/routers/sync.py`, `apps/backend/app/db.py`, `apps/backend/migrations/`, `apps/backend/tests/test_sync.py` and targeted integration checks; exact edits follow evidence.

- [ ] Install the current APK on two phones and create separate disposable accounts. Record the exact failing actions, visible message, request path, route/component, and expected behavior.
- [ ] Check migration and counter state on the live database; `next_seq()` acquires a lock only when an existing `sync` row is updated, while its initial insert is not serialized. A missing or raced `counters` row can break ordered sync.
- [ ] Exercise sign-up, login, refresh, push, pull, invites, friend acceptance, export, photo-reader availability and deletion from the installed app. Identify whether each failure is request formation, networking, API, migration, schema, database or app.
- [ ] Preserve pending local writes and refresh tokens across an expired access token, server reset and sign-out/sign-in.
- [ ] Fix root causes at shared boundaries. Send no secrets or scraped private records into this plan.

**Pass when:** both installed phones complete the mapped request journey correctly and their local books converge; gaps map to the packages below.

**Current exact failure evidence:** production route `/fastapi` raised three invite-preview exceptions on 24 December from `invite.expires_at` being `None`. That exception was last seen before the recorded invite 404 fix and appears resolved by the current code, but it demonstrates that browser/local success did not prove every deployed path. Verify current production behavior rather than treating the public `/health` response as an API/database check.

### A. Fix account isolation and sync lifecycle — P0

**Evidence:** `apps/android/lib/session.ts:55-72` resets sync while retaining the same book. `apps/android/lib/paisa/store.ts:8` uses one storage key. `apps/android/lib/paisa/sync/sync.ts:127-128` removes sync metadata without an owner check. `apps/android/app/sign-in.tsx:41-45` immediately starts sync. This creates an unsafe cross-account upload path; end-to-end consequences have not been reproduced in this planning pass.

**Files:** `apps/android/lib/session.ts`, `apps/android/lib/sync.ts`, `apps/android/lib/paisa/store.ts`, `apps/android/lib/paisa/db.ts`, `apps/android/lib/paisa/sync/`, `apps/android/app/sign-in.tsx`, `apps/android/app/profile.tsx`, and rule/lifecycle tests beside the affected rules.

- [ ] Write a regression for account A → sign out → account B on the same phone, including pending edits.
- [x] Persist book ownership independently of the current session. Keep account books isolated and preserve the previous book when switching.
- [x] Handle the existing unbound book without deleting it or silently assigning it to a different person. Make guest-to-account attachment explicit.
- [x] Stop stale work from pushing or merging into the next session, including friend/payment refreshes and token-refresh callbacks.
- [x] Preserve the same account's cursor and pending writes across a normal logout/login where appropriate.

**Pass when:** A's records never appear in or upload to B; returning to A restores its book; guest data survives migration; switching during a delayed request causes no cross-account changes.

### B. Make local saves and recovery trustworthy — P0

**Evidence:** `apps/android/lib/paisa/store.ts:29-40` starts with an empty book after an unreadable save; `:59-69` changes memory and discards persistence errors. The app can appear to have saved while the disk write failed.

**Files:** `apps/android/lib/paisa/store.ts`, existing storage/device helpers, `apps/android/app/_layout.tsx`, existing status UI, and focused persistence tests.

- [ ] Reproduce failed writes, unreadable saved JSON, and overlapping saves with controlled storage failures.
- [x] Keep save ordering deterministic; retain the last good persisted book and unsaved state.
- [x] Show a visible save failure with retry. Never silently overwrite an unreadable original with an empty book.
- [x] Add a recover/export route for a damaged save using the existing backup facilities.
- [ ] Exercise backup export → restore on another install and upgrading a populated book.

**Pass when:** forced write failure cannot masquerade as a durable save; restarting recovers the last good state; failed restore leaves current records intact. Test normal and wrong-passphrase backup round trips through the existing implementation.

### C. Build a Play-ready AAB in GitHub Actions — P0

**Files:** `.github/workflows/android-apk.yml`; proposed `.github/workflows/android-play.yml`; `apps/android/app.json`; a release-signing config plugin under `apps/android/plugins/` if needed; `play-store/README.md`.

**Owner input:** Existing Play app/signing state, private upload key or permission to create one, and secure repository-secret setup.

- [ ] Inspect the Play app's existing package, upload certificate and highest version code. Reuse an existing upload identity if there is one.
- [ ] Configure private signing through GitHub secrets; fail the Play job if they are missing. Never fall back to the debug key.
- [ ] Generate the native project and build the release bundle on the cloud runner, retaining the disk cleanup that fixed the first build.
- [ ] Set a version code above every previously uploaded artifact and tie the artifact to its commit and checks.
- [ ] Validate the AAB and its upload certificate; verify a generated/test APK with `apksigner verify --verbose --print-certs`.
- [ ] Inspect the generated manifest for target API **36 or higher**, release configuration, and actual merged permissions.
- [ ] Check 64-bit native libraries for 16 KB ELF alignment, AAB packaging alignment, generated APK ZIP alignment, and runtime operation in a 16 KB environment.
- [ ] Retain build evidence and available native symbols/source maps for diagnosing the exact release.

**Pass when:** Play accepts the AAB on the internal track and a tester installs and launches it from Play. A subsequent higher-version build updates without losing data.

**Signing distinction:** The upload certificate signs the AAB sent to Play; the Play app-signing certificate identifies the app installed from Play. Use the latter for App Links and relevant OAuth configuration.

**Existing sideloaded APK:** Back up local records before moving to a differently signed Play build. Do not assume an in-place update from the debug-key APK.

### D. Add repeatable release checks, including PostgreSQL — P0

**Files:** proposed `.github/workflows/checks.yml`, existing package scripts, `apps/backend/tests/conftest.py`, `apps/backend/migrations/`, relevant tests.

- [x] Run phone rule tests, lint and typecheck, website tests/build, and backend tests before promoting a release.
- [x] Run the entire current backend suite against a disposable PostgreSQL database as well as the existing SQLite setup.
- [x] Separately test `alembic upgrade head` on an empty database and upgrading an older schema with representative records. `create_all()` in the test fixture does not prove migrations work.
- [x] Include regression cases from packages A, B, E, F and G.
- [x] Record the test/build results against the candidate commit.

Existing check commands:

| Directory | Commands |
| --- | --- |
| `apps/android` | `bun test`, `bun run lint`, `bun run typecheck` |
| Repository root | `bun run test`, `bun run build` |
| `apps/backend` | `pytest`; repeat with `TEST_DATABASE_URL` pointing to an empty disposable PostgreSQL database |

**Pass when:** required checks and both migration scenarios pass on the release commit, without touching production data.

### E. Finish account email and deletion operations — P0 for closed beta

**Evidence:** Mail flows are implemented. `apps/backend/app/routers/users.py:143-149` only inserts web deletion requests. `src/routes/delete-account.tsx:86-94` promises identity confirmation and completion within 30 days.

**Files:** `apps/backend/app/mail.py`, `apps/backend/app/routers/auth.py`, `apps/backend/app/routers/users.py`, `apps/backend/app/models.py` if request status is added, `apps/backend/tests/test_account.py`, `test_recovery.py`, `test_verify.py`; website reset/verification/deletion routes; proposed `docs/beta-operations.md`.

- [ ] Configure the existing SMTP integration securely and verify real delivery from the deployed server.
- [ ] Test verification, password reset, expired/used links, mail delivery failures, and sign-in after reset.
- [x] Establish a working owner-operated deletion queue: notification or documented daily check, identity confirmation, completion record, and response to the requester.
- [x] Reuse the same deletion rules for in-app and operator-fulfilled requests; do not delete solely because an unauthenticated person typed an email address.
- [ ] Test deletion with personal records, shared groups, another signed-in device, and pending offline writes; confirm the deleted account cannot recreate its server data.
- [ ] Reconcile retained shared data, request records, backups and retention wording with actual behavior.

**Pass when:** a tester can recover access, and both in-app and web-request deletion are completed on test accounts within the published process. A full admin dashboard is unnecessary for this beta.

### F. Complete shared-content safeguards and abuse limits — P0 for closed beta

**Evidence:** Friends can share names and expense text. The current server supports blocking a pending request, but the inspected routes/screens have no general report flow or block action for an already accepted friend. Terms prohibit harassment, but acceptance before sharing needs to be explicit.

**Files:** `apps/android/app/sign-in.tsx`, `apps/android/app/friends/`, relevant group screens; `apps/backend/app/routers/friends.py`, `users.py`, `auth.py`, and related tests; `src/lib/terms.ts`; API contract and typed clients for changed endpoints.

- [x] Require acceptance of the terms before first uploading/shared use; keep private offline entry available.
- [x] Provide an in-app way to report a user or shared entry and a small owner-operated review process.
- [x] Extend blocking beyond pending requests and define its effect on new invites/requests and existing shared groups without corrupting historical balances.
- [x] Test enforcement with two accounts and existing shared records, not just whether a button disappears.
- [x] Check deployed rate controls; fill gaps on sign-up, lookup, friend/invite actions and public deletion requests, with bounded input and clear retry behavior.

**Pass when:** reports reach the owner, blocking actually controls unwanted interactions, and the published terms describe the available response process. Google's UGC definition includes content visible to a subset of users, not just public posts.

### G. Make availability and beta feedback honest — P0/P1

**Evidence:** `apps/android/app/receipt.tsx:24-39,56-64` allows photo capture/upload before finding that reading is unavailable. On a read failure, the existing “Type it instead” action is not rendered. Settings shows a version but has no ordinary tester-feedback entry.

**Files:** `apps/android/app/receipt.tsx`, photo entry points, `apps/android/app/(tabs)/settings.tsx`, `apps/android/components/paisa/UpiSheet.tsx`, `apps/android/services/config.ts`, existing device capability helpers, `apps/android/lib/paisa/i18n/hi.ts`; API contract only if a server capability response is introduced.

- [x] Make disabled bill/screenshot reading clear before capture or upload. Retain a usable manual-entry action on failure and unavailable states.
- [x] Keep Google/Drive explicitly unavailable unless configuration and installed-device tests pass.
- [ ] Keep model download optional; handle download interruption, low storage/memory, and unavailable speech packs.
- [x] Add “Send beta feedback” using the support email, with app version/build and optional steps typed by the tester. Do not automatically attach the book, receipts, account details or tokens.
- [x] Make existing sync failures actionable with retry and a plain explanation of what remains only on the phone.
- [x] Correct stale “voice history” wording: current voice audio is neither kept nor sent.

**Pass when:** every visible action works or explains its limitation before asking for data, and a tester can report the exact build/problem without sharing financial records by default.

### H. Make Google sign-in and Drive configured/testable — P0 for the requested installed beta

**Current evidence:** `apps/android/lib/paisa/drive/config.ts:5` leaves the Android OAuth client ID empty, so `apps/android/lib/device/googleSignIn.ts:13` disables the installed-app button. The sign-in flow uses a custom URI scheme (`apps/android/lib/device/googleSignIn.ts:19-32`). Google's current OAuth documentation reports custom URI schemes as no longer supported on Android; this conflicts with the older project setup note that says to enable the custom URI scheme. Whether Google's new Android client permits this planned redirect is not known from the repository. The backend verifies ID tokens against `GOOGLE_CLIENT_IDS` (`apps/backend/app/routers/auth.py:24-39`).

**Files:** `docs/google-drive-setup.md`, `apps/android/lib/paisa/drive/config.ts`, `apps/android/lib/paisa/drive/oauth.ts`, `apps/android/lib/device/googleSignIn.ts`, `apps/android/lib/device/drive.ts`, `apps/backend/app/routers/auth.py`; pure OAuth tests under `apps/android/lib/paisa/drive/`; relevant server auth tests.

**Owner input:** the actual **Android** app's signing certificate SHA-1. The debug/test APK certificate is not the Play app-signing certificate.

- [ ] Obtain SHA-1 fingerprints for the development/build-key and Play app-signing certificates. Configure OAuth identity for the certificate Google associates with each installed build.
- [ ] If the current custom-URI redirect is rejected or cannot be supported, move the phone sign-in to a currently supported installed-application OAuth method and adapt the reuse for Drive.
- [ ] Verify the identity token's expected audience against the phone's OAuth client ID, and configure matching backend `GOOGLE_CLIENT_IDS` before removing the unavailable state.
- [ ] Test installed app sign-in, sign-up conflict/linking, re-authentication, delete account, invalid token, cancelled consent, revoked refresh, two accounts, and Drive backup/restore over a slow network.
- [ ] Keep Drive unavailable after any failure instead of silently cancelling a backup; preserve scheduled retry information.

**Pass when:** a fresh install signs in through Google and the backend accepts it; Drive backup and restore work only on the intended device/account; the Drive buttons are never shown as switched on by mock-mode alone.

### I. Verify card claims, Hindi and basic usability — before closed beta

**Files:** `apps/android/lib/paisa/cards/catalog.ts`, `apps/backend/app/data/card_offers.json`, card display components, `apps/android/lib/paisa/i18n/hi.ts`, and affected screens.

- [ ] Check the starter card rates against issuer sources, record source/date and important exclusions, and keep server and fallback lists consistent.
- [ ] Preserve custom cards and estimates; clearly explain omitted caps/conditions instead of promising exact rewards.
- [ ] Have a Hindi speaker review onboarding, money/split wording, errors, consent, deletion, and unavailable states.
- [ ] Test dark/light themes, large text, keyboard visibility, screen-reader names, and accessible alternatives to slide gestures.
- [ ] Check long names, large amounts, empty books, large books, month boundaries and dates.

**Pass when:** core actions are usable on small screens and with accessibility settings, and the listing does not overpromise card savings or spoken-language support. Dictation currently requests `en-IN`; a Hindi UI is not proof of Hindi speech recognition.

### J. Reconcile Play declarations and public materials — P0 for closed beta

**Files:** `play-store/form-answers.md`, `play-store/listing.md`, `apps/android/store.config.json`, both screenshot locations if changed, `apps/android/lib/paisa/privacyPolicy.ts`, `src/lib/privacy-policy.ts`, `src/lib/terms.ts`, `CONTEXT.md`, `docs/product.md`, `roadmap.md`, `apps/backend/README.md`.

- [x] Describe only the beta's configured functionality: remove unqualified promises of working bill reading and daily Drive backup if those remain unavailable.
- [x] Correct stale deployment status, test counts and “not built” claims; card suggestions are already built.
- [ ] Complete Data safety from actual outgoing requests, SDK behavior, hosting/logging and every actively distributed covered version.
- [x] Declare account identifiers, not only optional @usernames; check expense/purchase data categories and UPI data against the form descriptions.
- [x] Resolve photo processing and notification-library disclosures. A photo sent off-device still needs assessment even if reading fails or the server discards it.
- [ ] Re-evaluate the Financial features declaration for expense tracking and card suggestions. Do not copy the current blanket “no financial features” answer without resolving the relevant categories.
- [ ] Provide a working reviewer account and instructions through Play Console, never in committed documentation.
- [ ] Confirm age/content rating, privacy/deletion URLs, permissions and developer-contact details match the artifact.

**Pass when:** declarations and screenshots match the installed candidate. Internal-only apps are exempt from the Data safety form, but closed testing is not.

### K. Finish App Links and owner operations — before closed beta

**Files:** `public/.well-known/assetlinks.json`, `docs/android-app-links.md`, `apps/android/app.json` if link configuration changes; proposed `docs/beta-operations.md`.

- [ ] After Play signing is established, publish the actual Play app-signing SHA-256 certificate fingerprint.
- [ ] Test invite links with the app installed, not installed, signed out and signed in; include expired/invalid links.
- [ ] Verify a database backup can be restored into a separate database.
- [x] Document monitoring of existing server errors, mail failures, deletion requests and reports. Keep logs free of credentials and financial payloads.
- [x] Record the last known good backend/web deployment, compatible schema, and how to stop a bad beta rollout. Installed app repair normally means a new higher-version release.
- [x] Keep older beta clients working while server changes ship; use additive contract/migration changes where possible.

**Pass when:** Play-installed invites work and the owner can handle a failed deployment, support report or deletion request without guessing.

## 3. Device acceptance matrix

Create `docs/beta-test-results.md` during execution. Record build/commit, phone model, Android version, date, scenario, app behavior, API result and database result where applicable.

Use at least two real phones/accounts for sharing, an older supported/low-memory device, and a current Android device. A 16 KB device or cloud emulator covers native compatibility. Include a phone without its offline speech pack.

| Journey | Required outcome |
| --- | --- |
| Fresh install → offline onboarding → expense → force-stop/reopen | Expense and preferences survive without sign-in |
| All split types, edit/delete/undo, item split, rounding | Paise totals stay correct on both phones |
| Guest book → account, A → B → A, session expiry during sync | No leakage, silent reassignment, duplication or lost pending writes |
| Two phones offline → edit → reconnect → repeat retry | Predictable conflict handling and eventual agreement |
| Friend request, invite/guest claim, group membership changes | Correct visibility and no exposure to unrelated accounts |
| Email sign-up/sign-in/reset, Google sign-in, sign-out and re-authentication | Tokens stay with the right account; backend accepted identity |
| Export, request deletion and delete account | The same behavior in-app and after a website request |
| UPI success/cancel/return/no installed payment app | No automatic settlement; manual confirmation/undo works |
| Voice with/without internet, denied microphone, missing pack | On-device-only behavior or clear typed fallback; review before save |
| Camera/gallery cancellation and disabled reading | No dead end and no unnecessary upload |
| Backup/export/import, invalid file and failed restore | Round trip succeeds; failed input does not destroy the current book |
| Google Drive on/off, interrupted backup and restore if enabled | Data goes straight to Drive; failure retries or says so |
| Fingerprint/app lock, background/resume, notification denied/reboot | Safe recovery and correct reminders |
| Optional model missing/download interrupted/low-memory | Main app remains usable |
| Verification/reset/deletion | Real email/link works; account and records handled as disclosed |
| Play install and subsequent update over populated data | Launches offline, preserves records, no dependency on a development server |

Block closed beta on any known lost-record, wrong-balance, cross-account exposure, repeatable core crash or unfulfilled deletion issue.

## 4. Execution order and release gates

1. **Diagnose live integration:** Work package 0 produces the named failing API/database requests and their exact device steps.
2. **Confirm release state and Google identity:** owner confirms the track/account/signing facts below and supplies the signing SHA-1 for Work package H. Start preparing email and tester access.
3. **Protect and isolate records:** A and B first; establish D so regressions stay caught.
4. **Prove distribution:** C; use a Play-installed internal build to repeat package 0 and begin the device matrix.
5. **Finish account and shared use:** E, F, G and H; then I, J and K.
6. **Internal acceptance:** complete the matrix, fix blockers, run candidate checks, inspect Play pre-launch results where available.
7. **Closed beta:** publish the tested candidate, send opt-in instructions and known limitations, collect feedback, and repeat affected tests for each fix.
8. **Production later:** use beta evidence and the account's eligibility requirements to decide readiness. Open testing is a separate track, not another name for closed beta.

**Internal-testing gate:** privately signed accepted AAB, correct package/version/target, actual install, persistent core expense flow, and completed installed app ↔ API ↔ database smoke journey with controlled accounts. No known data-exposure/loss issue; use controlled test data while remaining work is completed.

**Closed-beta gate:** work packages 0 and A–K pass for included functionality; reviewer credentials, declarations, support/deletion process and device evidence are ready.

**Planning estimate:** roughly 6–10 focused engineering/test days if native compatibility and device tests reveal no major rework. Credential setup, owner reviews, Play review and tester recruitment are external dependencies, not guaranteed completion dates.

For personal developer accounts created after 13 November 2023, Google's current production-access prerequisite is **at least 12 testers continuously opted into closed testing for 14 days**. Internal testing does not satisfy it. This is not a wait required before starting internal or closed beta; production access requires a separate application and is not automatic on day 14. Recruit around 15–20 genuine testers to allow for dropouts.

## 5. Features to defer beyond the first beta

- Hosting and tuning the bill-photo/payment-screenshot model.
- Live card-offer feeds, comprehensive reward caps and a moderation dashboard; keep a verified small catalog and owner review.
- Push notifications; existing local reminders cover the beta.
- New finance features, bank/SMS integrations, subscriptions, widgets, iOS and broad UI redesign.
- New analytics/crash-collection SDKs. Use Play diagnostics, current server logs and voluntary feedback first; a new data-collecting service needs its own privacy decision.

## 6. Owner inputs

- [ ] Is the Play account personal or organization, and when was it created?
- [ ] Does this package already exist in Play Console, with any uploaded version/signing setup?
- [ ] Approve/reuse the upload key and configure its secrets securely.
- [ ] Provide/configure the sender service for the existing SMTP integration.
- [ ] Share the development and Play app-signing SHA-1 fingerprints for Google identity, and approve the required OAuth redirect method after checking the current Google console option.
- [ ] Confirm the exact features to be enabled in the beta: requested Google sign-in and, after testing, Drive; deferred bill reading unless otherwise approved.
- [ ] Provide two Android test devices/accounts and recruit closed testers.
- [ ] Review policy/terms and arrange a Hindi-language review.
- [ ] Create the reviewer login and enter it directly in Play Console.

## Sources checked on 25 December 2026

- [Testing requirements and internal/closed/open track distinctions](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).
- [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en): API 36+ for new phone apps/updates from 31 August 2026.
- [16 KB compatibility and verification](https://developer.android.com/guide/practices/page-sizes): check all native libraries, not only app configuration. The current page also calls out an update restriction from 1 February 2027; verify compatibility for this beta now.
- [App signing and separate upload/app-signing keys](https://developer.android.com/studio/publish/app-signing).
- [APK signature verification](https://developer.android.com/tools/apksigner).
- [Google installed-app OAuth](https://developers.google.com/identity/protocols/oauth2/native-app): current documentation says Android custom URI schemes are not supported; the repository's redirect method must be checked against the current console.
- [Data safety requirements](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [Account deletion pathways and fulfillment](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en).
- [Financial features declaration](https://support.google.com/googleplay/android-developer/answer/13849271?hl=en).
- [User-generated content, reporting and blocking](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en).

## Review limits

This plan is based on repository inspection, recorded prior results and current official documentation. It is not a fresh test run, full code/security audit, real-device validation or inspection of the owner's Play Console/live service settings. Source-level risks above need regression tests during implementation.
