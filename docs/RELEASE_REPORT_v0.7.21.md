# BCM Management System v0.7.21 — Development Release Report

## Scope
Dashboard sales trend and Brand/SKU performance now deduct completed customer returns only. Return statuses `refunded` and `exchanged` reverse the original sale-line units and value; requested, approved-pending-payout, and rejected returns do not. Trend values are grouped by Asia/Jakarta business date and aggregate multiple sales in each bucket. SKU grouping includes Brand identity.

## Verification
- Core automated source tests: 137 passed, 0 failed.
- Offline proxy typecheck: 0 diagnostics with stubbed external declarations; not a real dependency-backed typecheck.
- Static SQL audit: 0 errors, 0 warnings (source-level parser only).
- Migration inventory: 26 ordered migrations, 24 SQL smoke tests.

## Not accepted for production
Real `npm run typecheck` and production build, PostgreSQL migration replay, live Supabase RLS role matrix, concurrency, runtime reconciliation, backup/restore, browser responsive checks, and physical printer acceptance remain unverified. No production database mutation or deployment occurred.
