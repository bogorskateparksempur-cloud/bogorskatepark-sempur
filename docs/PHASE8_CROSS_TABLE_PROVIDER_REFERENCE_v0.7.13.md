# BCM v0.7.13 — Cross-table provider-reference uniqueness

Date: 2026-12-14
Base checkpoint: v0.7.12

## Defect addressed

Migration 019 protects normalized provider references stored on `sale_payments`, but the unknown-payment reconciliation workflow stores its final trusted reference separately in `sale_payment_reconciliations`. Without a cross-table guard, a second payment could claim a reference already used by a reconciliation row, or a reconciliation could claim a reference already used by another payment.

## Implementation

- Added migration `202612140020_phase8_cross_table_provider_reference_guard.sql`.
- Added a preflight across both tables. A reference already associated with more than one distinct payment stops migration for explicit review; the migration does not edit, delete, merge, or recalculate historical records.
- Added insert triggers to both tables. Both use the same transaction-scoped advisory-lock key `(organization, tender, normalized reference)` before checking the other table, closing the cross-table race.
- The same normalized reference is allowed in both tables only when it belongs to the same payment, representing an initial observation followed by trusted reconciliation.
- Kept migration 019's per-table unique index. The 85:15 business allocation and all historical financial facts remain unchanged.
- Added a SQL structural smoke test and source-contract regression tests.

## Verification in this environment

- `npm test`: rerun required; expected suite includes the new cross-table guard regression tests.
- `npm run verify:migrations`: rerun required; expected 20 ordered migrations and 19 SQL smoke tests.
- `bash -n scripts/*.sh`: rerun required.
- `python3 -m py_compile scripts/*.py`: rerun required.
- PostgreSQL migration replay and actual payment-vs-reconciliation concurrency: not run; PostgreSQL client/server and staging credentials are unavailable in this environment.
- TypeScript and production build: blocked until dependencies can be installed.

## Acceptance boundary

The trigger implementation is a source-level change, not proof of a live database guarantee until migration 020 is applied to a disposable PostgreSQL/Supabase staging database and a real concurrent race test is run. The system is not production-ready. Existing historical collisions intentionally stop migration for traceable manual reconciliation.
