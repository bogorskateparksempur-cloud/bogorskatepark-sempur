# BCM Next-Generation Implementation Roadmap — corrected product scope

> Historical checkpoint (2026-12-16, v0.7.22 / POS v0.18.1): counts, test results and revision numbers below describe that supplied baseline, not the current v0.7.23 source. See `RELEASE_REPORT_v0.7.23.md`, `TEST_EXECUTION_v0.7.23.md` and `AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md` for the current status.

## Product objective

BCM is an internal operational and financial management system for authorized Bogor Collective Market staff. POS captures cashier sales; Management supports store administration, stock, accounting, settlement and reporting. Both use one BCM Core/Supabase source of truth. Individual Brand owners have no login or access.

The operating principle is **input the event once; automatically process and report its consequences**. Staff manually records goods receipts, opening stock, physical stocktake, expenses and approved corrections. Core automatically updates stock, sales, allocation, journals and reports when the relevant event is valid and committed.

## Phase 1 — Source and architecture audit

**Completed for supplied source archives**
- Extracted and inspected Core v0.7.22 and POS v0.18.1.
- Mapped application structure, package scripts, POS/Core contract, migrations, tests, environment templates and deployment configuration.
- Confirmed separate clients over one canonical Core/Supabase authority.
- Corrected the mistaken interpretation that a Brand-owner portal is a missing feature.

## Phase 2 — Critical correctness and security

**Source changes already present in supplied baseline**
- Migration 025 hardens trigger-only SECURITY DEFINER function privileges.
- Migration 026 preflights duplicate active outlets and enforces at most one active outlet per organization.
- POS handshake requires schema revision 25 and the single-store capability.
- Migration inventory and regression tests expect 27 ordered migrations.

**Still required**
- Replay migrations 001–026 on isolated staging.
- Verify zero-active and duplicate-active outlet behavior against PostgreSQL.
- Run internal BCM role RLS/RPC matrix (owner/admin/supervisor/cashier/staff), cross-organization denial, payment idempotency and provider-reference concurrency.
- Verify Storage policies and accounting reconciliation.

## Phase 3 — Cashier experience

Existing source includes search, keyboard-wedge barcode input, multi-Brand cart, cash/non-cash handling, cashier sessions, pending-attempt recovery and receipt printing.

**Still required**
- Run browser tests on desktop/tablet/mobile.
- Test real cashier devices and ESC/POS printers.
- Decide whether standalone POS should adopt the Core IndexedDB draft-intent queue through a shared SDK, without enabling offline checkout or offline stock posting.

## Phase 4 — Core integration and automatic processing

- Validate contract revision 25 against actual staging database.
- Verify goods receipt and stocktake event flows, ledger/balance updates, sale finalization, returns/refunds, journals and settlement calculations.
- Test exact replay, unknown payment reconciliation, stock exactly-once and balanced journal finalization.
- Verify POS and Management reflect the same canonical transaction/stock facts for the same period and authorization scope.

## Phase 5 — Internal BCM RBAC (not Brand-owner access)

- Keep `owner` role explicitly defined as the BCM organization's authorized internal owner-level user.
- Maintain least-privilege access for internal owner/admin/supervisor/cashier/staff roles.
- Test separation of cashier, stock, finance, settlement, approval and audit permissions.
- Ensure no Brand-owner account, external portal, or external Brand-scoped access is introduced. `brand_owners` remains internal contact/master data.

## Phase 6 — Business intelligence and reporting

**Present in source**
- Dashboard and report workspaces, Brand/SKU performance, best-selling SKU, consignment expiry visibility, and ledger-derived trends.

**Still required**
- Validate all report definitions against canonical source records and completed returns/refunds.
- Establish server-side authorized aggregate query contracts for large-scale reporting.
- Expand reconciled views for sales, payments, returns, stock movements, settlement deductions, expenses and cash flow.
- Add forecasting only after sufficient historical data and quality checks. Any AI assistant must use permission-scoped read-only data and require human approval for sensitive actions.

## Phase 7 — Performance and reliability

- Profile real catalog search, dashboard, reports and large tables.
- Add measured indexes and pagination improvements only where evidence supports them.
- Test network loss, ambiguous RPC responses, restart recovery and duplicate retries.
- Verify Realtime publication and polling fallback freshness indicators.
- Add observability without exposing secrets or payment evidence.

## Phase 8 — Production acceptance

Required external gates:
1. Genuine lockfiles and clean `npm ci` for both apps.
2. Real TypeScript checks and production builds.
3. Full 001–026 migration replay on disposable staging.
4. All 25 SQL smoke tests.
5. Internal-role RLS matrix, payment/provider concurrency and financial reconciliation.
6. Backup/restore and rollback drill.
7. Browser responsive and authentication acceptance.
8. Real printer and live Realtime acceptance.
9. Accounting/business owner sign-off and documented production migration approval.

## Phase 9 — Release

Only call a build production-ready after all Phase 8 gates pass with retained evidence. The current package is a complete source delivery candidate with corrected scope, but remains **NOT production-approved** while external runtime gates are outstanding.
