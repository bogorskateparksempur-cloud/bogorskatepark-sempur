# Phase 3 — Sales and payment engine (v0.4.0)

## Scope implemented in source
- Additive migration `202612140008_sales_payment_engine.sql` adds brand discount approvals, sale headers/lines, payment attempts and append-only sale events.
- `create_sale_draft` validates active outlet/SKU, effective price, available stock, quantity, idempotency, and approved brand discount on the database server.
- Allocation is derived from the original agreed price: brand 85%, store 15%; discount reduces brand entitlement only. Store allocation is never reduced by discount.
- The 15% store share is separately snapshotted into 8% operations pool, 3.5% social campaign, 2.5% zakat, and 1% Bank Collective. These are management allocations, not automatic cash expenses. Brand/store and internal allocation shares retain decimal precision; no final rupiah rounding rule is imposed because the owner has not approved one yet.
- Discount approval requires a brand approver name, reference, evidence path, exact variant, per-sale-line discount cap and validity window. One sale line per SKU prevents stacking or splitting a SKU across multiple approvals. Approval can be revoked by owner with reason.
- `record_sale_payment` supports multiple tenders and explicit pending/authorized/paid/failed/expired/unknown states. Non-cash payment requires trusted verification reference/source; customer screenshot alone is not sufficient evidence. `reconcile_unknown_sale_payment` resolves an unknown attempt through a separate append-only record with source, evidence and reason; the original attempt is never rewritten. Failed/expired reconciliations allow a new tender or cancellation; a paid reconciliation counts toward the exact verified total.
- `finalize_paid_sale` requires exact verified tender total, no unresolved payment attempts, rechecks stock under transaction lock, and writes immutable stock-ledger sale movements once. Consumption is lot-aware and expiry-first (FEFO) for operational stock rotation only; it is not inventory asset costing or FIFO valuation.
- `cancel_unpaid_sale` is only for a sale with no paid, unresolved-unknown or authorized attempt; an unknown attempt first needs a failed/expired reconciliation. Completed transactions are never deleted.
- Sale lines, payment attempts, payment reconciliations and events are append-only; direct table writes are revoked and owner RPCs are granted.

## Important boundaries
- This is a backend contract/migration, not a claim that POS UI, provider integrations, refunds, return/exchange workflow, accounting journals or settlement have been completed.
- No payment provider API is connected. Verification source/reference must come from a trusted merchant/bank/terminal process.
- No database migration has been applied in this environment. RLS, grants, SQL syntax, locking and concurrent behavior still require execution against a disposable PostgreSQL/Supabase project.
- Draft sales do not reserve stock. Only inspected, unexpired lot quantities are sellable; stock is authoritatively rechecked at paid finalization. Conflicting drafts can therefore fail at finalization rather than silently oversell.
- Accounting recognition and journal posting remain Phase 4 and require accountant approval.

## Acceptance status
- Source-contract tests: 17/17 passed in the current workspace. These do not replace database integration tests.
- Disposable database migration replay/security/concurrency tests: blocked (no PostgreSQL/Supabase runtime configured).
- TypeScript production build: blocked by missing installed dependencies in current workspace.
- Production readiness: NOT READY; LIVE payments/deployment untouched.
