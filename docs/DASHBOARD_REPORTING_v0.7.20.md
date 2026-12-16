# Dashboard Reporting v0.7.20

## Added in this increment

- Brand performance for the selected Jakarta calendar period, ranked by units sold and showing item sales value.
- Best-selling product/SKU for the selected period, using `sale_lines` transaction snapshots (`sku_snapshot`, `product_snapshot`) and paid parent sales only.
- Consignment expiry visibility sourced from `consignment_expiry_alerts`, which is derived from remaining lot quantities in the stock ledger. The view covers actionable lots due within seven days or overdue.
- Brand and SKU labels are resolved from organization-scoped master data; transaction product/SKU identity remains the immutable sale-line snapshot.

## Definitions and limitations

- Sales are included only when parent sale has `status='paid'` and `payment_state='paid'`, within the selected date range using Asia/Jakarta boundaries.
- Brand/SKU quantities and line amounts are gross paid-sale figures. Customer returns/refunds are not netted in this dashboard increment; use the dedicated return/refund workflow for those events. Do not treat this as net sales or final settlement.
- Expiry panel shows lots with positive remaining stock and expiry within seven days or already overdue. It does not include every active lot in the 30-day consignment term.
- Data is read-only. No accounting, payment, stock, settlement, or allocation mutation is introduced.

## Verification

- Core tests: 137 passed, 0 failed.
- Offline proxy typecheck: 0 diagnostics with stubbed external declarations; not a substitute for dependency-backed TypeScript compilation.
- Migration inventory: 26 ordered migrations and 24 SQL smoke tests.
- Static SQL audit: 0 errors, 0 warnings; this is source-level analysis, not SQL execution.
- PostgreSQL/Supabase staging, RLS, browser, and live synchronization checks were not run.
