# Phase 2 — Audit and implementation v0.3.3

## Source scope
Continues from the BCM v0.3.2 candidate. Existing React/Vite/Supabase structure retained. No production database, live payments, or production deployment touched.

## Added implementation
- Phase 0 architecture blueprint, data dictionary, logical ERD, accounting/inventory flows, trust boundaries, POS API principles, security baseline, test strategy, risk register and phase roadmap.
- Phase 1 permission catalog, role mapping, `has_permission` server helper, immutable versioned settings RPC and direct client-write revocation.
- Phase 2 goods receiving and inspection RPCs; accepted quantity only posts to a lot and stock ledger. Rejected-at-receipt quantity never becomes sellable stock.
- Private evidence bucket with organization-prefixed image storage and RLS upload/read policies. Browser cannot update/delete evidence.
- Ledger-derived inventory balance and 30-day consignment expiry projection with H-7/H-3/expired labels.
- Monthly stocktake with unique outlet/month key, physical count capture, evidence-backed investigation, owner approval and append-only negative lot adjustments. Positive variances must be reconciled through verified receiving/inspection before baseline refresh.
- Damage/loss cases quarantine stock immediately. Owner resolution can release stock if no issue, record external/brand responsibility, or create a separate 85%-of-agreed-price compensation liability for store negligence.
- Brand return records cover unsold accepted goods, rejected-at-receipt goods, and resolved physical damage cases; handover confirmation requires evidence. No storage-fee logic is created.
- Management UI connected to receiving, inventory balance/expiry, and monthly stocktake RPCs.

## Known omissions inside Phase 2
- No UI yet for damage/loss case resolution, compensation liability review, brand return issuance, or handover confirmation.
- Expiry alert view exists, but scheduled notification delivery/reminder deduplication is not implemented.
- Return of damaged goods and compensation settlement requires database runtime validation and Phase 4 integration.
- Stocktake and receiving have no runtime test evidence; positive discrepancies intentionally cannot be forced into sellable stock without verified receiving.
- Inventory movement locking/reconciliation during a future live POS stocktake must be enforced by Phase 3 sales services.

## Verification
- `npm test`: 13/13 source-contract tests passed.
- TS/TSX syntax transpilation: 5 source files, 0 syntax diagnostics.
- Dependency installation timed out; no `node_modules` or lockfile. Full TypeScript project typecheck and production build are not verified.
- PostgreSQL/Supabase CLI, Docker and `psql` are unavailable. Migrations 001–007 and SQL smoke tests have not been executed.
- No browser/Android UI QA, storage policy runtime test, concurrent transaction test, or backup/restore drill was performed.

## Release status
Development increment only. Do not apply migrations 005–007 to production. Phase 0–2 remain in progress until source references are audited, database runtime tests pass, missing UI workflows are completed, and full build/device acceptance passes.
