> Current development checkpoint: v0.7.23 (CORE ⇄ POS synchronization audit: POS contract revision 26, server-computed POS day summary, PostgreSQL-backed integration suite; all production acceptance gates remain independently blocked until staging evidence exists). This is not a production release.

# Bogor Collective Market — Management System

**Version:** 0.7.23 · **Phase:** 0–8 development increments

React 19 + TypeScript + Vite frontend with Supabase Auth/database integration.

## Verification status at v0.7.23 (what is and is not proven)

| Gate | Status | Notes |
|------|--------|-------|
| `npm test` (source-contract + static-analysis + model suite) | PASS (140/140; 2 proxy-typecheck tests skip by design) | Source-contract tests do **not** prove the app compiles or the SQL executes. |
| `npm run verify:migrations`, `npm run audit:sql` | PASS | 28 ordered migrations / 26 SQL smoke files; static SQL only, SQL is never executed by these two. |
| `npm run test:integration` (replays every migration on a throw-away PostgreSQL database and drives it as the `authenticated` role) | PASS (61/61 on PostgreSQL 16.15; CI job on PostgreSQL 17) | Proves CORE ⇄ POS synchronization, idempotency, concurrency and the books. 23 of the 26 SQL smoke files also execute and pass; the other three are psql scripts for staging. |
| `npm run typecheck:offline` (proxy, stubbed externals) | PASS (0 diagnostics; proxy only) | Proxy only. Authoritative gate is `npm run typecheck`. |
| `npm run typecheck`, `npm run build` (real dependencies) | **BLOCKED** | npm registry unreachable in the audit sandbox. Run on a networked machine. |
| PostgreSQL replay, SQL smoke, RLS matrix, concurrency, reconciliation, backup/restore | **NOT RUN** | Need a disposable PostgreSQL/Supabase database. |
| Browser smoke / responsive UI | **BLOCKED** | Needs the built app. |
| `package-lock.json` | **NOT INCLUDED** | npm registry install timed out in this environment; run `npm install` once on a networked machine and commit the generated lockfile. |

## Included

- Existing Phase 1 management shell, authenticated role-based access gate (owner/admin/supervisor/cashier), dashboard, and Brand & Owner module.
- Connected Product & SKU catalogue.
- Multi-variant product creation through an atomic database RPC.
- Globally unique immutable SKU generation in the database.
- Append-only effective-dated price changes.
- Product detail view with variants, price history, and available audit events.
- Product metadata/status editing, append-only variant issuance, and variant activation/deactivation.
- Category and status filters; future price schedules remain visible in history but are not shown as active.
- Database effective-price view that exposes only currently eligible variants under active brand contracts.
- Responsive catalogue and product forms.
- Phase 3 server-authoritative sales draft, approved brand discount, 85/15 allocation, multi-tender payment state, idempotency, expiry-aware stock posting, and Penjualan workspace.
- Phase 4 starter chart of accounts, double-entry journals, provider fee recording, full monthly brand settlement including separately journaled store-negligence compensation, controlled expenses, ledger-derived reports, and Finance workspace.
- Live dashboard KPIs sourced from paid sales, open settlements and inventory ledger balances; load failures are surfaced rather than replaced with fabricated zeroes.
- Read-only operational Reports workspace for paid sales, settlements and journals, with date filters and bounded query sizes.
- Settings workspace backed by immutable, effective-dated `create_system_setting_version` RPC and visible history; locked BCM rules are read-only.
- Customer return, refund and exchange workflow with quantity caps, approval, private payout evidence, immutable reversal journals and session-aware cash refunds.
- Post-settlement provider fee adjustment ledger, brand receivable accounting and application to a later settlement without rewriting a paid settlement.
- Daily scheduled in-app consignment expiry notifications with deduplication and per-user RLS.
- Multi-user owner/admin/supervisor/cashier access, cashier-owned sessions and owner-managed role assignment for existing Auth users.
- Backup/restore scripts with archive verification and isolated-target restore safeguards.
- Phase 5 HR workspace: employee directory, attendance, leave approvals, restricted compensation master, and controlled payroll runs.
- Phase 6 ledger-derived dashboard trend, read-only reports, bounded CSV exports, and printable operations/settlement documents.
- Legacy embedded cashier route is no longer exposed in Management. The standalone BCM POS owns checkout; Management Penjualan is for transaction monitoring and owner-controlled reconciliation.
- Phase 8 versioned POS integration contract (`bcm.pos` v1), authenticated backend handshake, typed RPC adapter, draft/payment payload binding, cross-table provider-reference guards on insert/update, and offline queue schema migration with corruption detection and cross-tab notifications.
- Migration 026 enforces at most one active outlet per organization; migration 027 allows cashiers to upload/read payment evidence only for their own sale; migration 028 publishes POS contract schema revision 26 (server-computed operational sales summary; the `brands`, `brand_contracts` and `variant_active_prices` read models). POS v0.18.2 requires revision 26.
- Authority per domain, synchronization mechanism and the audit of the two-application ("cloning") architecture: `docs/DUAL-APP-DATA-CONSISTENCY.md`, `docs/AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md` (Indonesian), `docs/RESIDUAL_RISKS_v0.7.23.md`.

