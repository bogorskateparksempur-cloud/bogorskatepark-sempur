# BCM — Phase Status v0.4.0

Date: 14 December 2026. This is a development status record for package v0.4.0, not a production release certificate.

| Phase | Status | Evidence / remaining gate |
|---|---|---|
| 0 — Requirements, audit & architecture | **Drafted; not accepted** | BCM source, migrations, locked business decisions, workbook, TRACE and BudskyBot references reviewed statically. Reference boundaries/conflicts are recorded. Legal/tax/accounting, rounding, and truncated master-prompt tail remain open. |
| 1 — Core Management System | **In progress** | Auth shell, owner gate, org/outlet/profile/settings/audit base and role-permission/settings hardening migration exist. First-owner bootstrap, RLS runtime, backup/restore, notifications and full typecheck/build remain unverified. |
| 2 — Brand, product & inventory | **In progress** | Brand/product/SKU/price workflows and first receiving/inspection/ledger/expiry/stocktake backend + UI increment exist. Brand return/damage-loss database workflows are drafted in migration 007, but their UI, scheduled reminder delivery, monthly stocktake runtime and full PostgreSQL tests remain open. |
| 3 — Sales engine & POS readiness | **In progress (v0.4.0)** | Additive sale/payment migration and Penjualan workspace added: server-side 85/15 allocation, brand discount approvals, idempotency, tender states, expiry-aware stock posting and unpaid cancellation. SQL runtime/security/concurrency and full TypeScript build remain open. The UI records discount approvals but does not yet upload private evidence or revoke approvals; unknown-payment reconciliation exists as a backend RPC but has no UI yet. |
| 4 — Finance, accounting & settlement | **Not started** | No journal/ledger, expenses, settlement calculation or provider reconciliation yet. |
| 5 — Promotional services | **Not started** | No service catalog/order/invoice workflow yet. |
| 6 — Dashboard, reports & documents | **Not started** | Dashboard remains deliberately non-fabricated; no reconciled operational reports yet. |
| 7 — Separate POS application | **Not started** | No separate cashier application, PIN/session or offline queue yet. |
| 8 — End-to-end hardening | **Not started** | Depends on integrated phases 1–7 and realistic test environment. |

## Verification record

- `npm test`: 17/17 source-contract tests passed for v0.4.0. These are source-contract tests, not database integration tests.
- TypeScript/TSX syntax transpilation: 7 TS/TSX source files, 0 syntax diagnostics.
- `npm install --ignore-scripts --no-audit --no-fund --fetch-retries=1 --fetch-timeout=20000`: timed out; dependencies and lockfile are absent.
- `npm run typecheck`: blocked by missing `react`, `@supabase/supabase-js`, `lucide-react` and related type packages. The reported diagnostics are dependency-resolution fallout; no successful project typecheck is claimed.
- PostgreSQL/Supabase CLI, Docker and `psql` are unavailable in the current execution environment. Migrations 001–008 have not been applied. SQL smoke files are prepared but not executed.
- No browser, Android device, provider, production database, real payment, or production deployment was used.

## Current safety gate

Do not use this development increment for live inventory operations until migrations 001–006 are reviewed and applied to a disposable Supabase project, RLS/Storage behavior is tested, and full dependency-based typecheck/build passes. Never run these unverified migrations directly against production.

## Addendum — 14 Desember 2026: referensi eksternal diterima

- `Sistem_Konsinyasi_FO.xlsx`, `traceconsultant1-main.zip`, dan `BudskyBot-v21_1_26-R6-OPERATOR-HARDENING.zip` berhasil dibuka dan diperiksa secara statis.
- Hasil dan konflik formula workbook dicatat di `PHASE0_REFERENCE_SOURCE_AUDIT_2026-12-14.md`.
- Workbook tidak diimpor; contoh data dan formula lama tidak menjadi sumber perhitungan baru.
- Pola TRACE/Budsky hanya diadaptasi setelah penyesuaian domain dan audit keamanan; tidak ada business logic crypto atau FIFO asset costing yang disalin ke konsinyasi BCM.
- Phase 0 masih berjalan sampai audit source BCM lengkap, data dictionary/ERD/API/security acceptance final, dan bagian master prompt yang terpotong dilengkapi.


## Addendum — Phase 3 development increment v0.4.0

- Added `202612140008_sales_payment_engine.sql` and `supabase/tests/sales_security_smoke.sql`.
- Added `src/features/sales/SalesWorkspace.tsx` and routed the Penjualan navigation item to it.
- Server allocation follows the latest locked 85% brand / 15% store model, with internal 15% management allocation of 8% operations pool, 3.5% social campaign, 2.5% zakat and 1% Bank Collective. These allocations are not auto-expenses.
- Workbook formula/policy is not imported.
- Typecheck/build and SQL runtime remain blocked/unverified; no production services were changed.
