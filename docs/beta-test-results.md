# Beta test results — installed app ↔ API ↔ database

Started 25 December 2026 during work package 0. Use controlled/disposable test accounts. Do not paste tokens, passwords, database addresses or personal records here. Screenshots go to the owner outside the repository unless they contain made-up data.

Record each attempt as:
`YYYY-MM-DD HH:MM` · build/commit · phone + Android · account · environment (Wi-Fi/offline/data) · steps · visible result · request/result if known · database result · pass/fail/evidence link · follow-up bug

## Package 0 smoke journey

Numbered order: 1 sign-up A on phone 1, 2 add/edit offline expense, 3 add group + one split to B, 4 reconnect and push, 5 install and sign in B on phone 2, 6 pull, 7 make an offline two-person edit on phone 2, 8 reconnect both phones, 9 invite/claim, 10 pending payment and confirmation, 11 token expiry / silent refresh, 12 export, 13 profile/lookup delete/history paths, 14 photo-reader unavailable behavior, 15 logout/switch A/B, 16 deletion.

Keep a table row for every pass and fail, including retries.

| # | Build/commit | Phone / Android | Account | Steps | App/API/DB result | Pass? | Evidence / follow-up |
|---|---|---|---|---|---|---|---|
| 1 | pending current debug APK | Phone 1 | A disposable | Sign up | pending | | |
| 2 | pending current debug APK | Phone 1 | A disposable | Offline add/edit/delete expense | pending | | |
| 3 | pending current debug APK | Phone 1 | A disposable | Group + group split for B | pending | | |
| 4 | pending current debug APK | Phone 1 | A disposable | Reconnect and sync | pending | | |
| 5 | pending current debug APK | Phone 2 | B disposable | Install + sign in | pending | | |
| 6 | pending current debug APK | Phone 2 | B disposable | Pull A's shared records | pending | | |
| 7 | pending current debug APK | Phone 2 | B disposable | Offline edit + reconnect | pending | | |
| 8 | both phones | Both | A and B disposable | Resolve both phones' sync | pending | | |
| 9 | pending current debug APK | Both | A/B disposable | Invite, guest claim, invalid token | pending | | |
| 10 | pending current debug APK | Both | A/B disposable | Pending payment; only receiver confirms | pending | | |
| 11 | pending current debug APK | Phone 1 | A disposable | Access-token expiry, refresh race, failed refresh, repeated request | pending | | |
| 12 | pending current debug APK | Phone 1 | A disposable | Export CSV and backup | pending | | |
| 13 | pending current debug APK | Phone 1 | A disposable | Profile lookup/delete/history calls | pending | | |
| 14 | pending current debug APK | Phone 1 | A disposable | Bill-photo path with reader unavailable | pending | | |
| 15 | pending current debug APK | Phone 1 | A→B→A | Account switch and preserved books | pending | | |
| 16 | pending current debug APK | Phone 1 | B disposable | In-app and web deletion requests on disposable account | pending | | |

## Failures being named

| Bug ID | First found | Symptom | Root-cause hypothesis | Proposed package/test | Owner |
|---|---|---|---|---|---|
| P0-1 | 25 Dec | A second account pushing a record id another account already held was refused with "That record belongs to another account." | Server record ids are a global key, not namespaced per owner. Real phones use UUIDs so collisions are implausible; decided 25 Dec to keep global ids (refusals leak nothing: 409 for people, 404 elsewhere) and revisit only if non-UUID ids are ever accepted | Closed (decision recorded) | — |
| P0-0 | 24 Dec | Deployed invite preview crashed (`AttributeError: 'NoneType'...expires_at`) on unknown tokens | Fixed before this plan (invite now 404s); confirmed resolved by P0 smoke check 2 | Closed | — |

## Evidence log

