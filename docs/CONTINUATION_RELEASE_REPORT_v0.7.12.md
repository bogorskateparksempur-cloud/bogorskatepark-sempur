# BCM continuation release report — v0.7.12

Date: 2026-12-14
Base checkpoint: `BCM-Management-System-v0.7.11-RECOVERY-RACE-HARDENED.zip`
Release type: additive Phase 8 hardening checkpoint; not production acceptance.

## Implementation delivered

1. Added migration 019 to enforce uniqueness of normalized provider transaction references within an organization and tender type.
2. Added a migration preflight that stops and identifies duplicate historical payment rows instead of changing financial history.
3. Added SQL structural smoke coverage for the unique index.
4. Added a two-sale, two-idempotency-key concurrent staging harness to prove only one payment can claim a shared provider reference after migration 019 is applied.
5. Added Node regression tests and updated migration inventory/staging runner to require 19 migrations.
6. Preserved the existing canonical sales, inventory, payment, settlement and journal business logic. Brand allocation remains 85%; Store allocation remains 15%.

## Changed files

- `README.md`
- `package.json`
- `scripts/run-provider-reference-concurrency.sh` (new)
- `scripts/run-staging-acceptance.mjs`
- `scripts/verify-migration-bundle.mjs`
- `supabase/migrations/202612140019_phase8_provider_reference_uniqueness.sql` (new)
- `supabase/tests/phase8_provider_reference_uniqueness_smoke.sql` (new)
- `tests/phase0-4-final-audit.test.mjs`
- `tests/phase7-pos.test.mjs`
- `tests/phase8-payment-reference.test.mjs` (new)
- `tests/staging-qa-tooling.test.mjs`
- `tests/staging-runner.test.mjs`
- `docs/PHASE8_PROVIDER_REFERENCE_HARDENING_v0.7.12.md` (new)
- `docs/PHASE_STATUS_v0.7.12.md` (new)
- `docs/CONTINUATION_RELEASE_REPORT_v0.7.12.md` (new)

## Local verification evidence

| Command | Result |
|---|---|
| `npm test` | PASS — 79 passed, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 19 ordered migrations, 18 SQL smoke tests |
| `bash -n scripts/*.sh` | PASS |
| `python3 -m py_compile scripts/*.py` | PASS |
| `npm run typecheck` | BLOCKED — React, React DOM, Supabase JS, Lucide and JSX type packages unavailable |
| `npm run build` | BLOCKED — same missing dependencies |
| PostgreSQL migration replay | NOT RUN — `psql`, Supabase CLI and Docker unavailable |
| RLS / real concurrency / reconciliation | NOT RUN — requires isolated staging database and fixtures |
| Backup / restore | NOT RUN — PostgreSQL backup/restore tools unavailable |
| Browser / physical device acceptance | NOT RUN — no deployed staging URL or cashier device available |

## Release decision

This ZIP is a complete source checkpoint for continued development and controlled staging migration. It is not approved for production use. The new migration has not been applied to a database in this environment. If existing duplicate provider references are found, reconcile them explicitly with traceable adjustment records before retrying migration 019. Do not edit or silently recalculate historical payment, settlement, journal, or stock records.

Mandatory production gates remain open: clean migration replay, four-role RLS acceptance, database concurrency, financial reconciliation, backup/restore, deployed browser workflows, responsive/device acceptance, and dependency-backed typecheck/build.
