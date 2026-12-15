# BCM — Phase Status v0.4.4

Date: 14 December 2026. Development checkpoint only; not a production release certificate.

## Latest changes in v0.4.4

- Added a private-object guard for all financial evidence references (brand discount approval, payment reconciliation, provider fee, settlement payment and expense request). Evidence paths must resolve to an existing object in the private `financial-evidence` bucket and the same organization folder.
- Fixed the provider-fee form: it now accepts an actual evidence file and uploads it through the existing private evidence uploader; the old manual path field could not populate the required `File` state and made the form unusable.
- Added `unresolved_sale_payment_attempts`, a security-invoker view that excludes immutable `UNKNOWN` payment rows which already have a reconciliation record. The Sales workspace now queries this action queue rather than showing reconciled attempts again.
- Added separate chart-of-account codes for store-negligence compensation expense (5030) and compensation payable (2020). A newly recognized compensation liability creates its own balanced journal, distinct from sales revenue and brand consignment payable.
- Monthly brand settlement now includes all pending, not-yet-settled compensation liabilities exactly once, including carried-forward liabilities. Settlement snapshots the compensation rows and displays the compensation component.
- Settlement payment clears the sales-derived brand payable and the separate compensation payable in distinct journal lines, then marks only the linked compensation liabilities settled. It remains a single full payment; no installments are introduced.
- Added a guarded liability status transition and SQL smoke checks for the compensation and unresolved-payment queue changes.

## Phase status

| Phase | Status | Remaining acceptance blockers |
|---|---|---|
| 0 — Requirements & architecture | Not accepted | The final tail of the master prompt remains truncated in the conversation; owner must provide it. Legal/tax/accountant review, monetary rounding, customer return/refund allocation, cutover/opening balances and final contract/receipt fields remain open. |
| 1 — Core system | In progress | First-owner bootstrap must be run by project administrator; RLS integration, user/role workflows, backup/restore and full runtime recovery tests are not verified. |
| 2 — Catalog & inventory | In progress | Scheduled/push expiry notifications, stocktake concurrency, RLS and evidence lifecycle need runtime acceptance. |
| 3 — Sales | In progress | Customer return/exchange/refund/reversal and post-sale chargeback workflow remain open; cashier session integration is not accepted. |
| 4 — Finance & accounting | In progress | Compensation liability is now journaled and included in monthly settlement. Reversal workflow, settlement adjustments for previously prepared statements, detailed reconciliation, tax/accountant approval and runtime acceptance remain open. |
| 5–8 | Not started | Blocked until Phase 0–4 acceptance. |

## Verification performed in this checkpoint

- `node --test tests/*.test.mjs`: 23/23 source-contract tests passed. These are static source-contract checks, not live database integration tests.
- TypeScript project build attempted with global TypeScript 5.8.3; it fails because React, React DOM, Supabase JS and Lucide modules/types are unavailable. `npm install --ignore-scripts --no-audit --no-fund --prefer-offline` timed out.
- SQL migration syntax and SQL smoke tests were reviewed as source only. PostgreSQL/Supabase CLI and a disposable database are unavailable, so migration execution, RLS behavior, deferred constraints, trigger execution, locking and transaction rollback remain unverified.
- ZIP integrity and exact contents are to be verified after packaging.
- No production database, live payments, or deployment touched.

## Release gate

Do not use this package for live operations. Phase 0–4 remain in progress and are not accepted. No Phase 5 work is authorized until all blockers are closed and acceptance evidence exists.
