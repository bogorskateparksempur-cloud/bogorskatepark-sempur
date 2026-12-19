# BCM — Internal Operating Model & Automation Contract

## 1. Purpose and users

Bogor Collective Market (BCM) is an internal retail operations and finance management system. It is intended to help the BCM team see transactions more quickly, maintain accurate stock, and produce sales and financial reports without rewriting or re-totaling transactions daily, weekly or monthly.

Authorized users are internal BCM staff, assigned to roles such as owner, admin, supervisor, cashier and staff according to their actual responsibilities and permissions.

**Individual Brand owners have no system access.** They are not login users, do not receive accounts, and cannot view internal BCM sales, stock, omzet, profit, reports, accounting, settlements or operational data. The `brand_owners` records are internal master/contact data only. The database role `owner` means the authorized internal BCM organization user, not an individual Brand owner.

## 2. Applications and source of truth

- **BCM POS:** cashier workflow for product lookup, cart, checkout, payment input, cashier sessions and receipts.
- **BCM Management:** internal management workflow for catalog, receiving, stocktake, inventory, transaction monitoring, accounting/finance, settlements, reports and administration.
- **BCM Core/Supabase:** one canonical source of truth for catalog, prices, stock ledger, sales, payments, allocations, journals and settlements.

POS and Management must not keep separate authoritative stock or sales totals. POS submits operations to Core; Core validates and commits them. Both apps read the same canonical facts under each user's permissions.

## 3. Manual event capture

A human must enter or confirm facts that cannot be inferred safely by the system:

| Event | Required human input |
|---|---|
| Goods purchase/receipt | Supplier/brand reference, received items, quantities, condition and supporting document where applicable |
| Opening stock | Initial physical quantity and supporting reference |
| Stock opname | Counted physical quantity, count date and responsible staff |
| Operating expense | Amount, category, date, purpose and evidence |
| Correction/adjustment | Proposed difference, reason, evidence and required approval |
| Settlement approval/payment | Approval reason, payment reference and required evidence |

Manual input is not a defect; it is the source event. It should be entered once, validated, and then drive downstream records automatically.

## 4. Automatic downstream processing

After an event is accepted and committed:

1. Goods receipt updates the canonical stock ledger and available balance.
2. A paid/finalized POS sale records the sale/payment once and consumes stock once through Core.
3. Sale lines drive Brand-level sales reporting and the agreed 85% Brand / 15% BCM allocation.
4. Supported finance workflows create balanced journals and update payable/settlement views.
5. Returns/refunds and approved corrections create auditable compensating records; historical financial facts are not silently overwritten.
6. Daily, weekly and monthly summaries are derived from the underlying records without manual re-entry.
7. POS and Management refresh from the same Core facts using Realtime where configured and polling fallback where needed.

## 5. Correctness and safety invariants

- Input once; idempotent processing on retry.
- No duplicate sales, payments, stock movements or journal postings.
- Stock changes only through authorized Core workflows.
- A payment marked `unknown` is not reported as verified paid.
- Offline drafts/intents are not committed transactions and cannot consume stock or post journals.
- Stale/disconnected views show last successful sync and do not claim current data.
- Corrections require reason, authorization and audit history.
- Missing data is not silently converted to zero or success.
- 85:15 allocation and 30-day consignment rule remain unchanged unless formally approved otherwise.
- Brand owners do not receive application access.

## 6. Reporting contract

Daily/weekly/monthly reports should derive from canonical committed events and reconcile to the same source records. Each metric must define its date boundary (Asia/Jakarta), status filter, return/refund treatment, authorization scope and source table/view. A dashboard is not a separate accounting ledger.

## 7. Acceptance scenarios

- Receive 20 units: after valid receipt, Core stock increases by 20.
- Sell 3 units: after paid/finalized sale, stock decreases by 3, sales facts update, and Brand/BCM allocation is computed once.
- Retry the same request after a timeout: Core returns the original result without duplicating stock or journals.
- Record a physical count that differs from system stock: variance is visible and follows authorized adjustment workflow; it is not silently overwritten.
- Lose network connectivity: UI shows stale/pending state; no false committed sale or stock mutation is reported.
- Generate a monthly report: it is derived from all eligible committed transactions and approved adjustments for that period, not manually keyed totals.
- Attempt external Brand-owner login: no account or route exists; access is denied by design.

## 8. Current implementation status

This document states the product contract confirmed by the product owner. The supplied source includes much of the underlying Core/POS workflow, but full production acceptance remains blocked by dependency-backed builds, PostgreSQL/Supabase staging replay, live RLS/concurrency/reconciliation, browser/device and printer verification.
