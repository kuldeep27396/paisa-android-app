# Self-Hosting Guide

All external integrations are optional. Core account, sharing and sync features require only PostgreSQL and `JWT_SECRET`.

## Required production environment variables (`apps/backend`)

| Variable | Purpose |
| --- | --- |
| `ENVIRONMENT` | Set to `production` (refuses built-in dev secret and hides `/docs` & `/openapi.json`). |
| `DATABASE_URL` | PostgreSQL connection URL (automatically routed to `psycopg` v3). |
| `JWT_SECRET` | Random secret (`python -c "import secrets; print(secrets.token_urlsafe(48))"`). |
| `CORS_ORIGINS` | Comma-separated allowed browser origins (your website URL). |
| `WEBSITE_URL` | Public website origin used in invite, verification and password-reset links. |

## Optional environment variables (by name and purpose only)

- **Clerk sign-in:** `CLERK_JWKS_URL`, `CLERK_SECRET_KEY`, `CLERK_AUTHORIZED_PARTIES` (optional `azp` allowlist).
- **Email (SMTP):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`.
- **Owner-only admin queue:** `ADMIN_TOKEN` (endpoints answer `404` when unset).
- **Owner-operated local AI photo reader:** `AI_PROVIDER` (`none` or `local`), `LOCAL_AI_URL`, `LOCAL_AI_MODEL`, `LOCAL_AI_TIMEOUT_SECONDS`.
- **Managed encrypted backup (disabled by default):** `BACKUP_STORAGE_PROVIDER` (`none` or `vercel_blob`), `BLOB_READ_WRITE_TOKEN`, `BACKUP_MAX_BYTES` (`4000000`), `BACKUP_KEEP_COUNT` (`3`), `BACKUP_GLOBAL_MAX_BYTES` (`500000000`), `BACKUP_UPLOADS_PER_USER_PER_DAY` (`3`), `BACKUP_UPLOADS_GLOBAL_PER_DAY` (`50`), `BACKUP_DOWNLOADS_PER_USER_PER_HOUR` (`6`), `BACKUP_DOWNLOADS_GLOBAL_PER_DAY` (`60`). Uses the official `vercel-blob` Python SDK. Trigger scheduled cleanup via `python -m app.ops cleanup` or `POST /api/v1/admin/ops/cleanup` with `X-Admin-Token` (also automated by `.github/workflows/ops-cleanup.yml` when `SERVER_ADDRESS` and `ADMIN_TOKEN` secrets exist).
- **Rate limits & ceilings:** `SIGNUPS_PER_HOUR`, `LOOKUPS_PER_HOUR`, `FRIEND_REQUESTS_PER_HOUR`, `INVITES_PER_HOUR`, `REPORTS_PER_DAY`, `DELETION_REQUESTS_PER_HOUR`, `DELETION_REQUESTS_GLOBAL_PER_HOUR`, `AI_READS_PER_HOUR`, `CARD_SUGGESTIONS_PER_DAY`.

## Migrations & scheduled cleanup

Run Alembic migrations against PostgreSQL before deploying new code:
```sh
DATABASE_URL="<postgres-url>" alembic upgrade head
```

Run periodic cleanup idempotently (expired tokens, idempotency answers, rate hits, stale backup reservations and pending object deletions):
```sh
python -m app.ops cleanup
```

To point a custom Android build at your server, set `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_INVITE_BASE_URL` at build time.
