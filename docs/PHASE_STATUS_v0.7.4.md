# BCM phase status — v0.7.4

| Phase | Status |
|---|---|
| 0–4 | Source checkpoint carried forward; NOT ACCEPTED pending staging migrations, JWT/RLS role matrix, accounting/settlement reconciliation and verified backup/restore. |
| 5 | HR/payroll source checkpoint; NOT ACCEPTED pending database, RLS, payroll calculation and runtime validation. |
| 6 | Dashboard/reports/documents source checkpoint; NOT ACCEPTED pending permission, export and browser validation. |
| 7 | POS/offline intent/barcode/receipt/checkout source checkpoint; NOT ACCEPTED pending staging migration replay, JWT/RLS, payment-provider, concurrency and physical-device acceptance. |
| 8 | Not started; gated on acceptance of prior phases. |

## v0.7.4 changes

- Added `scripts/verify-migration-bundle.mjs` to verify the ordered 001–018 migration inventory, SQL dollar-quote pairing, and required smoke-test inventory.
- Added `scripts/run-staging-acceptance.mjs` to verify an already-migrated PostgreSQL staging database and run read-only SQL smoke scripts.
- Added a read-only guard requiring `BCM_STAGING_CONFIRM=YES` and a PostgreSQL URL; credentials are not printed or passed through to child processes.
- Added tests for migration inventory and runner fail-closed behavior.
- No production database was accessed or modified during this source-only checkpoint.

The 85% brand / 15% store allocation and canonical sales/accounting engine remain unchanged. No phase is declared production accepted.