## Confirmed internal-only product boundary

BCM Management and BCM POS are for authorized internal BCM staff. Individual Brand owners do not receive accounts and cannot access internal transactions, stock, reports, accounting or settlement. `brand_owners` is internal Brand contact/master data; `user_profiles.role = 'owner'` means an authorized BCM organization user, not an individual Brand owner. See `docs/BCM_INTERNAL_OPERATING_MODEL.md` and `docs/SECURITY_AUDIT.md`.

## Setup

1. Install dependencies with `npm install` in a network-enabled environment.
2. Copy `.env.example` to `.env` and set the verified Supabase project URL and anon key.
3. Review and apply migrations in order to a **disposable development Supabase project**:
   - `supabase/migrations/202612140001_foundation.sql`
   - `supabase/migrations/202612140002_brand_product.sql`
   - `supabase/migrations/202612140003_product_sku_atomic.sql`
   - `supabase/migrations/202612140004_catalog_hardening.sql`
   - `supabase/migrations/202612140005_rbac_settings_hardening.sql`
   - `supabase/migrations/202612140006_inventory_receiving_stocktake.sql`
   - `supabase/migrations/202612140007_inventory_returns_exceptions.sql`
   - `supabase/migrations/202612140008_sales_payment_engine.sql`
   - `supabase/migrations/202612140009_finance_accounting_settlement.sql`
   - `supabase/migrations/202612140010_phase0_4_control_fixes.sql`
   - `supabase/migrations/202612140011_phase0_4_accounting_completion.sql`
   - `supabase/migrations/202612140012_phase0_4_settlement_compensation_and_queue.sql`
   - `supabase/migrations/202612140013_cashier_session_control.sql`
   - `supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql`
   - `supabase/migrations/202612140015_phase5_hr_payroll.sql`
   - `supabase/migrations/202612140016_phase7_pos_receipt_audit.sql`
   - `supabase/migrations/202612140017_phase7_pos_idempotency_scope.sql`
   - `supabase/migrations/202612140018_phase7_cashier_checkout_access.sql`
   - `supabase/migrations/202612140019_phase8_provider_reference_uniqueness.sql`
   - `supabase/migrations/202612140020_phase8_cross_table_provider_reference_guard.sql`
   - `supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql`
   - `supabase/migrations/202612140022_pos_integration_contract.sql`
   - `supabase/migrations/202612140023_phase8_provider_reference_update_guard.sql`
   - `supabase/migrations/202612140024_phase8_pos_draft_payload_binding.sql`
   - `supabase/migrations/20261215161930_bcm_security_revoke_public_execute_on_trigger_functions.sql`
   - `supabase/migrations/20261215162000_single_active_store_invariant.sql`
   - `supabase/migrations/20261216100000_pos_cashier_payment_evidence_access.sql`
4. Create an Auth user and promote the intended owner through the trusted SQL bootstrap described in the Phase 1 documentation.
5. Run all SQL smoke scripts in `supabase/tests/` on the disposable database, including `phase0_4_returns_fees_notifications_multicashier_smoke.sql`, `phase7_pos_receipt_audit_smoke.sql`, and `phase7_pos_idempotency_scope_smoke.sql`.
6. Run `npm test`, `npm run audit:sql`, `npm run typecheck`, and `npm run build`. (`npm run typecheck:offline` is a labelled proxy for sandboxes without registry access; it never replaces `npm run typecheck`.)

