# Local Development Guide

This guide uses synthetic data only and requires no production credentials, Vercel access or signing keys.

## Prerequisites

- **Bun** (1.4+)
- **Python 3.11+** (3.13 used in CI)
- Optional: Docker or local PostgreSQL 17 for migration testing

## 1. Android browser preview (stand-in data)

```sh
cd apps/android
bun install --frozen-lockfile
EXPO_PUBLIC_USE_MOCK_API=true bun run dev
```

This opens a web approximation with in-memory/mock API responses. Native modules (microphone, app lock, OCR, `llama.rn`, Drive) require an installed Android development build.

Checks:
```sh
bun test
bun run lint
bun run typecheck
```

## 2. Backend (local SQLite)

```sh
cd apps/backend
python -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
uvicorn app.main:app --reload
```

Verify liveness and readiness at `http://localhost:8000/health` and `http://localhost:8000/ready`.

Checks (never point `TEST_DATABASE_URL` at a shared or production database):
```sh
env -u TEST_DATABASE_URL pytest -q
python scripts/export_openapi.py --check
```

## 3. Public website

From the repository root:
```sh
bun install --frozen-lockfile
bun run dev
```

Checks:
```sh
bun run test
bun run build
git diff --check
```
