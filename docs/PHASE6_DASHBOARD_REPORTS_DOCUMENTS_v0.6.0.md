# Phase 6 — Dashboard, Reports & Documents (v0.6.0)

## Implemented
- Dashboard sales trend is now queried from `sales` rows with `status = paid`; selectable ranges are 7 days, current month, and current year.
- Existing daily sales, store-share, outstanding settlement and positive-stock KPIs remain database-backed. Query errors are surfaced; no demo values are substituted.
- Trend query is bounded to 5,000 paid sales. The UI explicitly marks the chart as truncated when the cap is reached.
- Reports remain read-only and are sourced from paid sales, brand settlements and journal entries visible to the current database role/RLS.
- CSV exports are available separately for sales, settlement and journals. Exported values are quoted, formula-leading text is neutralized, and the UI discloses row caps (500 sales; 250 settlements and journals).
- Document Center can print a period operations summary and a selected brand settlement summary. Browser print can save either as PDF; the settlement document explicitly states that it is not bank-transfer evidence.
- Print layout hides application navigation and presents an A4-oriented document.

## Data integrity and limits
- No report endpoint bypasses RLS or uses service-role credentials.
- Dashboard trend uses paid sales only; pending/unknown/cancelled transactions are excluded.
- Report CSV and printable reports only contain the rows currently loaded by the UI. They are convenience outputs, not a complete audit export or statutory financial statement.
- Existing settlement/journal source data is not modified. No journal is created by reporting or printing.
- Payroll, tax/BPJS, cashflow statement, balance sheet, inventory valuation and statutory document signing are not represented as complete by this phase.

## Verification
- Automated Node test suite: see `docs/PHASE6_TEST_EXECUTION_v0.6.0.md`.
- TSX transpilation syntax check: passed for `src/App.tsx` and `src/features/admin/ReportsSettingsWorkspaces.tsx`.
- Full TypeScript project check/build: blocked because project dependencies are not installed in this environment (`react`, `@supabase/supabase-js`, `lucide-react` and type packages are absent).
- PostgreSQL/Supabase runtime, RLS role matrix, actual CSV downloads, print-to-PDF, and browser visual QA have not been run here.

## Acceptance
Phase 6 source implementation is delivered as a development checkpoint, not production-accepted. Phase 0–5 gates remain independent; Phase 0–4 still require real staging database/RLS and backup-restore validation. Phase 5 HR/payroll also requires database runtime/RLS verification.
