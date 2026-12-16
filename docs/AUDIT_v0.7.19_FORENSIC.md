# BCM v0.7.19 Forensic Change Audit

- The Management dashboard previously used browser-local date boundaries and fixed 1,000/5,000 row limits for headline sales/settlement/trend queries.
- Dashboard reporting now uses Asia/Jakarta calendar boundaries and paginated reads.
- POS and Management daily paid sales now share the same status/payment-state filter and timezone boundary.
- The POS operational summary is built from canonical Core `sales`, `sale_payments`, and `sale_lines`; stock remains read from `sellable_inventory_balances`.
- No new business tables, duplicate databases, accounting engine, financial RPC, or migration were introduced by this change.
- Runtime RLS behavior and Realtime publication availability still require staging verification.

- Removed the embedded `POS Kasir` route from the Management navigation. Cashier role is restricted to its returns workflow in Management; checkout/shift/offline/payment-entry UI in the legacy SalesWorkspace is rendered only for the cashier component and is not exposed by the Management app. The legacy component file remains unrouted for transition/audit and should be removed after the separate POS acceptance milestone.

- Management dashboard now filters sales, trend, and stock metrics to the single active outlet and refuses to render figures if zero/multiple active outlets are visible, matching the POS outlet scope.
