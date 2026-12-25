# Beta operations

The small set of owner-run jobs that keep the beta honest: website deletion requests, reports,
email, monitoring, deploys, and turning on the still-off integrations. Nothing here needs a
dashboard; the server endpoints are the queue. Secrets live only in the hosting environment and
GitHub Secrets — never in this repository.

## The deletion queue (website requests)

Website requests are only recorded. Before anything is deleted you must confirm, outside the API,
that the requester owns the account at that email address (for example: they write from that
address, or they sign in and use the in-app delete, which is faster). Then fulfil from your own
terminal — `ADMIN_TOKEN` is the server's environment value, kept out of this repo and out of logs:

```sh
curl -s -H "X-Admin-Token: $ADMIN_TOKEN" "https://paisa-server.vercel.app/api/v1/admin/deletion-requests?status=pending"
curl -s -X POST -H "X-Admin-Token: $ADMIN_TOKEN" "https://paisa-server.vercel.app/api/v1/admin/deletion-requests/<id>/fulfill"
curl -s -X POST -H "X-Admin-Token: $ADMIN_TOKEN" "https://paisa-server.vercel.app/api/v1/admin/deletion-requests/<id>/reject"
```

- `fulfill` runs the same rules as the in-app delete and answers `409` if the username on the
  request does not match the account — check it with the requester, then retry or reject.
- Check the queue daily during the beta; confirmed requests are completed within 30 days, as the
  page promises. Reply to the requester from the support address when done. The completed row
  (email, status, time) is kept so the handling can be shown.
- Rate limit: 3 requests per address per hour (`429` after that).

## Reports

```sh
curl -s -H "X-Admin-Token: $ADMIN_TOKEN" "https://paisa-server.vercel.app/api/v1/admin/reports?status=pending"
curl -s -X POST -H "X-Admin-Token: $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"blocked"}' "https://paisa-server.vercel.app/api/v1/admin/reports/<id>/resolve"
```

Reports carry who reported, who it concerns, the kind/reference, and the reporter's own words —
no copy of any expense. `blocked` sets a block between reporter and reported person (no new
requests or invites either way); `dismissed` closes it with no action. Review daily during the
beta; there is no promised response time in the terms.

## Email

Password-reset and email-confirmation mail go over SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASSWORD`, `MAIL_FROM` — see `apps/backend/.env.example`). Until they are set, those
endpoints answer "not switched on yet" and the app says so; nothing silently fails. Once set,
verify a real delivery to an address you control, then watch the server logs for
`Could not send` (logger `paisa.auth`). Delivery failures never change the answer the person
sees on password reset (by design, so addresses cannot be probed).

## Monitoring

- Server errors: Vercel project `paisa-server` → Observability / runtime errors. Logs there must
  stay free of credentials and financial payloads; the server logs exceptions, not record bodies.
- `/health` only answers `{"ok": true}` — it does not touch the database. The real check is the
  smoke journey in `docs/beta-test-results.md` (sign-up → sync push/pull → invite → delete) with
  disposable accounts.
- Release checks: the `Checks` workflow (phone tests/lint/types, website build, server suite on
  SQLite and PostgreSQL, Alembic on an empty database) must be green on the commit you promote.

## Deploys, schema, rollback

- Website (`paisa-web`) and server (`paisa-server`) deploy from pushes to `main` via Vercel.
  The server build runs `alembic upgrade head` (see `apps/backend/pyproject.toml`), so a deploy
  both ships code and migrates. Schema head after the 25 Dec 2026 change: `0007`.
- Known good as of 25 Dec 2026 (commit `860a8f8`, Checks run `51755875736` all green, `/health` and `/api/v1/ai/capabilities` verified live):
  - server: `dpl_GwAUfDrCaWzHA9bp5EpbZYFkM9PZ` (paisa-server-3vgram7xq)
  - website: `dpl_2XdgUiEvAoopHM3K9DuV197uzW1K` (paisa-1rbi09yol)
- Rollback (web/server): promote the previous deployment in the Vercel dashboard. Migrations in
  this release are additive (new columns/tables with defaults), so an older server build keeps
  working against the newer schema; do not run `alembic downgrade` against production data.
- Rollback (app): a Play build cannot go backwards in version code. Publish a new build with a
  higher version code (the "Android Play bundle" workflow asks for it) — installed testers update
  normally and keep their records. Keep changes additive so older beta clients keep working
  against a newer server.
- Database backup check (still to run, owner action): restore a Neon backup/branch into a
  *separate* database, run `alembic upgrade head`, then the smoke journey against it. Record the
  date and result here when done: `_pending_`.

## Play bundle

Workflow: **Android Play bundle** (`.github/workflows/android-play.yml`), run by hand with the
next version code (app.json is at 2; first Play upload is 3+). It fails fast when the secrets are
missing — there is intentionally no debug-key fallback. Secrets (Settings → Secrets → Actions):

- `PLAY_UPLOAD_KEYSTORE_BASE64` — `base64 -i ~/paisa-upload.jks`
- `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEY_PASSWORD`, `PLAY_UPLOAD_STORE_PASSWORD`

The run validates the bundle with bundletool, builds an APK from it and verifies the signature
with `apksigner --verbose --print-certs` (check the log shows your upload key, not a debug key),
checks target API ≥ 36 and 16 KB alignment, and keeps the `.aab` plus mapping/symbols as
artifacts. Upload to the internal testing track first; install from Play before trusting it.
A sideloaded debug-key APK cannot be updated in place to a Play build — back up records first
(Settings → Backup and export) before switching a phone over.

## Clerk sign-in (wired, dormant until keys are set)

Clerk sits beside the built-in email/password and direct Google sign-ins. The app signs in with
Clerk (email one-time code, Google via Clerk, or a Clerk password), then exchanges the Clerk
session token at `POST /auth/clerk`; the server verifies it against Clerk's JWKS, links/creates
the local account, and issues the usual Paisa session. Nothing changes in the app until both
halves are configured:

1. **Clerk dashboard:** create an application; enable the **Email code** sign-in method (and the
   Google connector if you want Google through Clerk); copy the **publishable key** (`pk_test_…`
   for testing). A production instance (`pk_live_…`) needs a custom domain (e.g.
   `clerk.<yourdomain>` CNAME) in Clerk's settings before live keys are issued.
2. **App builds:** set the repository variable `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` (Settings →
   Secrets and variables → Actions → Variables). Both Android workflows pass it into the build;
   empty/unset keeps Clerk off. It is a publishable key, not a secret.
3. **Server:** set `CLERK_JWKS_URL` (`https://<frontend-api domain>/.well-known/jwks.json`, shown
   on Clerk's API keys page) and `CLERK_SECRET_KEY` in the `paisa-server` environment, redeploy.
   The secret key is used only server-side, once per first sign-in, to read the account's email.
