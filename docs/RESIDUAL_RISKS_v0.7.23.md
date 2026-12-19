# BCM v0.7.23 — Residual risks and open decisions

What is still **not** solved after the CORE ⇄ POS synchronization audit, how serious it is, and what decides it. Items marked
**owner** need a decision or an action on an account only the owner controls.

## R1 — Two terminals selling the last unit (not fixed; pinned by a test)

A sale draft does **not** reserve stock; stock is checked and deducted at finalization. If two terminals sell the last unit
of a SKU, the first finalization wins. The loser keeps a sale in `pending_payment` with its cash already recorded; the owner
cannot cancel it (a paid/unknown payment blocks `cancel_unpaid_sale`), the cashier cannot close the shift while a pending
sale exists, and there is no in-app "void a paid-but-unfinalized sale" path. Nothing is double-deducted and the books stay
consistent; the problem is an operational dead end. Workaround today: add stock (goods receipt or an approved correction) and
finalize, then reverse through a customer return if the customer is not served.

Test: `tests/integration/idempotency-concurrency.test.mjs` (last-unit race) documents the exact behaviour.

Options (**owner** decision): (A) soft reservation at draft time with an expiry, so the second terminal is refused before
taking money; (B) an owner-only "void paid-unfinalized sale" with a refund-evidence record; (C) both. A is the better
protection for customers, B is the better recovery path. Either is a new migration and needs its own staging test.

## R2 — Non-cash sales are final only after the owner reconciles them

QRIS, transfer, EDC, e-wallet and virtual-account payments are recorded as `unknown` by the cashier. The sale is counted,
its stock deducted and its journal posted only after the owner reconciles it in BCM Management with evidence and it is
finalized. Until then the terminal correctly shows it as unfinished and the shift cannot be closed. This is the intended
control (a customer screenshot or callback is not verification) but needs a procedure: who reconciles, how fast, and what
the cashier tells the customer.

## R3 — Management's "Penjualan" component still reads unpaginated `product_prices`

`src/features/sales/SalesWorkspace.tsx` (kept as legacy source; its cashier controls are not rendered for management roles)
still loads the whole append-only price history without pagination. Beyond roughly 1,000 price rows PostgREST truncates the
answer (newest first), so the *estimated* subtotal of a draft form could omit a rarely repriced variant. Cashiers cannot reach
this screen (their menu is "Retur & Refund" only) and the server prices every draft, so the worst effect is a wrong estimate,
never a wrong charge. Fix when the component is next touched: read `variant_active_prices`
with count-verified pagination as the POS does.

## R4 — Realtime is inert

No table is published to `supabase_realtime`, so the POS subscriptions never fire; freshness is polling (10 s stock/sales,
60 s catalogue/prices). That is sufficient for a single store. If push updates are wanted, publish the specific tables after a
staging test (row-level security applies to Realtime), for example `alter publication supabase_realtime add table
public.sales, public.sale_payments;` — a deliberate change, not included here.

## R5 — The POS has no returns or cancellation screen

Returns, refunds and cancellation of unpaid drafts are done in BCM Management (`request_customer_return`,
`approve_customer_return`, `record_customer_refund_payout`, `cancel_unpaid_sale`). The cashier cannot start a return at the
counter. Decide whether that is acceptable for opening day.

## R6 — Staging and production have not received migrations 026–028 (**owner**)

The read-only ledger check of the staging project showed 25 applied migrations, latest `20261215161930` (migration 025).
Migrations 026, 027 and 028 are not applied. POS 0.18.2 refuses to start against revision 25. Apply them in order to the
staging project first (SQL editor or MCP tool; the ledger there records timestamp versions, so `supabase db push` would
conflict unless the ledger is repaired — a write that needs approval), then run the acceptance runner
(`npm run test:staging`, which now matches the ledger by version or name) and the staging scripts (`test:rls:staging`,
`test:concurrency:staging`, `test:reconciliation:staging`, …) that wrap the three psql-only files in `supabase/tests/`. Nothing in this delivery was written to any Supabase project.

## R7 — Supabase project settings (**owner**)

- Auth "leaked password protection" is disabled (dashboard setting).
- 53 SECURITY DEFINER RPCs are executable by signed-in users by design; each re-checks permissions inside.
- `brand_sku_prefix_registry` has RLS enabled without a policy (INFO advisor; access is through RPCs).
- Confirm the project's PostgREST `max_rows` (default 1000). The POS reads are correct for any value from 1 up (tested with 1,
  2, 3 and 1000) but a lower value makes first load slower.

## R8 — PostgreSQL 17 locally, hosted behaviour, devices

The integration suites ran locally on PostgreSQL 16.15. PostgreSQL 17 (the hosted major version) is covered by the CI job
`integration`, which has to be seen green on GitHub. Auth, Storage and Realtime services, the browser, the receipt printer and
the cashier devices have not been exercised; none of this was verified against a hosted project.

## R9 — Repository hygiene (**owner**)

- The Core repository is public and carries the full schema, policies and internal documents; consider making it private.
- The POS has no GitHub repository yet; its CI job checks out Core, so set the repository variable `BCM_CORE_REF` until
  Core's pull request is merged.
- Two long-lived applications over one schema: change the contract (`get_pos_integration_contract`) only through a Core
  migration that raises `schema_revision`, and update the POS floor and its integration tests in the same release.

## R10 — Locked business rules are unchanged

The 85:15 Brand/BCM split, the 30-day consignment rule and the internal-only user boundary were not touched. The POS
handshake stops the terminal if a Core ever advertises a different split.
