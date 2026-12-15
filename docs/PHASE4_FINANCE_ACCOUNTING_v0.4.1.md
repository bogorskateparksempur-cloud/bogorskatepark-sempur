# Phase 4 — Finance, accounting and brand settlement (development increment v0.4.1)

## Implemented in source
- Additive migration `202612140009_finance_accounting_settlement.sql` adds a starter chart of accounts for cash/tender clearing, brand payable, equity, store-share revenue and expense accounts, plus journal headers/lines, controlled expense requests, monthly settlements, settlement detail lines and verified provider-fee records.
- Paid sale posting is server-side and idempotent. It debits the tender clearing/cash account(s), credits brand consignment payable (85% entitlement less approved brand-funded discount) and credits store share revenue (15% of original agreed price). Consignment goods are not recognized as store-owned inventory assets; gross customer sales are not recognized as store revenue.
- The 15% store share's management allocation snapshot is retained as 8% combined operations pool, 3.5% social campaign, 2.5% zakat and 1% Bank Collective. These are not automatic cash expenses or journal expense postings.
- Verified provider fees can be recorded against a paid sale, brand and tender that actually appears in that sale. A fee reduces brand payable, not store share, and produces a balanced journal entry against the related tender-clearing account. Evidence path, provider reference and idempotency key are required. Fee cannot be added after a settlement for that brand/month has been created; a future approved adjustment workflow is required instead.
- Settlement generation only accepts closed calendar months, requires every paid sale in that period to have a sales journal, and snapshots gross sales, brand entitlement, discount and verified provider fees. Full settlement amount is payable; partial installments are not supported.
- Settlement requires a recorded owner approval reason before it can be marked paid. Payment reference and evidence path are required; the resulting journal debits brand payable and credits bank.
- Expense requests have a payload-bound idempotency key and requested/approved/rejected/paid states. An approved expense can be marked paid with a payment reference and creates a balanced expense/payment journal. Retry after paid returns the existing journal.
- Journal headers/lines, settlement detail lines and provider-fee records are immutable; journal corrections must be new compensating entries. Tables use owner-only read RLS and direct authenticated writes are revoked; changes use security-definer RPCs.
- Finance workspace is connected to the existing Pembayaran, Settlement Brand and Pengeluaran navigation entries. It includes settlement preparation/approval/payment, provider fee recording, expense approval/payment, general journal and recovery for paid sales missing journals.

## Accounting example
For a transaction with original price Rp1,000,000 and approved brand-funded discount Rp100,000:
- Verified customer funds: Rp900,000.
- Brand payable: Rp750,000 (85% of original price less discount).
- Store share revenue: Rp150,000 (15% of original price).
- If verified provider fee is Rp10,000 and was withheld from the transaction clearing, debit brand payable Rp10,000 and credit the relevant clearing account Rp10,000; brand settlement due becomes Rp740,000. Store share remains Rp150,000.

## Explicit limitations / acceptance blockers
- No database migration has been applied or SQL smoke test executed in this environment. SQL syntax, grants, RLS, constraints, locking, concurrent idempotency and accounting balances require replay and tests in a disposable Supabase/PostgreSQL project.
- TypeScript syntax transpilation is not a full typecheck or build. Dependencies are missing; `npm run typecheck` remains blocked.
- Provider fees are manually entered from official merchant/bank statements. No EDC/QRIS/bank/e-wallet provider integration exists. The fee model assumes the recorded fee was withheld from the corresponding clearing balance; separate billed fees require another payment workflow.
- Evidence fields currently store private-storage paths only. Actual private Storage bucket policies, upload UI and file access verification remain unimplemented.
- Due date weekend adjustment is implemented. Official bank holiday calendar integration is not; owner must verify bank closure dates before settlement scheduling.
- Settlement adjustments after preparation, returns/refunds/reversals, period locks, reversal journals, trial balance, P&L, balance sheet, cash flow and accountant-approved tax treatment remain open.
- The account mapping and recognition treatment are a technical baseline, not a final audited chart of accounts. Accountant validation is required before production.
- No production database, payment provider, deployment or real funds were touched.

## Acceptance status
- Source-contract tests: see package verification output; these do not replace PostgreSQL integration/security tests.
- Production readiness: NOT READY.
