## Summary

- What changed and why?

## Checklist

- [ ] Used fictional/synthetic data only (no real receipts, statements, credentials or personal info).
- [ ] Ran relevant checks (`bun test && bun run lint && bun run typecheck` in `apps/android/`, `pytest -q` and `export_openapi.py --check` in `apps/backend/`, `bun run test && bun run build` at repo root).
- [ ] Updated `docs/api-contract.md` and `packages/api-contract/openapi.json` if wire shapes changed.
- [ ] Updated both `apps/android/lib/paisa/privacyPolicy.ts` and `src/lib/privacy-policy.ts` together if disclosures changed.
- [ ] Updated Hindi strings in `apps/android/lib/paisa/i18n/hi.ts` if UI copy changed.
