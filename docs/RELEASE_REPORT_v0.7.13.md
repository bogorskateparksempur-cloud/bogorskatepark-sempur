# BCM Management System — v0.7.13 implementation report

Date: 2026-12-14

## Scope completed in this checkpoint

The project continues from the v0.7.12 source. No project rebuild or architecture replacement was performed.

### Payment idempotency hardening

Added `supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql`.

- Serializes claims for the same organization-scoped payment idempotency key with a transaction advisory lock, including requests targeting different sale rows.
- Looks up an existing payment before requiring the sale to remain `pending_payment` or the cashier session to remain open.
- Replays only if the existing payment matches sale, tender type, amount, status, provider name, provider reference, evidence path and effective verification source.
- Rejects payload drift with SQLSTATE `22023`.
- Keeps cashier replay limited to the cashier who owns the original sale/session.
- Preserves existing permissions and the trusted owner-controlled non-cash payment verification policy.

### Existing provider-reference hardening retained

- Migration 019: normalized unique reference index on `sale_payments`.
- Migration 020: transaction-lock-protected uniqueness across `sale_payments` and `sale_payment_reconciliations`, allowing the same reference only for the same payment.
- Migration 021: full payment idempotency payload binding.

## Business invariants

- Brand share remains 85%; Store share remains 15%.
- No historical financial record is recalculated or rewritten.
- No production data was accessed or changed.
- No live provider integration is claimed.

## Files changed or added

- `package.json` — version advanced to 0.7.13.
- `README.md` — checkpoint, migration sequence and acceptance limits updated.
- `scripts/verify-migration-bundle.mjs` — inventory updated to 21 migrations and new SQL smoke requirement.
- `scripts/run-staging-acceptance.mjs` — ledger acceptance updated to 21 migrations.
- `supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql` — new additive RPC hardening migration.
- `supabase/tests/phase8_payment_idempotency_payload_binding_smoke.sql` — deployed function-definition smoke check.
- `tests/phase8-payment-idempotency-binding.test.mjs` — new regression tests.
- `tests/phase0-4-final-audit.test.mjs`, `tests/phase7-pos.test.mjs`, `tests/staging-qa-tooling.test.mjs`, `tests/staging-runner.test.mjs` — version and migration inventory assertions updated.
- `docs/PHASE8_PAYMENT_IDEMPOTENCY_HARDENING_v0.7.13.md` — implementation detail and limitations.
- `docs/PHASE_STATUS_v0.7.13.md` — acceptance status.
- `docs/RELEASE_REPORT_v0.7.13.md` — this report.

## Verification performed in this environment

| Command/check | Result |
|---|---|
| `npm test` | PASS — 83 passed, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 21 ordered migrations, 20 SQL smoke tests |
| `bash -n scripts/*.sh` | PASS |
| `python3 -m py_compile scripts/*.py` | PASS |
| `npm run typecheck` | BLOCKED/FAIL — React, React DOM, Supabase JS and JSX type dependencies are not installed; resulting module/JSX type errors cannot establish source correctness |
| `npm run build` | BLOCKED/FAIL — required dependencies are absent; production bundle not produced |
| PostgreSQL migration replay | NOT RUN — `psql`, Supabase CLI and Docker are unavailable |
| RLS four-role acceptance | NOT RUN — requires disposable Supabase/PostgreSQL staging identities |
| Real payment/concurrency transaction tests | NOT RUN — requires disposable PostgreSQL staging and fixtures |
| Financial reconciliation | NOT RUN — requires disposable PostgreSQL staging |
| Backup and independent restore | NOT RUN — requires isolated source and target databases |
| Browser and physical POS acceptance | NOT RUN — requires deployed staging and cashier device |

## Release decision

**Development checkpoint only — not production-ready.** Static source tests do not prove PostgreSQL transaction behavior. The 85:15 invariant is preserved in source and existing tests, but full database reconciliation and all production acceptance gates remain open.

Do not apply the new migrations to production as part of this checkpoint. First replay migrations 001–021 in a disposable clean staging database, resolve any preflight collisions explicitly, and run the full staging acceptance suite.
