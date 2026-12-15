# BCM — Phase Status v0.4.2

Date: 14 December 2026. Development status only; not a production release certificate.

| Phase | Status | Current evidence / blocking acceptance gates |
|---|---|---|
| 0 — Requirements, audit & architecture | Drafted; not accepted | Reference workbook conflicts are documented and latest 85/15 rules remain authoritative. The tail of the master prompt was truncated and must be supplied to close requirements. Legal/tax/accounting review, rounding, cutover, contract language and owner acceptance remain open. |
| 1 — Core Management System | In progress | Auth, organization/outlet, profile/settings, audit and RBAC base exist. First-owner bootstrap, permission matrix approval, full RLS runtime, backup/restore, build and operational recovery are not verified. |
| 2 — Brand, product & inventory | In progress | Catalog, immutable SKU, receiving/inspection, stock ledger, stocktake and exception flows exist. Runtime SQL/RLS, private evidence upload, scheduled aging alerts, complete concurrency and recovery tests remain open. |
| 3 — Sales engine & POS readiness | In progress | 85/15 calculation, discount approval, draft/payment lifecycle and stock posting exist. Non-cash tenders now remain UNKNOWN until owner reconciliation against allow-listed official sources. Return/exchange/refund/reversal, private evidence upload, cashier role/session integration and runtime tests remain open. |
| 4 — Finance, accounting & settlement | In progress | Starter COA, balanced sale/provider-fee/expense/settlement journals and full monthly settlement exist. Settlement due-date arithmetic corrected. Period locks, journal reversal, returns/adjustments, trial balance/P&L/balance sheet/cash-flow reports, bank-holiday calendar, private evidence storage and accountant validation remain open. |
| 5–8 | Not started | Explicitly blocked until Phase 0–4 acceptance. |

## v0.4.2 changes

- Added migration 010 to reject direct non-cash `paid` payment rows and restrict reconciliation source labels.
- Updated Sales UI so non-cash tenders enter UNKNOWN and are resolved in a separate owner-controlled reconciliation step.
- Fixed settlement due date to the fifth day of the following month, with weekend roll-forward.
- Added smoke SQL for the new guards and settlement function.

## Verification

- `node --test tests/*.test.mjs`: 20/20 source-contract tests passed.
- TypeScript/TSX syntax transpilation: 3 key files (SalesWorkspace, FinanceWorkspace, App) parsed with 0 syntax diagnostics.
- Full `tsc -b --pretty false`: blocked by unavailable dependencies (`react`, `react-dom`, `@supabase/supabase-js`, `lucide-react`); no successful typecheck/build claim.
- PostgreSQL/Supabase CLI and disposable database unavailable; migrations and SQL smoke tests have not been executed.
- No production DB, live payment, or deployment touched.

## Release gate

Do not use this package for production inventory, sales, finance or payments. Phase 0–4 remain in progress and are not accepted.


## Superseded by v0.4.3
See `PHASE_STATUS_v0.4.3.md` for the latest corrective completion work.
