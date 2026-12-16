# BCM Dual-Application Data Consistency Contract

BCM Management System and BCM POS are separately deployed user experiences over one BCM Core/Supabase data authority. They are not separate databases or competing accounting systems.

- Management owns business administration, inventory control, accounting, profit/loss, margin, Brand payable/settlement, reconciliation, audit, and management reporting.
- POS owns cashier workflow: barcode/product lookup, cart, checkout request, cashier shifts, payment input, receipt, stock visibility, and a cashier-friendly operational sales summary.
- Core/database owns canonical products, prices, stock ledger, sales, sale lines, payments, 85:15 allocation, journals, and settlements.

The embedded legacy cashier route has been removed from the Management navigation. Management Penjualan is limited to transaction monitoring and owner-controlled payment reconciliation; cashier shift, offline queue, checkout, and payment-entry controls are not rendered for management roles. The old component is retained temporarily as unrouted legacy source for audit/transition only.

## Consistency rule

One checkout request is validated and finalized once by Core. Both applications read the resulting canonical records. POS never calculates authoritative financial allocation, posts journals, or independently mutates stock. Local offline state is an uncommitted draft only.

POS operational sales figures derive from `sales`, `sale_payments`, and `sale_lines`; stock derives from `sellable_inventory_balances`. Management financial reports remain ledger/journal-derived. For the same date range, outlet, transaction status, and authorization scope, both applications must reconcile to the same underlying sales facts. Profit, margin, journal, and settlement remain Management-only.

RLS must not be weakened to make screens appear identical. A cashier sees only permitted rows; an owner/authorized manager sees the permitted organization-wide scope. Report comparisons must use equivalent scopes.

POS refreshes sales/stock from Core through Realtime where configured and 10-second polling fallback; catalog/prices refresh every 60 seconds. The POS shows last successful synchronization and treats offline data as stale. No separate POS database or authoritative browser cache is permitted.

This contract is documentation of the intended architecture and current POS read-model implementation, not evidence of staging or production acceptance. See the POS package's `docs/DUAL-APP-DATA-CONSISTENCY.md` for implementation details.

Management dashboard sales/trend and stock KPIs are explicitly scoped to the one active outlet and fail closed if the active outlet count is not exactly one.
