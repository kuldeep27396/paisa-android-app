# Contributing to Paisa

Thank you for helping improve Paisa. The repository is currently pre-release while licensing is finalized (proposed: Apache-2.0).

## Before submitting a change

- Use **fictional/synthetic data only** in tests, screenshots, bug reports and examples.
- Never paste real receipts, bank statements, PDF passwords, phone numbers, email addresses, tokens or signing secrets into issues or PRs.
- Follow the project rules in [AGENTS.md](AGENTS.md) and [CONTEXT.md](CONTEXT.md).

## Local setup

See [docs/development.md](docs/development.md) for full instructions covering:
- Android browser preview (`EXPO_PUBLIC_USE_MOCK_API=true`)
- FastAPI backend with SQLite or disposable PostgreSQL
- Public website (`bun run dev`)

## Checks to run

```sh
# Android app
cd apps/android && bun test && bun run lint && bun run typecheck

# Backend (NEVER point TEST_DATABASE_URL at a shared or production database)
cd apps/backend && env -u TEST_DATABASE_URL .venv/bin/pytest -q && .venv/bin/python scripts/export_openapi.py --check

# Website
bun run test && bun run build && git diff --check
```

## Change conventions

- Put business rules in pure TypeScript modules under `apps/android/lib/paisa/` with `bun:test` tests beside them.
- Keep `apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts` byte-for-byte identical when disclosures change.
- Update `docs/api-contract.md`, `apps/backend/scripts/export_openapi.py` output (`packages/api-contract/openapi.json`), and both clients whenever wire contracts change.
- Keep ordinary UI copy in English; add Hindi translations in `apps/android/lib/paisa/i18n/hi.ts`.
