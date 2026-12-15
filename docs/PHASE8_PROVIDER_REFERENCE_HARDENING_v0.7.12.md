# BCM v0.7.12 — Provider transaction reference uniqueness

Date: 2026-12-14

## Defect addressed

The payment table already made client idempotency keys unique, but it did not enforce uniqueness of the external provider transaction reference. A retry using a different client idempotency key could therefore attempt to register the same external transaction a second time. The previous UI currently sends a nullable provider name, so this guard deliberately scopes uniqueness by organization, tender type, and normalized reference rather than depending on provider-name metadata.

## Implementation

- Added migration `202612140019_phase8_provider_reference_uniqueness.sql`.
- Added a database unique partial expression index on `(organization_id, tender_type, lower(btrim(provider_reference)))` for nonblank references.
- Added a migration preflight that fails with the duplicate payment IDs if historical duplicates exist. It does not rewrite, delete, merge, or recalculate any financial record.
- Added SQL structural smoke coverage and Node source-contract regression tests.
- Added `scripts/run-provider-reference-concurrency.sh` and `npm run test:provider-reference:staging` to race two distinct pending sales using the same external reference and separate idempotency keys; the expected result is one successful payment and one database uniqueness rejection.
- Updated migration inventory and staging acceptance runner from 18 to 19 ordered migrations.
- No changes to sales pricing, stock posting, journal posting, historical transactions, or the 85:15 allocation.

## Verification in this environment

| Check | Result |
|---|---|
| `npm test` | PASS — 79 passed, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 19 ordered migrations, 18 SQL smoke tests |
| `bash -n scripts/*.sh` | PASS |
| Provider-reference concurrency harness | Added; not executed because PostgreSQL client/staging DB are unavailable |
| PostgreSQL migration replay | BLOCKED — PostgreSQL/Supabase CLI unavailable |
| Real concurrent provider-reference insert | BLOCKED — requires disposable PostgreSQL staging |
| `npm run typecheck` | BLOCKED — React, React DOM, Supabase JS, Lucide and JSX type packages are absent |
| `npm run build` | BLOCKED — same missing dependencies prevent TypeScript compilation and Vite build |
| `python3 -m py_compile scripts/*.py` | PASS |

## Acceptance limits

The unique index is the database-level concurrency guard when migration 019 is applied. The static smoke test is not proof that the index has been applied to a live database. Existing duplicate provider references, if present, intentionally stop migration for explicit reconciliation. The application remains not production-ready until staging migration replay, RLS, real concurrency, reconciliation, backup/restore, browser and device acceptance pass.