4. **Test on a real install:** email-code sign-in to a fresh address (creates the account),
   Google through Clerk, linking to an existing email/password account with the same verified
   email, a wrong code, and deletion re-authentication ("Confirm with Clerk and delete").

Email codes are sent by Clerk (its dev domain on a dev instance; connect a custom SMTP sender /
dedicated domain in Clerk for production deliverability). There is no per-code fee — Clerk
charges by monthly active users beyond its free allowance. Phone/SMS OTP is **not** enabled: it
would need a Twilio account connected in Clerk, per-message cost, and (for Indian numbers) DLT
sender approval. Privacy/Data-safety wording for Clerk is already in both privacy policies and
`play-store/form-answers.md`; Clerk receives the email address of people who choose it.

## Still switched off, and what turns each on

- **Clerk sign-in:** wired in code, dormant until the publishable key (build variable) and
  `CLERK_JWKS_URL`/`CLERK_SECRET_KEY` (server) are set — see the Clerk section above.
- **Google sign-in:** set the Android client ID in the app (`GOOGLE_CLIENT_ID` line in
  `apps/android/lib/paisa/drive/config.ts`, or `EXPO_PUBLIC_GOOGLE_CLIENT_ID` at build time) and
  the same ID(s) in the server's `GOOGLE_CLIENT_IDS`. Needs SHA-1 fingerprints for the dev key
  and for Play app signing; see `docs/google-drive-setup.md`. Test on a real install first.
- **Google Drive backup:** the same client ID plus the `drive.file` scope. Off until the
  installed-device backup/restore round trip passes (see the setup doc's checklist).
- **Bill-photo and screenshot reading:** `AI_PROVIDER=local` on a server you control (Ollama).
  Off in production today; the app asks `GET /ai/capabilities` and says so before offering the
  camera. No outside AI service without a fresh privacy decision.
- **App Links:** put the Play app-signing SHA-256 fingerprint into
  `public/.well-known/assetlinks.json` (placeholder today), redeploy the website, then verify
  invite links open the app on a Play-installed build (`docs/android-app-links.md`).
- **Card suggestions:** offered cards wait in the `card_suggestions` table. Review them in the
  database (Neon query editor) before adding any to `app/data/card_offers.json`. Starter reward
  rates are estimates per issuer pages at the time they were typed in — re-check them against
  issuer terms before making any stronger claim in the listing.

## Abuse ceilings (server settings)

Counted in the database, `429` with a plain sentence past the limit: sign-ups 30/hour globally,
lookups 60/hour, friend requests 30/hour, invites 20/hour, reports 20/day per person, website
deletion requests 3/hour per address, plus the existing sign-in lock, mail limits, photo-read
and card-suggestion limits. Set in the server environment (`*_PER_HOUR` in `.env.example`).
