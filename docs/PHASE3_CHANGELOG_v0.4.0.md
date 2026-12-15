# Changelog — v0.4.0 (Phase 3 sales engine)

## Added
- Additive migration 008: brand discount approvals, sale headers/lines, payment attempts and append-only sale events.
- Owner RPCs for approval creation/revocation, sale draft creation, payment recording, append-only unknown-payment reconciliation, paid finalization and unpaid cancellation.
- Server-derived 85% brand / 15% store allocation based on original price; brand bears approved discount. Fractional allocations retain four decimal places pending an owner-approved rounding policy.
- Store-share management allocation snapshot: 8% operations pool, 3.5% social campaign, 2.5% zakat, 1% Bank Collective. No automatic cash expense is created.
- Expiry-aware sellable inventory view and lot-level expiry-first stock consumption at finalization (operational rotation only, not asset valuation).
- Penjualan workspace connected to draft, payment and finalization RPCs, with stable client idempotency keys for retries; includes brand discount approval recording (revocation and private evidence upload UI remain open).
- Sales security smoke SQL and source-contract tests.

## Safety and verification
- No workbook legacy formula or allocation was imported.
- No database migration, live payment, production deployment, or provider integration was executed.
- Draft sale does not reserve stock; stock is revalidated and consumed only after exact verified payment.
- Unknown/authorized/pending payment attempts block finalization; unknown blocks further tender until reconciliation.
- Automated source-contract tests: see terminal verification record. SQL smoke tests are authored but not executed without disposable PostgreSQL/Supabase.
- Full TypeScript typecheck and Vite build remain blocked by missing dependency installation in this workspace.

## Still open
- UI to revoke brand discount approvals and upload evidence to private storage.
- UI and controlled workflow to reconcile unknown provider payments.
- Returns/exchanges, paid-sale reversal/refund, accounting journals and settlement.
- SQL migration replay, RLS, concurrent stock/payment tests and complete device/browser QA.
