# BCM v0.7.21 Forensic Change Audit

## Verified source changes
- `src/App.tsx` reads completed `customer_returns` and `customer_return_lines` associated with the paid sales in the selected reporting period.
- Only `refunded` and `exchanged` return statuses are deducted. Pending and rejected returns are excluded.
- Return quantities and refund amounts are attributed to the original immutable `sale_lines.id`; Brand/SKU totals are netted at line level.
- Trend buckets subtract completed refund amounts per source sale and sum all sales within the same Asia/Jakarta bucket.
- SKU grouping includes Brand ID to avoid merging identical SKU labels across Brands.

## Boundaries and residual risks
This is source-level verification. Runtime RLS visibility and database query behavior must be tested in staging for each role. Dashboard queries fail through the existing error path if an authorized read returns an error; no fabricated fallback totals are added. Real dependency-backed typecheck/build and all production acceptance gates remain open. No migration or production database change was required for this read-only dashboard increment.