Never put a Supabase `service_role` key in frontend environment variables.

## Deployment preparation

- Netlify build/publish configuration and SPA fallback: `netlify.toml`.
- GitHub Actions verification workflow: `.github/workflows/ci.yml`.
- Node runtime pin: `.node-version` (22.16.0).
- Step-by-step staging deployment and production release gates: `docs/DEPLOYMENT_GITHUB_SUPABASE_NETLIFY.md`.
- These additions prepare repository and staging deployment; they do not certify production readiness.

## Important limitations

- Phase 7 adds an IndexedDB queue for uncommitted offline draft intents, server-side revalidation on sync, keyboard-wedge barcode input, and paid-only receipt preview/browser printing with server-side reprint audit. It is not a full offline PWA, camera barcode integration, hardware print spooler, or automatic PDF archive.

- Migrations 001–028 replay cleanly on a local PostgreSQL 16 database in the integration suite, but have not been applied to the hosted Supabase staging project (it is at migration 025). Migration 012 intentionally stops if legacy compensation liabilities have no recognition journal; reconcile those records before applying it.
- Required runtime/type packages are absent from this working environment. `npm run typecheck` and `npm run build` require dependency installation in a network-enabled environment; the Node source-contract suite validates source contracts but is not a substitute for full TypeScript compilation or a production build. None of these replaces database/runtime verification.
- RLS, SECURITY DEFINER behavior, concurrency, and transaction rollback require disposable-database integration tests.
- Chargeback automation, live payment-provider API integration, outbound email/SMS/push delivery, customer store-credit netting, and mixed-tender partial refunds are not implemented. Exchange is currently a separately paid replacement sale linked to a returned sale, with the original purchase refund separately evidenced; it is not a no-cash swap. In-app notification scheduling requires `pg_cron` or a trusted external scheduler. The return journal uses returned sale-line allocations and fails closed if brand/store allocations do not reconcile exactly.
- This is not production-ready and must not be connected to live store operations.

See `docs/PHASE3_SALES_ENGINE_v0.4.0.md`, `docs/PHASE4_FINANCE_ACCOUNTING_v0.4.1.md`, `docs/PHASE4_CHANGELOG_v0.4.1.md`, and `docs/PHASE_STATUS_v0.4.1.md` for current implementation boundaries, verification results, and release gates.

## Current development baseline

- Package version: `0.7.23` (development increment; not a production release).
- Phase 0 architecture and risk artifacts: `docs/PHASE0_ARCHITECTURE_BLUEPRINT.md`, `docs/PHASE0_RISK_REGISTER.md`, and `docs/PHASE_ROADMAP_PHASE0_PHASE8.md`.
- Phase 1.2 permission/settings migration: `supabase/migrations/202612140005_rbac_settings_hardening.sql`.
- Phase 2 inventory migrations: `202612140006_inventory_receiving_stocktake.sql` and `202612140007_inventory_returns_exceptions.sql`.
- Phase 1.2 change record: `docs/PHASE1_CHANGELOG_v0.1.2.md`.
- Phase 3 increment: `docs/PHASE3_SALES_ENGINE_v0.4.0.md`.
- Phase 4 increment: `docs/PHASE4_FINANCE_ACCOUNTING_v0.4.1.md`.
- Current audit and verification status: `docs/AUDIT_v0.7.23_FORENSIC.md` and `docs/TEST_EXECUTION_v0.7.23.md`. Residual risks: `docs/RESIDUAL_RISKS_v0.7.23.md`. Owner decisions that block go-live: `docs/OWNER_DECISIONS_v0.7.23.md`. Prior phase status: `docs/PHASE_STATUS_v0.7.15.md`. The project remains a development build. PostgreSQL migration execution, RLS integration tests, full dependency-based build, and device QA must pass before any release claim.

## History

Per-version checkpoint notes (v0.4.8 → v0.7.16) live in `CHANGELOG.md`.

## Dual-application data consistency

See `docs/DUAL-APP-DATA-CONSISTENCY.md`. The standalone BCM POS and BCM Management System use the same canonical BCM Core sales, payment, inventory, and financial records. Management daily sales reporting uses the same Asia/Jakarta date boundary and finalized-paid status definition as POS; dashboard result sets are paginated rather than silently capped at a fixed row count.
