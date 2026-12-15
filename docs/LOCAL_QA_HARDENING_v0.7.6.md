# BCM v0.7.6 — local QA hardening record

## Changes

1. `scripts/run-rls-role-matrix.sh`: validates the outsider fixture organization is distinct from the organization used by owner/admin/supervisor/cashier. Without this, a misconfigured fifth fixture could silently invalidate the intended cross-tenant test.
2. `scripts/run-concurrency-idempotency.sh`: validates payment amount is finite and strictly greater than zero using Python `Decimal`; `0`, `0.00`, and non-finite values fail before any PostgreSQL connection.
3. `scripts/backup-db.sh`: requires `BCM_STAGING_DATABASE_URL` and `BCM_STAGING_CONFIRM=YES`, and writes a clearly named staging backup. This removes the previous generic `DATABASE_URL` wording that could lead an operator to point the helper at production unintentionally.
4. Runbook and package version updated to v0.7.6.

## Verification executed

- `npm test`: 72 passed, 0 failed.
- `npm run verify:migrations`: 18 ordered migrations; 17 SQL smoke test files; required inventory present.
- `bash -n scripts/*.sh`: passed.
- `python3 -m py_compile scripts/pg-run.py scripts/browser-smoke.py`: passed.

## Not executed / acceptance blockers

No Supabase integration is connected, and this environment has no PostgreSQL client tools, Supabase CLI, Docker, staging URL, disposable role fixtures, deployed application URL, or physical cashier hardware. Therefore no live database, RLS, concurrency, reconciliation, backup/restore, deployed-browser, or device test is claimed. No database was modified.

## Locked business rule

The 85% brand / 15% store allocation remains unchanged in migrations and source.
