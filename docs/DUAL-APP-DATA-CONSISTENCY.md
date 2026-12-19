# BCM Dual-Application Data Consistency Contract

BCM Management System and BCM POS are separately deployed user experiences over one BCM Core/Supabase data authority. They are not separate databases or competing accounting systems.

- Management owns business administration, inventory control, accounting, profit/loss, margin, Brand payable/settlement, reconciliation, audit, and management reporting.
- POS owns cashier workflow: barcode/product lookup, cart, checkout request, cashier shifts, payment input, receipt, stock visibility, and a cashier-friendly operational sales summary.
- Core/database owns canonical products, prices, stock ledger, sales, sale lines, payments, 85:15 allocation, journals, and settlements.

The embedded legacy cashier route has been removed from the Management navigation. Management Penjualan is limited to transaction monitoring and owner-controlled payment reconciliation; cashier shift, offline queue, checkout, and payment-entry controls are not rendered for management roles. The old component is retained temporarily as unrouted legacy source for audit/transition only.

## Authority per domain (who may write, who only reads)

| Domain | Single source of truth | The other application |
| --- | --- | --- |
| Master product, variant, brand, brand contract | BCM Core (Management) | POS reads `brands`, `brand_contracts`, `products`, `product_variants`; never writes |
| Selling price | BCM Core: `add_variant_price` (owner only, effective-dated, append-only) | POS reads `variant_active_prices`; Core re-prices every sale on the server |
| Inventory | BCM Core stock ledger (goods receipt inspection, sale finalization, returns) | POS reads `sellable_inventory_balances`; never writes |
| Sales transaction | BCM Core `sales`, `sale_lines`, `sale_events`, created by POS through `create_sale_draft_pos` | POS reads back its own sales; the owner sees all |
| Payment | BCM Core: `record_sale_payment`; non-cash verified only by the owner through `reconcile_unknown_sale_payment` | POS records the attempt, never marks non-cash as paid |
| Accounting, profit/loss, Brand settlement | BCM Core journals, shown in Management only | POS shows none of it; its day summary is computed by Core |
| Returns, cancellations | BCM Core (`request_customer_return`, `approve_customer_return`, `record_customer_refund_payout`, `cancel_unpaid_sale`) | POS has no screen for them yet |

"Cloning" the cashier application never copies data or authority: two code bases (separate repositories, builds,
deployments, configuration, release versions and tests) over one database whose rules (RLS, RPCs, triggers) live in Core.

## How the two applications stay synchronized

There is no replication, queue or sync daemon, so there is nothing that can loop or diverge:

- **Core → POS**: the POS polls Core read models (stock and sales every 10 s, catalogue and prices every 60 s; Realtime only
  if Core publishes the tables, which it does not yet). A Management change is visible on the next poll. A sale is always
  priced by the server, so a stale screen can delay what the cashier *sees* but cannot change what the customer is *charged*.
- **POS → Core**: the POS writes only through idempotent RPCs; direct writes to `sales`, `sale_lines`, `sale_payments`,
  `sale_events`, `stock_ledger` and `journal_entries` are refused. Every transaction carries a traceable identity:
  `client_transaction_id` and a payload-bound idempotency key for the draft, an idempotency key per payment, the
  server-assigned `transaction_number`, and the append-only `sale_events` trail.
- **Version tracking**: `get_pos_integration_contract()` publishes the contract id/version, `schema_revision`,
  `minimum_schema_revision`, capabilities, required RPCs and read-model columns; the POS verifies them at start-up and stops on
  any mismatch (the 85:15 rule and the no-offline flags included).
- **Retry and recovery**: the POS saves its idempotency identities before a request leaves the terminal. After a crash or a lost
  response the same request is replayed; Core returns the original record (`replayed: true`) and never repeats the payment,
  the stock deduction or the journal.
- **Reconciliation**: `get_pos_operational_sales_summary` (gross, verified tender, `payment_totals_reconciled`) is computed by
  Core; `supabase/tests/financial_reconciliation_readonly.sql` and the integration suite's books checker compare payments,
  journals, the 85:15 allocation and stock after every scenario.

## Consistency rule

One checkout request is validated and finalized once by Core. Both applications read the resulting canonical records. POS never calculates authoritative financial allocation, posts journals, or independently mutates stock. Local offline state is an uncommitted draft only.

POS operational sales figures are computed by Core (`get_pos_operational_sales_summary`) from `sales`, `sale_payments`, the owner's payment reconciliations and `sale_lines`; stock derives from `sellable_inventory_balances`. Management financial reports remain ledger/journal-derived. For the same date range, outlet, transaction status, and authorization scope, both applications must reconcile to the same underlying sales facts. Profit, margin, journal, and settlement remain Management-only.

RLS must not be weakened to make screens appear identical. A cashier sees only permitted rows; an owner/authorized manager sees the permitted organization-wide scope. Report comparisons must use equivalent scopes.

POS refreshes sales/stock from Core by 10-second polling (Realtime only if the tables are published to `supabase_realtime`, which they are not today); catalog/prices refresh every 60 seconds. The POS shows last successful synchronization and treats offline data as stale. No separate POS database or authoritative browser cache is permitted.

This contract is documentation of the intended architecture and current POS read-model implementation, not evidence of staging or production acceptance. See the POS package's `docs/DUAL-APP-DATA-CONSISTENCY.md` for implementation details.

Management dashboard sales/trend and stock KPIs are explicitly scoped to the one active outlet and fail closed if the active outlet count is not exactly one.