- **25 Dec, package-0 production smoke (33/33 PASS):** script-driven journey against https://paisa-server.vercel.app with disposable accounts, mirroring the app's API calls: health, unknown invite → 404, sign-up ×2, login, refresh-token rotation (old token replays fail), friend request + accept, push/pull of people/group/expense both directions with per-account id mapping, pending payment → receiver confirm → payer pulls it back, exact lookup + partial lookup refused, CSV export, bill reading cleanly unavailable (reader off in production), voice endpoint 501 by design, password reset + email verification cleanly report email off (SMTP not configured), group invite create/preview/guest claim/relink/double-claim refused, in-app account deletion ×3 and sign-in refused afterwards. New runtime-error check after the smoke: clean.
- **25 Dec, controlled local checks:** real `get_db()` rolls back failed endpoints and commits successful ones (my earlier suspicion was wrong); the sync auth-retry rule renews once, shares one renewal, and signs out without dangling commits. Baseline: 78 backend + 257 phone + 1 website tests, phone typecheck all pass at `0750f44`.
- **25 Dec, incident:** an aborted smoke run left three disposable accounts (`paisa-test-<epoch>-{a,b,c}@example.com`) because cleanup came after a crash; the fixed smoke deletes in `finally`, and a bounded cleanup run removed the leftovers.
- **25 Dec, P0-1 decision:** server record ids stay global. Real phones mint UUIDv7 ids, so a cross-account collision is implausible; when one is attempted the server refuses without leaking the record (people: 409 "belongs to another account"; groups/expenses/payments: 404 as if absent). Namespacing ids per owner would be a breaking schema change and is deferred unless the app ever accepts non-UUID ids. Revisit if that changes.
- **25 Dec, candidate implementation checks (this commit):** phone `bun test` 267/267 (incl. new book-ownership rules and the stale-renewal regression), phone lint clean, phone typecheck clean; backend `pytest` 89/89 on SQLite (incl. safeguards and subprocess Alembic migration tests: empty DB upgrade and 0001→head with a surviving record); website `vitest` 1/1 and production build succeeds. CI (`.github/workflows/checks.yml`) repeats these plus the full backend suite on disposable PostgreSQL and `alembic upgrade head` on empty PostgreSQL — **run `51755875736` on `860a8f8`: all four jobs green** (phone, website, backend SQLite, backend PostgreSQL + migrations). The push also deployed both Vercel projects (server `dpl_GwAUfDrCaWzHA9bp5EpbZYFkM9PZ`, website `dpl_2XdgUiEvAoopHM3K9DuV197uzW1K`, both Ready); live checks after deploy: `/health` ok, `/api/v1/ai/capabilities` answers reading off, `/terms` 200. Not yet evidenced: any real-device run (steps 1–16 above still pending), first Play-bundle workflow run (needs upload-key secrets), Google sign-in/Drive (needs client ID + SHA-1s), SMTP delivery (needs credentials).
- **25 Dec, beta repair pass (`d2f8b3f..66db6c0`):** phone `bun test` **313/313** (35 files, 3,688 assertions), `oxlint` 0 warnings/0 errors, `typecheck` clean; backend `pytest` **95/95** on SQLite; website `vitest` **1/1**, `vite build` clean.
- **25 Dec, backend security & launch-readiness pass (`fd497e7..HEAD`, migration head `0012`):** phone `bun test` **329/329** (40 files, 3,791 assertions), `oxlint` **0 warnings/0 errors**, `typecheck` clean (native + web); backend `pytest` **138/138** on SQLite + `export_openapi.py --check` clean; website `vitest` **2/2**, `vite build` clean; `git diff --check` clean. Covers: security headers + explicit CORS + global deletion cap + Clerk `azp` check; Play `universal.apk` verification fix; commit-before-`2xx` DB transactions & isolated counters; `BIGINT` amounts (`0009`) & shared `10_000_000_000_000` cap; historical currency protection; owner-scoped Drive backup isolation; disabled-by-default managed encrypted Blob backup (`0010`); bundled pull groups + per-record merge outcomes; non-blocking per-record-version push queue; idempotency payload hashing + UTC timestamps + server revisions (`0011`); Pydantic sync schemas + OpenAPI drift check (`packages/api-contract/openapi.json`); split `app/sync/` package; `Decimal`/Pydantic AI parsing + semantic guards + bounded non-blocking inference; local card bill review + backup exclusion + opt-in private `card_bill_reviews` sync (`0012`); `/ready` probe + `python -m app.ops cleanup` CLI + concurrency tests; public homepage at `/` + product-first `README.md` + community/dev/self-hosting/release docs. **Blocked / unverified on hardware:** physical Android matrix (low-memory + recent phones, upgrade install, airplane-mode OCR/voice/PDF, Task 20 benchmarks, real WhatsApp share preview), Drive OAuth client ID, Clerk `production` domain, verified SMTP domain, native PDF decryption module, Play App Signing SHA-256, and legal/Hindi reviews.

