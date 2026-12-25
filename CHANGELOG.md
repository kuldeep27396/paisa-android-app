# Changelog

All notable changes are recorded here while preparing for the first public Google Play beta.

## Unreleased (pre-release)

### Added
- Public shareable product homepage at `/` with editorial hero, eight optimized app screenshots (with obscured demo QR), social share card, legal links, and stage-gated GitHub/Play links.
- Optional managed encrypted backup API & client scaffolding (`BACKUP_STORAGE_PROVIDER=none` by default, private Vercel Blob ready pending owner approval).
- On-device credit card bill review screen (`card-bill.tsx`) with pure statement parser, backup exclusion, and optional private owner-scoped sync (`card_bill_reviews`, off by default).
- Server business `revision` column (separate from feed `seq`), UTC timestamp normalization, and `expected_revision` optimistic concurrency checks (migration `0011`).
- Non-blocking per-record-version push queue with exponential backoff, dependency holds, and session-generation guards.
- Pydantic sync schemas (`app/schemas/sync.py`), deterministic OpenAPI export (`packages/api-contract/openapi.json`) with CI drift check, and split `app/sync/` package.
- `/ready` database readiness probe, low-cardinality HTTP timing logs, and `python -m app.ops cleanup` maintenance CLI.
- Reference dinner ledger test, deterministic multi-device stateful sync test, and parallel write concurrency test.

### Fixed
- Play bundle validation now extracts `universal.apk` (`--mode=universal`) instead of missing `base.apk`.
- Backend commits writes before returning `2xx` responses (`Depends(get_db, scope="function")`) and isolates rate/login/mail-token commits.
- Aligned minor-unit amount cap (`10_000_000_000_000`) and widened `expenses`/`settlements` `amount_minor` to `BIGINT` (migration `0009`).
- Preserved historical record currency and blocked currency changes on populated books.
- Owner-scoped Drive backup metadata, credentials, and attempt cancellation (`owner.ts`).
- Bundled referenced groups on pull pages so small page sizes never orphan dependent expenses.
- Gated model preference migration/retry on readable non-sample books and rejected malformed preference shapes.
- Cleaned up abandoned temporary receipt photos on replace/unmount, removed duplicate local cleanup card in account deletion, scoped damaged recovery raw text to active owner, and added Hindi session-open error translations.
- Validated AI monetary text with `Decimal`/Pydantic, added semantic trend/currency guards, charged read quota only after image validation, and bounded concurrent local inference off the event loop.
- Hardened backend security headers, explicit CORS methods/headers, global hourly deletion request cap, and optional Clerk `azp` allowlist.
