# BCM — Phase Status v0.4.1

Date: 14 December 2026. Development status only; not a production release certificate.

| Phase | Status | Evidence / remaining gate |
|---|---|---|
| 0 — Requirements, audit & architecture | **Drafted; not accepted** | Reference source conflicts and boundaries documented. Legal/tax/accounting review, rounding policy, full master-prompt tail and final acceptance remain open. |
| 1 — Core Management System | **In progress** | Auth shell, owner gate, organization/outlet/profile/settings/audit base and role/settings hardening exist. First-owner bootstrap, RLS runtime, backup/restore and full build remain unverified. |
| 2 — Brand, product & inventory | **In progress** | Catalog/SKU, receiving/inspection, stock ledger, stocktake and exception migrations/UI exist. Runtime RLS, scheduled alerts, evidence storage and complete PostgreSQL tests remain open. |
| 3 — Sales engine & POS readiness | **In progress (v0.4.0)** | Server-side 85/15 allocation, brand-funded discount approvals, payment lifecycle, idempotency, stock posting and sale UI exist. Return/refund/reversal workflows, private approval evidence upload, unknown-payment UI and database integration remain open. |
| 4 — Finance, accounting & settlement | **In progress (v0.4.1)** | Starter chart of accounts, balanced sale/provider-fee/expense/settlement journals, expense approval, provider-fee capture, closed-month full settlement and finance UI added. Accountant validation, SQL runtime, private evidence upload, bank-holiday calendar, period locks/reversal journals and financial statements remain open. |
| 5 — Promotional services | **Not started** | Service catalog, orders, talent, scheduling, evidence and invoices not implemented. |
| 6 — Dashboard, reports & documents | **Not started** | No ledger-derived P&L, balance sheet, cash flow, reconciled operational reports or official document exports. |
| 7 — Separate POS application | **Not started** | No separate cashier app, PIN/session, thermal/PDF receipts or offline sync queue. |
| 8 — End-to-end hardening | **Not started** | Requires integrated phases 1–7 and disposable test environment. |

## Verification record v0.4.1

- `npm test`: 19/19 source-contract tests passed. These tests inspect source contracts and are not database integration tests.
- TypeScript/TSX syntax transpilation: 7 source files, 0 syntax diagnostics. This is not a full typecheck.
- `npm run typecheck`: blocked because React, Supabase JS, lucide-react and related type packages are not installed. No successful typecheck/build is claimed.
- PostgreSQL/Supabase CLI, Docker and `psql` are unavailable. Migrations 001–009 have not been applied; SQL smoke tests have not been executed.
- No browser/device QA, provider API, production database, payment or deployment was used.

## Finance controls and limitations

- Sale journal: debit cash/tender clearing, credit brand payable 85% entitlement after brand-funded discount, credit store share revenue 15% of original price. Consignment goods are not store-owned assets.
- Internal store allocation remains exactly 8% combined operations pool, 3.5% social campaign, 2.5% zakat, 1% Bank Collective; it is a management allocation only and never creates automatic cash expenses.
- Provider fees must be verified from official merchant/bank records, match a paid tender and be recorded against a sale/brand before settlement preparation. The implemented fee journal reduces brand payable and related tender clearing, not store share. It assumes the fee was withheld from transaction clearing.
- Settlement can only be prepared for closed calendar months, requires all paid sales to have sale journals, and requires owner approval plus payment reference/evidence before paid status. Payment is full, not partial. Weekend due dates shift to the next weekday; official bank holidays are not automatically integrated.
- Expense requests use idempotency, approval/rejection reasons and journal posting after payment reference.
- Evidence inputs currently store private-storage paths; actual private bucket policies and upload workflows remain open. Provider integrations, accountant-approved chart/tax treatment, settlement adjustments, returns/refunds, period close, journal reversals and statements remain open.

## Safety gate

Do not use this development package for live inventory, finance or payments. Apply migrations only to a disposable Supabase project after independent SQL review. Do not run unverified migrations against production.

## v0.4.2 corrective audit addendum

See `PHASE0_4_CORRECTIVE_HARDENING_v0.4.2.md`. This is a targeted hardening update, not phase acceptance. Non-cash payment verification and settlement due-date arithmetic were corrected at source level. The remaining acceptance gates listed above are still open.
