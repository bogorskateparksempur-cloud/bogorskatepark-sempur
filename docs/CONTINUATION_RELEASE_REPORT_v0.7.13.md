# BCM continuation release report — v0.7.13

Date: 2026-12-14
Base checkpoint: `BCM-Management-System-v0.7.12-PROVIDER-REFERENCE-HARDENED.zip`
Release type: additive Phase 8 hardening checkpoint; not production acceptance.

## Defects addressed

1. **Cross-table provider reference collision:** migration 019 only enforced uniqueness for references stored in `sale_payments`. The later unknown-payment reconciliation path stores a trusted provider reference in `sale_payment_reconciliations`, which left a cross-table duplicate path.
2. **Idempotency payload drift:** the payment RPC previously returned an existing payment for a reused key bound to the same sale without comparing all material payment request fields. A changed amount/tender/reference/evidence could be mistaken for a safe replay.
3. **Post-completion retry:** a legitimate retry after checkout/session completion could be rejected because the open-session guard ran before matching idempotency replay resolution.
4. **Release metadata drift:** README's leading version/baseline still identified v0.7.9 while package metadata and the checkpoint history had advanced.

## Implementation

- Added migration 020 `202612140020_phase8_cross_table_provider_reference_guard.sql`:
  - preflights normalized provider references across initial payment rows and reconciliation rows;
  - fails safely when one normalized reference belongs to multiple payment IDs;
  - uses the same transaction-scoped advisory lock for inserts into both tables;
  - permits the same reference to be represented in both tables only for the same payment;
  - adds insert triggers on both tables without changing historical rows.
- Added migration 021 `202612140021_phase8_payment_idempotency_payload_binding.sql`:
  - binds an idempotency key to tender, amount, status, provider name/reference, evidence path and verification source;
  - rejects payload drift with SQLSTATE `22023`;
  - resolves matching retries before open-session/pending-sale checks while retaining cashier-to-original-sale ownership validation;
  - does not authorize a new payment after session closure.
- Added structural SQL smoke coverage for migration 020; retained the migration 021 smoke test.
- Added source-contract regression tests for both changes.
- Updated migration verification and staging acceptance to require all 21 ordered migrations.
- Corrected README current checkpoint metadata and package version to `0.7.13`.
- No changes to the Brand 85% / Store 15% allocation, pricing rules, historical payments, inventory, journal entries or settlements.

## Local verification evidence

| Command/check | Result |
|---|---|
| `npm test` | PASS — 83 passed, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 21 ordered migrations, 20 SQL smoke tests |
| `bash -n scripts/*.sh` | PASS |
| `python3 -m py_compile scripts/*.py` | PASS |
| `npm run typecheck` | BLOCKED — React, React DOM, Supabase JS, Lucide and JSX type packages are not installed |
| `npm run build` | BLOCKED — same missing dependencies prevent TypeScript compilation; Vite build did not start |
| `npm install --ignore-scripts --no-audit --no-fund` | BLOCKED — command timed out; dependencies could not be retrieved |
| PostgreSQL migration replay | NOT RUN — `psql`, PostgreSQL server, Supabase CLI and Docker unavailable |
| Real cross-table provider-reference race | NOT RUN — requires disposable PostgreSQL/Supabase staging and isolated fixtures |
| Four-role RLS acceptance | NOT RUN — requires staging identities/JWTs |
| Financial reconciliation | NOT RUN — requires staging database fixtures and trusted payment evidence |
| Backup/restore | NOT RUN — `pg_dump` and `pg_restore` unavailable |
| Browser acceptance | NOT RUN — no deployed staging URL, login credentials or Playwright setup supplied |
| Physical POS device acceptance | NOT RUN — no cashier device available |

## Changed files

- `README.md`
- `package.json`
- `scripts/verify-migration-bundle.mjs`
- `scripts/run-staging-acceptance.mjs`
- `supabase/migrations/202612140020_phase8_cross_table_provider_reference_guard.sql` (new)
- `supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql` (new in this continuation bundle)
- `supabase/tests/phase8_cross_table_provider_reference_smoke.sql` (new)
- `supabase/tests/phase8_payment_idempotency_payload_binding_smoke.sql`
- `tests/phase8-payment-reference.test.mjs`
- `tests/phase8-payment-idempotency-binding.test.mjs`
- `tests/staging-qa-tooling.test.mjs`
- `tests/phase7-pos.test.mjs`
- `tests/phase0-4-final-audit.test.mjs`
- `tests/staging-runner.test.mjs`
- `docs/PHASE8_CROSS_TABLE_PROVIDER_REFERENCE_v0.7.13.md` (new)
- `docs/PHASE8_PAYMENT_IDEMPOTENCY_BINDING_v0.7.13.md` (new)
- `docs/PHASE_STATUS_v0.7.13.md` (new)
- `docs/CONTINUATION_RELEASE_REPORT_v0.7.13.md` (new)

## Release decision

This ZIP is a complete source checkpoint for continued development and controlled staging review. It is **not approved for production use**. Static source tests do not prove trigger behavior, PostgreSQL concurrency, RLS, financial reconciliation or restore integrity. Apply migrations 001–021 only to a disposable staging database after reviewing migration preflight failures. If historical reference collisions are found, reconcile them explicitly with traceable adjustment records; do not mutate historical payment, settlement, journal or stock facts.

Mandatory production gates remain open: clean migration replay, four-role RLS acceptance, real cross-table concurrency, payment idempotency integration, financial reconciliation, backup/restore, deployed browser workflows, responsive/device acceptance, security acceptance, dependency-backed typecheck and production build.
