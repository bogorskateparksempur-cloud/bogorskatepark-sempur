# BCM Phase 0–4 changelog — v0.4.4

## Changes

1. Evidence integrity: new trigger checks that financial evidence references resolve to a real private storage object scoped to the current organization.
2. Provider-fee UI: replaced a manual object-path input with a real file input wired to `feeEvidence` and `uploadFinancialEvidence`.
3. Payment reconciliation UX: new `unresolved_sale_payment_attempts` view filters out already-reconciled UNKNOWN payment attempts; Sales workspace consumes that view.
4. Compensation accounting: added account 2020 (compensation payable) and 5030 (compensation expense). New negligence liabilities generate their own balanced recognition journal.
5. Monthly settlement: pending compensation liabilities are snapshotted into a dedicated settlement-line table, included in the total due, paid together with brand settlement, and marked settled only after the settlement is marked paid.
6. Safety: legacy compensation liabilities without recognition journals stop migration 012 for explicit owner review rather than silently entering a settlement without accounting recognition. Existing prepared/approved settlements that predate compensation integration also cannot be silently treated as complete.

## Verification

- Source-contract tests: 23 passed, 0 failed.
- TypeScript build: not verified; package installation timed out and dependencies are unavailable.
- PostgreSQL migration execution, RLS, triggers, deferred journal constraints, and concurrency: not verified; no disposable database/CLI available.
- No production resources were changed.
