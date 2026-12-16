# BCM Management System v0.7.20 — Development Release Report

## Scope
- Add Brand sales performance ranked by paid units for the selected Jakarta calendar period.
- Add best-selling product/SKU ranking from immutable `sale_lines` snapshots for finalized paid sales.
- Add actionable consignment expiry visibility by Brand/SKU, remaining quantity, expiry date, and alert level using the existing ledger-derived `consignment_expiry_alerts` view.
- Preserve the single BCM Core/Supabase authority, one-active-outlet guard, RLS, existing payment and stock RPCs, and locked 85:15 allocation.
- No new financial or inventory write path was added.

## Reporting definitions
- Brand/SKU figures include only parent sales with `status='paid'` and `payment_state='paid'` in the selected Asia/Jakarta period.
- Brand/SKU amounts and units are gross paid-sale line values. Customer returns/refunds are not netted into this dashboard increment; they remain separately handled by the return/refund workflow.
- Expiry panel covers positive-remaining-stock lots due within seven days or already overdue, not every lot in the 30-day consignment window.

## Verification
- Core automated tests: 137 passed, 0 failed.
- POS automated tests: 54 passed, 0 failed.
- Offline proxy typecheck: 0 diagnostics with stubbed external declarations; not a substitute for dependency-backed TypeScript compilation.
- Migration inventory: 26 ordered migrations and 24 SQL smoke tests.
- Static SQL audit: 0 errors and 0 warnings; source-level analysis only.
- Real dependency-backed build (attempted; blocked because React, Supabase, Vite and type packages are absent), PostgreSQL/Supabase migration replay, RLS runtime matrix, concurrency, financial reconciliation, browser/device, live Realtime, and printer acceptance remain unverified.

## Release status
Development/source-audit candidate only. No production database, live Supabase project, GitHub repository, Netlify deployment, or historical financial record was changed.
