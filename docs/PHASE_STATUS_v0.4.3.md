# BCM — Phase Status v0.4.3

Date: 14 December 2026. Development checkpoint only; not a production release certificate.

## Latest changes in v0.4.3

- Corrected an integration defect: electronic payments reconciled as paid remain immutable with payment status `unknown`; the prior sales journal and provider-fee routines only counted rows whose raw payment status was `paid`. New canonical `sale_verified_tender_totals()` counts direct verified cash and immutable owner-reconciled non-cash payments. Sales journal posting and provider-fee recording now use that helper.
- Tightened the consignment aging view so the in-app alert queue only shows remaining lots due within seven days or overdue, with H-7/H-3/expired severity. This is an in-app alert on workspace load, not a push-notification scheduler.
- Added private `financial-evidence` storage bucket for brand discount approvals, payment reconciliation, settlement proof, provider fees, and expense evidence. UI uploads evidence directly and stores the resulting organization-scoped object path.
- Added owner-maintained official bank-holiday calendar. Settlement due date anchors on day 5 of the next month and rolls forward over weekends and dates explicitly recorded by the owner; the application does not guess public holidays.
- Added immutable accounting-period close records and a journal insert guard that rejects backdated postings into a closed month. Journal posting and period close serialize on the same organization/month lock to avoid concurrent close/post races.
- Added a deferred database constraint that prevents a journal header from committing without at least two balanced journal lines; existing journal history is checked before this guard is installed.
- Business-date checks for contracts, receipt dates and settlement periods now use Asia/Jakarta local date rather than database-session `current_date`.
- Added ledger-derived trial balance, profit-and-loss, cumulative balance-sheet and cash/bank movement views, surfaced in the finance workspace.
- Added a one-time owner bootstrap SQL script intended for the trusted Supabase SQL Editor only. Public signup continues to provision `staff`, never `owner`.

## Phase status

| Phase | Status | Remaining acceptance blockers |
|---|---|---|
| 0 — Requirements & architecture | Not accepted | The final tail of the master prompt remains truncated in the conversation; owner must provide it. Legal/tax/accountant review, monetary rounding, customer return/refund allocation, cutover/opening balances and final contract/receipt fields remain open. |
| 1 — Core system | In progress | First-owner bootstrap must be run by project administrator; RLS integration, user/role workflows, backup/restore and full runtime recovery tests are not verified. |
| 2 — Catalog & inventory | In progress | Storage upload exists for intake evidence, but scheduled/push expiry notifications, stocktake concurrency, RLS and evidence lifecycle need runtime acceptance. |
| 3 — Sales | In progress | Reconciled non-cash journal integration corrected. Customer return/exchange/refund/reversal and post-sale chargeback workflow remain open because financial responsibility/allocation rules are not fully specified. Cashier session integration is also not accepted. |
| 4 — Finance & accounting | In progress | Journal/report/period-lock foundation and private evidence upload added. Reversal workflow, detailed reconciliation, tax/accountant approval, settlement adjustments for negligence compensation, and runtime acceptance remain open. |
| 5–8 | Not started | Blocked until Phase 0–4 acceptance. |

## Verification performed in this checkpoint

- `node --test tests/*.test.mjs`: 21/21 source-contract tests passed.
- TypeScript `transpileModule` syntax checks: `SalesWorkspace.tsx`, `FinanceWorkspace.tsx`, `InventoryWorkspaces.tsx`, `evidence.ts`, and `App.tsx` parsed with zero syntax diagnostics.
- `unzip -t`: to be recorded after package creation.
- Full `tsc -b`: not verified; React, React DOM, Supabase and Lucide dependencies were unavailable. `npm install` timed out and there is no generated package lockfile, so `npm ci` is not yet reproducible; no successful build/typecheck claim.
- PostgreSQL/Supabase CLI and disposable project unavailable; migration 011 and SQL smoke checks have not been executed. SQL source review is not equivalent to runtime migration validation.
- No production database, live payments, or deployment touched.

## Release gate

Do not use this package for live operations. Phase 0–4 remain in progress and are not accepted. No Phase 5 work is authorized until all blockers are closed and acceptance evidence exists.


Superseded by `PHASE_STATUS_v0.4.4.md`. v0.4.4 additionally fixes provider-fee evidence upload, filters reconciled UNKNOWN payment attempts from the action queue, and integrates separate compensation liability accounting into monthly brand settlement.
