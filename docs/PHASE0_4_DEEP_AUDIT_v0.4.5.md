# BCM Phase 0–4 Deep Audit — v0.4.5

Date: 14 December 2026. This is an engineering audit checkpoint, not a release certificate.

## Authoritative commercial rules

The current owner decisions in `PHASE0_DECISIONS_LOCKED.md` remain authoritative: brand 85%, store 15% calculated from original price; discount reduces only brand entitlement; the store's 15% internal allocation is 8% operations pool, 3.5% social campaign, 2.5% zakat, 1% Bank Collective. These allocations are accounting/reporting designations, not automatic cash expenses. Older workbook formulas are reference-only and must not override these rules.

## Confirmed source-level findings

1. **Customer returns/refunds/reversals are not implemented end-to-end.** The schema has placeholder sale states and RBAC permission names, but no complete customer-return case, owner decision, stock quarantine/inspection, refund evidence, journal reversal, or exchange workflow. Do not treat the existing brand-return workflow as a customer return workflow.
2. **Late provider fees after a settlement draft are blocked, without a complete adjustment path.** `record_brand_transaction_fee` rejects fees when a settlement for that brand/month already exists. The existing settlement refresh RPC only synchronizes compensation liabilities. A late fee therefore needs a separate owner-approved settlement adjustment workflow; do not bypass the guard or silently edit a prepared/approved settlement.
3. **Cashier/session controls are not implemented in the management sales UI.** `cashier_session_id` is nullable and there is no accepted cashier session lifecycle, opening cash, cash movement authorization, closing count, or variance approval. This is intentionally a later POS integration dependency, but Phase 3 cannot be accepted as end-to-end cashier-ready.
4. **Phase 0 remains partially blocked by explicit owner/accountant decisions.** The end of the master prompt was truncated in the conversation. Legal/tax fields, rounding policy, return/refund decision matrix, opening balances/cutover, and final receipt requirements remain open. They must not be guessed.
5. **Runtime verification remains unavailable in this environment.** PostgreSQL/Supabase CLI and a disposable Supabase database are absent. Dependency installation timed out; therefore full TypeScript typecheck and production build are not verified. SQL smoke files are source assertions, not executed database tests.

## Safety boundaries retained

- Do not activate production finance/tax workflows while relevant Phase 0 decisions remain open.
- Do not import sample spreadsheet rows as historical transactions without a verified cutover and reconciliation.
- Do not change historical posted journals or transactions in place. Corrections must be separately approved, linked, and auditable.
- Do not automatically refund, exchange, or restock a returned customer item before owner decision, payment verification, and item inspection.
- Do not bypass the provider-fee guard for a settlement that already exists.
- No Phase 5 work until Phase 0–4 acceptance is evidenced.

## Next implementation order

1. Define and implement customer return case lifecycle as a controlled request/decision workflow, with no automatic cash or inventory mutation until all required evidence and owner decision exist.
2. Implement settlement adjustment snapshots for late provider fees, with approval invalidation, idempotency, journal consistency, and paid-settlement immutability.
3. Complete sale correction/reversal/refund posting, linked to original sale and payment references; preserve immutable original records.
4. Add end-to-end tests for all 12 migrations on a disposable Supabase/PostgreSQL environment, including RLS cross-organization denial, rollback, concurrent idempotency, and journal balance.
5. Resolve remaining Phase 0 owner/accountant inputs and supply the missing final master-prompt tail before acceptance.

## Acceptance status

Phase 0–4 remain **IN PROGRESS / NOT ACCEPTED**. This checkpoint records verified gaps and prevents them from being misrepresented as completed functionality.
