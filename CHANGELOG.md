# Changelog

## [0.7.23] — CORE ⇄ POS synchronization audit: contract revision 26 and PostgreSQL-backed integration suite

- Audited the two-application ("cloning") architecture: one Supabase database owned by Core, POS reading read models and writing only through idempotent RPCs. Classification and evidence: `docs/AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md`.
- Migration 028: POS contract schema revision 26 with the read-only RPC `get_pos_operational_sales_summary` (canonical verified-tender rule, Asia/Jakarta business day, the cashier's own visibility), the capability `operational_sales_summary_rpc`, and the `brands`, `brand_contracts` and `variant_active_prices` read models declared in the contract; `server_release` is now 0.7.23. Purely additive; revision-25 clients keep working. Fixes the false "payment totals do not match" alert for owner-reconciled QRIS/transfer sales.
- Added a PostgreSQL-backed integration suite (61 tests, `npm run test:integration`) and a reusable kit that the POS repository imports; CI job `integration` on `postgres:17`. Runs every migration, then drives both applications as the `authenticated` role: new products/prices/stock reach the terminal; a POS sale leaves one payment, one stock deduction and one balanced 85:15 journal; replay, payload binding and concurrency; stale-price terminals; a books checker proven to fail on corrupted books.
- Fixed three stale SQL smoke assertions (mutation-checked); the staging acceptance runner now matches the migration ledger by version or name; added a test that the contract never advertises a release newer than the package.
- Documented authority per domain and the synchronization mechanism; residual risks (`docs/RESIDUAL_RISKS_v0.7.23.md`): drafts do not reserve stock, non-cash sales are final only after owner reconciliation, Realtime is inert, POS has no returns screen.
- No production database or Supabase project was modified. Migrations 026–028 are not applied to staging; PostgreSQL 17, hosted behaviour and device acceptance remain required.

## [0.7.22] — Internal access boundary and POS payment evidence Storage policy

- Corrected BCM product boundary: internal BCM staff only; Brand owners have no login or access.
- Clarified `brand_owners` as internal Brand contact/master data and `user_profiles.role=owner` as the internal BCM organization role.
- Promoted POS payment-evidence Storage access into Core migration 027. Cashiers with `sales.operate` can upload/read evidence only for their own sale and organization.
- The new Storage policy does not grant payment verification, sale finalization, journal, settlement, update or delete authority.
- Added read-only SQL smoke coverage; migration inventory is 27 ordered migrations and 25 SQL smoke files.
- No production database was modified. Real PostgreSQL/Supabase replay, dependency-backed build, live RLS and device acceptance remain required.

## [0.7.18] — migration-chain consistency repair

- Promoted the existing SECURITY DEFINER trigger-function privilege hygiene migration into the ordered migration chain as `20261215161930_bcm_security_revoke_public_execute_on_trigger_functions.sql`.
- Updated migration inventory verification, staging acceptance guards, and source tests from 24 to 26 ordered migrations.
- Migration 025 is privilege hygiene only; migration 026 advances the POS integration schema floor to revision 25 for the new single-store invariant.
- Added migration 026: a preflight that fails without mutating rows if multiple active outlets already exist, followed by a unique partial index enforcing at most one active outlet per organization.
- Advanced the POS handshake floor to schema revision 25 and added the mandatory `single_active_store_per_organization` capability; the 85:15 contract remains unchanged.
- No production database was modified; PostgreSQL replay and staging acceptance remain external gates.

## [0.7.18]
- Added brand contract management (draft, activate, terminate); previously no brand could become sellable without manual SQL.
- Each Finance/Returns menu item now focuses its own section.
- Dashboard shortcuts and view selection are restricted to the role's navigation.
- Fixed UTC-vs-WIB date bugs (Reports range, Settings effective time, receiving date, HR defaults).
- Finance no longer fails to load when no active outlet exists.
- Returns loads lines for the selected sale (bulk fetch was capped at 3,000 rows).
- Not executed here: real build, database replay, browser tests.


All notable changes to the BCM Management System. This is a **development build**: no release listed here
is production-accepted (see `docs/TEST_EXECUTION_v0.7.17.md` for what has and has not been verified).

## [0.7.17] - 2026-12-15 — Forensic audit and compile-blocker repair

### Fixed
- **Build blocker** — `src/App.tsx`: inside the branch where `access==='unavailable'`, the code evaluated
  `access==='checking'` (TS2367, comparison of non-overlapping literal types; also logically dead). `npm run build`
  runs `tsc -b` first, so v0.7.15–v0.7.16 could not have compiled.
- **Build blocker** — `src/features/hr/HRWorkspace.tsx`: `supabase` (nullable import) was used inside ten nested
  `act(async()=>{…})` closures where TypeScript discards the earlier null guard (15 × TS18047). Each function now
  captures `const db=supabase` after its guard. Behaviour is unchanged (verified alias-only edit).
- Dashboard headline totals (today's sales, store share, open brand liabilities) were queried with a silent
  1,000-row limit. The dashboard now says so when the limit is reached instead of showing a possibly truncated
  total as complete.
- Stale user-visible status text ("PHASE 1 · FOUNDATION", "Phase 0–4 belum accepted") replaced with accurate text.

### Added
- `scripts/audit-sql-static.mjs` (`npm run audit:sql`): dependency-free static audit of the migration chain —
  RLS coverage (expands the `DO … FOREACH … EXECUTE format()` idiom), permissive policies, anon/public grants,
  SECURITY DEFINER hygiene, views without `security_invoker`, floats/cascades/destructive DDL, idempotency
  uniqueness, required append-only guards. Source-level only; it does not execute SQL.
- `scripts/offline-typecheck.mjs` (`npm run typecheck:offline`) with `tools/offline-typecheck/`: a clearly labelled
  **proxy** typecheck for sandboxes without registry access. It is not a substitute for `npm run typecheck`.
- Tests: `sql-static-audit` (incl. negative controls), `revenue-sharing-model` (exact-arithmetic executable
  specification of the locked 85:15 rule + constant locks across SQL/TS layers), `offline-typecheck` (incl. a
  negative control reproducing the two shipped defect classes), `proposed-migrations`, expanded `release-metadata`.
- `src/lib/version.ts`: single in-app version source, enforced equal to `package.json` by test.
- `docs/proposed-migrations/` (P1–P3): drafted, **unexecuted**, intentionally outside the migration chain.
- `docs/AUDIT_v0.7.17_FORENSIC.md`, `docs/TEST_EXECUTION_v0.7.17.md`, `docs/OWNER_DECISIONS_v0.7.17.md`,
  `docs/FINANCIAL_FORMULAS_v0.7.17.md`, `docs/RELEASE_REPORT_v0.7.17.md`.

### Changed
- README restructured: status first, per-version history moved into this file (duplicate v0.7.9 section removed).
- `tests/phase0-4-final-audit.test.mjs` no longer hard-codes the release number; consistency is enforced once by
  `tests/release-metadata.test.mjs`.

### Not changed (deliberate)
- No migration was added or edited; the chain remains 24 migrations. No RLS policy, function or table changed.
- No `package-lock.json` was generated: the npm registry was unreachable, and a lockfile must not be fabricated.
- The locked business rules (85:15, discount bearer, internal 8/3.5/2.5/1 allocation) are untouched and now
  regression-locked.

## [0.7.16] and earlier — legacy checkpoint notes
The sections below were moved verbatim from `README.md` (a duplicated v0.7.9 section was removed).

### Historical checkpoint — v0.5.0

See `docs/PHASE_STATUS_v0.7.1.md` and `docs/PHASE5_HR_PAYROLL_v0.5.0.md`. This remains a development checkpoint; Phase 0–4 have not been accepted for production, and Phase 5 requires PostgreSQL/RLS integration tests.

### Cashier sessions and multi-user access (migrations 013–014)

Cashier, supervisor, admin and owner roles can operate their own sessions according to their permission set. Sales and payments are bound to the authenticated operator's open session. Managers can review organization-scoped records; cashiers see their own sales and sessions. Cash refunds require the paying operator's open session and reduce expected drawer cash. Owner-managed access settings assign roles to already-authenticated users; user invitations are performed through Supabase Auth's trusted admin workflow. Apply migrations 013 and 014 in order and run the associated SQL smoke tests with separate role identities.

### v0.4.8 continuation bundle

See `docs/PHASE0_4_CONTINUATION_BUNDLE_v0.4.8.md` for customer returns/refunds/exchanges, post-settlement provider-fee adjustments, scheduled in-app consignment notifications, and multi-user cashier access. See `docs/BACKUP_RESTORE_RUNBOOK.md` for backup/restore drills. Migration 014 is additive; Phase 0–4 remain blocked pending real PostgreSQL/Supabase validation and a successful restore drill.

### Phase 5 — HR & Payroll (v0.5.0)

See `docs/PHASE5_HR_PAYROLL_v0.5.0.md`. The implementation adds employee directory, isolated compensation data, attendance, leave approvals, payroll periods/runs and server-side payroll transitions. Apply migration 015 after 014 and run `supabase/tests/phase5_hr_payroll_smoke.sql` in a disposable database. Phase 5 source tests do not replace PostgreSQL/RLS integration or legal payroll validation.

### Previous checkpoint — v0.7.15 (authentication and Supabase resilience)

The application now bounds session bootstrap, login, and role verification; distinguishes a temporary Supabase/database outage from a genuinely denied account; and offers retry paths without silently opening a local/demo workspace. See `docs/AUTH_AND_SUPABASE_RESILIENCE_v0.7.15.md`. This is a frontend reliability improvement, not proof that the live Supabase project or Netlify deployment is healthy.

### Previous checkpoint — v0.7.14 (POS integration and clone compatibility)

BCM now publishes an authenticated `bcm.pos` v1 contract handshake. A separately built cashier client must connect to the same Supabase project/database, verify schema revision 25 and the 85:15 rule, then use the shared typed RPC boundary rather than writing financial or stock tables directly. Migration 023 extends cross-table provider-reference protection to updates. Migration 024 binds draft idempotency to the normalized SKU/quantity/discount payload and permits safe exact replay. The frontend no longer calls journal posting a second time after `finalize_paid_sale`, because that RPC already posts stock and the balanced journal atomically. IndexedDB queue v3 migrates existing drafts without clearing them, validates records, rejects payload overwrites, broadcasts changes between same-origin tabs, auto-syncs on startup/reconnection, and exports/imports local draft backups. See `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md` and `docs/PHASE_STATUS_v0.7.14.md`. Live PostgreSQL/RLS/concurrency, backup/restore, browser/device acceptance and dependency-based build remain open.

### Historical checkpoint — v0.7.13 (Phase 8 continuation)

Migration 020 closes a cross-table duplicate-provider-reference path between initial `sale_payments` records and later `sale_payment_reconciliations`. Transaction-scoped advisory locks serialize claims, and the same reference may be observed twice only for the same payment. Migration 021 binds a payment idempotency key to every material request field and permits a matching retry after session/sale completion without reopening checkout access. Historical cross-table collisions stop migration for explicit reconciliation. Staging PostgreSQL, RLS, concurrency, backup/restore, browser/device acceptance and dependency-based build remain open. See `docs/PHASE8_CROSS_TABLE_PROVIDER_REFERENCE_v0.7.13.md`, `docs/PHASE8_PAYMENT_IDEMPOTENCY_HARDENING_v0.7.13.md` and `docs/PHASE_STATUS_v0.7.13.md`.

### Previous checkpoint — v0.7.12 (Phase 8 continuation)

Migration 019 adds a database unique index for normalized provider transaction references scoped by organization and tender type, with a dedicated staging concurrency harness. The migration preflights existing duplicates and stops rather than mutating historical payments. Local source tests pass, but PostgreSQL/RLS/concurrency/restore/browser/device acceptance and the dependency-based build remain open. See `docs/PHASE8_PROVIDER_REFERENCE_HARDENING_v0.7.12.md` and `docs/PHASE_STATUS_v0.7.12.md`.

### Historical checkpoint — v0.7.1 (Phase 7)

Phase 7 adds a dedicated cashier POS route, IndexedDB offline draft-intent queue with server validation, barcode keyboard-wedge input and paid-only receipt preview/browser print. A full offline PWA, hardware integrations, reprint audit, PostgreSQL/RLS and device QA remain open. See `docs/PHASE7_POS_v0.7.1.md` and `docs/PHASE_STATUS_v0.7.1.md`. Runtime Supabase/RLS and full frontend build remain unverified; this is not a production acceptance.

### Staging acceptance runner (v0.7.6)

Run `npm test` and `npm run verify:migrations` for source checks. For a disposable PostgreSQL staging database only, follow `docs/PHASE7_STAGING_ACCEPTANCE_RUNBOOK_v0.7.6.md` and explicitly set `BCM_STAGING_CONFIRM=YES` before `npm run test:staging`. This verifies the 001–024 Supabase migration ledger and executes read-only structural SQL smoke scripts; it does not replace JWT/RLS, concurrency, provider, restore, browser or device acceptance.

### v0.7.7 QA hardening

Backup/restore tooling rejects source and target URLs that resolve to the same PostgreSQL database even if their URL strings differ, and checks that an isolated restore target has no non-system base tables in any schema. See `docs/PHASE_STATUS_v0.7.9.md`.

### v0.7.8 offline cashier-session safety guard

The cashier UI now re-reads the browser's IndexedDB offline queue immediately before session close and blocks closure while any local intent remains tied to that session. This prevents uncommitted offline sales from being stranded behind a closed session. Drafts must first be synchronized or explicitly resolved/discarded. This is a client-side safeguard; server-side session ownership and transaction validation remain authoritative. See `docs/PHASE7_OFFLINE_SESSION_GUARD_v0.7.8.md`.

### v0.7.9 Phase 8 — Offline POS cross-tab concurrency hardening

The IndexedDB queue now uses a session guard store and shared read/write transaction scope for both queue writes and close-session reservations. This closes the race where a second tab could enqueue a draft after the first tab checked the queue but before the server closed the session. The local close reservation is released after a failed RPC only when a follow-up database read confirms the session remains open; ambiguous state remains fail-closed. See `docs/PHASE8_CONCURRENCY_HARDENING_v0.7.9.md` and `docs/PHASE_STATUS_v0.7.9.md`. Real multi-tab browser, PostgreSQL staging and device acceptance remain mandatory and have not been completed.

### Latest checkpoint — v0.7.16 (backend health diagnostics and Free recovery)
The authenticated workspace now performs a bounded, read-only Supabase reachability check, shows distinct offline/backend/access states, and rechecks after network recovery, tab visibility return, or explicit user action. It recognizes common paused-project (HTTP 540) and usage/billing (HTTP 402) signals when those fields are exposed by the response. It does not run periodic keep-alive requests and does not bypass authentication or RLS. See `docs/SUPABASE_FREE_RECOVERY_RUNBOOK.md`. Automated recovery of a paused Supabase project is not possible from the browser; an authorized operator must resume it in the Supabase Dashboard.

## [0.7.19] — Shared report consistency
- Standardized management dashboard daily and trend periods to Asia/Jakarta calendar boundaries, matching the standalone POS daily report.
- Management dashboard sales metrics now include only finalized `paid` sales with `payment_state='paid'`, matching the POS operational summary's paid-sale definition.
- Replaced fixed 1,000/5,000-row dashboard limits with paginated reads for sales and settlement totals so dashboard figures are not silently truncated by those client-side limits.
- Removed the duplicate embedded POS cashier route from Management navigation. Management Penjualan no longer renders cashier shift, offline queue, checkout, or payment-entry controls for management roles; owner-controlled payment reconciliation remains.
- Added a documented dual-application consistency contract. POS and Management continue reading the same canonical BCM Core data; no duplicate sales or inventory store was introduced.
- Added automated tests for Jakarta date boundaries and dashboard pagination/report filters.
- Staging/runtime RLS, live synchronization, and full production build still require environment-backed acceptance.
- Management dashboard now scopes daily sales, trend sales, and stock KPI to the single active outlet; it fails closed unless exactly one active outlet is visible, matching the POS outlet scope.


## [0.7.20] — Brand, SKU, and consignment visibility

- Added dashboard Brand performance ranked by paid units, with item sales value.
- Added best-selling SKU/product ranking using immutable sale-line snapshots.
- Added near-expiry consignment lots with Brand, SKU, remaining quantity, expiry date, and alert level.
- Kept all metrics read-only and sourced from BCM Core/Supabase; no new write path or duplicate database.
- Brand/SKU dashboard figures are gross paid-sale line metrics; customer returns/refunds are not netted in this dashboard summary and remain separately traceable in the returns workflow.
- Verification: 137 Core source tests passed; offline proxy typecheck passed; 26-migration inventory passed; static SQL audit reported 0 errors and 0 warnings.
- Real dependency-backed build and PostgreSQL/Supabase staging acceptance remain unverified.


## [0.7.21] — Net Brand/SKU and sales trend after completed returns

- Dashboard Brand and SKU units/value now deduct customer return lines only after the return reaches `refunded` or `exchanged`; requested, pending-payout, and rejected returns do not reduce realized sales.
- Sales trend buckets now subtract completed refunds per originating sale and correctly aggregate multiple sales within the same Jakarta calendar bucket.
- SKU aggregation key now includes Brand identity to prevent same-SKU labels from different Brands being merged.
- Updated dashboard labels to distinguish net-of-completed-return metrics from gross paid sales.
- Added regression assertions for completed-return status filtering and return-line reversal.
- Verification: 137 Core source tests passed; offline proxy typecheck passed; static SQL audit 0 errors/0 warnings; 26 migrations and 24 SQL smoke tests verified. Real dependency-backed build and PostgreSQL/Supabase staging acceptance remain unverified.
