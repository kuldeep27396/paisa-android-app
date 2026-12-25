# Paisa Architecture

Paisa is a monorepo containing three independently deployed parts tied together by `docs/api-contract.md` and `packages/api-contract/openapi.json`.

## High-level boundaries

- **Android app (`apps/android/`):** Offline-first Expo/React Native client. The saved book on the phone (`Db` under `lib/paisa/store.ts`) is the authoritative source screens read. Pure money, split, balance, voice, OCR, card, backup and sync rules live under `lib/paisa/` with `bun:test` tests. Native capabilities (microphone, lock, files, local OCR, `llama.rn`, Drive) load dynamically through `lib/device/`.
- **API service (`apps/backend/`):** FastAPI + SQLAlchemy + Alembic service backed by PostgreSQL (SQLite locally). Function-scoped DB sessions (`DbSession`) guarantee commits complete before any `2xx` response is sent. Sync logic lives under `app/sync/` (`identities`, `conflicts`, `push`, `pull`) with Pydantic schemas in `app/schemas/sync.py`.
- **Public website (`src/`):** TanStack Start site deployed as `paisa-web`, hosting only public pages: `/` (product homepage), `/privacy-policy` (and `/privacy` redirect), `/terms`, `/delete-account`, `/invite/$token`, `/reset-password/$token`, `/verify-email/$token`, and `/.well-known/assetlinks.json`.

## Data flows & privacy boundaries

- **Voice:** Speech-to-text runs locally on the phone. Audio never leaves the device.
- **Receipts & UPI screenshots:** On-device OCR (`expo-text-extractor`) runs first. Server photo reading (`AI_PROVIDER=local` only) is invoked strictly after explicit per-image consent.
- **Credit card bill reviews:** Statement PDFs and passwords are read locally through `apps/android/modules/paisa-pdf-reader/` (`pdfbox-android`, Apache-2.0) with size/page/temp-dir bounds and lifecycle/crash cache sweeps; they never leave the phone. Confirmed summaries stay local-only in the first PDF APK (`CARD_BILL_SYNC_UI_ENABLED = false`) and stay out of backups.
- **Backups:** Local file export and passphrase-locked AES-256-GCM backups work offline. Optional Google Drive backup is direct phone-to-Google and owner-scoped (`drive/owner.ts`). Managed encrypted cloud backup uses the official `vercel-blob` Python SDK (`put_blob`/`head_blob`/`get_blob`/`delete_blob`), Hobby-safe cost limits, server/client SHA-256 verification, and `CloudBackup.tsx`, and stays `BACKUP_STORAGE_PROVIDER=none` until owner approval.
- **Sync:** Push queue (`lib/sync.ts` + `lib/paisa/sync/queue.ts`) processes records in dependency order (`people → groups → expenses → settlements`), isolates per-record-version failures with backoff, reuses durable idempotency keys, and sends `expected_revision` when known. Pull pages bundle referenced groups and people without advancing the cursor past intervening changes.

## Persistence benchmark plan (Task 20)

Before considering a migration from single-document `AsyncStorage` to local SQLite, measure on both a lower-memory (3–4 GB RAM) and a recent Android phone with synthetic fixtures of **1,000**, **10,000**, and **50,000** expenses (two owners):
- Cold open time
- Single edit-to-durable-save latency
- Push queue construction (`syncEntities`) time
- Pull merge (`mergePulled`) time
- Encrypted snapshot size and `writeBackup()` duration
- Peak RSS memory and recovery after force-stop
