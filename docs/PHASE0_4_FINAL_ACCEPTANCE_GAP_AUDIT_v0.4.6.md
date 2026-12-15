# BCM Phase 0–4 — Final Acceptance Gap Audit v0.4.6

Date: 14 December 2026. This is a source audit, not a release declaration.

## Decision

Phase 0–4 are **NOT accepted** and must not be described as complete or production-ready. The source contains implemented work in catalog, receiving/inventory, stocktake, sales draft/payment reconciliation, provider fees, expenses, settlements, and core journal reporting. However, the repository itself still declares critical workflows incomplete and the runtime acceptance environment is unavailable.

## Confirmed source-level gaps

1. `src/App.tsx` routes `Laporan` and `Pengaturan` to `ModulePlaceholder`; these are not operational modules.
2. Dashboard KPIs are hard-coded placeholders and the control panel reports authentication/database/POS as pending. It is not a live dashboard.
3. Sales schema has `reversal_pending`/`reversed` statuses, but no complete customer-return/refund/exchange workflow is present in the migration chain. A status enum is not an implementation.
4. Finance supports initial settlement, fees, expenses and core journal reports, but late provider fee handling after settlement approval/payment is not an auditable adjustment workflow.
5. Cashier-session lifecycle (opening float, cashier ownership, cash movements, closing count, variance investigation and close approval) is not end-to-end implemented. `sales.cashier_session_id` is only a nullable reference.
6. Scheduled delivery for H-7/H-3/due-date consignment alerts is not implemented as a verified scheduler/notification pipeline.
7. Backup and restore are not verified by a real recovery drill.
8. Phase 0 has unresolved decisions and the supplied master prompt's final section was truncated. The missing text cannot be reconstructed safely.

## Business-rule invariants to preserve

- Brand entitlement 85%; store share 15% calculated from original selling price.
- Discount burden is brand-side and requires valid brand approval; it must not reduce store share.
- Store 15% internal allocation: operations 8%, social campaign 3.5%, zakat 2.5%, Bank Collective 1%. These are allocations, not automatic cash expenses.
- Consignment inventory is not a store-owned inventory asset.
- No historical recalculation when rules change; each transaction retains its rule snapshot.
- No non-cash payment is marked paid based solely on customer-provided screenshot or assertion.
- No return/refund allocation is to be invented where the contractual financial responsibility is not specified.

## Environment verification

- `npm test`: 24/24 source-contract tests pass.
- `npm ci`: cannot run because repository has no package-lock.json.
- `npm install --ignore-scripts --no-audit --no-fund`: timed out.
- Global `tsc -b --pretty false`: fails because React, React DOM, Supabase JS, and Lucide packages/types are unavailable; this is not a valid clean typecheck.
- No PostgreSQL, psql, Docker, or Supabase CLI available. None of the 12 migrations or SQL smoke tests has been executed against PostgreSQL.
- No E2E browser, RLS, concurrent transaction, rollback, backup-restore, or payment-provider test was run.

## Required external acceptance gates

1. Supply the complete, untruncated master prompt tail and approve unresolved business/accounting decisions (rounding, tax treatment, customer-return allocation, exchange price differences, late fee treatment after settlement paid, receipt/legal text, data cutover).
2. Provision a disposable Supabase/PostgreSQL test project and run all migrations from an empty database in order, then run all SQL smoke tests.
3. Run RLS tests with anonymous, cashier, supervisor, admin, and owner identities, including cross-organization isolation.
4. Run concurrency/idempotency/rollback tests for SKU generation, stock consumption, payment finalization, settlement creation, journal posting and monthly stocktake.
5. Install from a committed lockfile; run full typecheck, production build, unit/integration/E2E tests.
6. Complete customer returns/refunds/exchanges, cashier sessions, late provider-fee adjustment, Reports and Settings operational UI, and scheduled consignment notifications.
7. Complete backup and restore drill; obtain accountant review of chart of accounts, journals, taxes and settlement presentation.
8. Owner acceptance on realistic test data before any production deployment.

## Release decision

**BLOCKED — Phase 0–4 not final. Phase 5–8 remain out of scope.** No production database, payment, or deployment action has been performed.
