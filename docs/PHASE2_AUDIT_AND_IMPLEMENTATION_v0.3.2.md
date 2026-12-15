# BCM Phase 2 — Audit and implementation v0.3.2

Date: 14 December 2026

## Scope

This increment continues from v0.3.1. It focuses on completing the Product & SKU management workflow without replacing the React/Vite/Supabase foundation. Business rules in the supplied Phase 2 brief remain unchanged.

## Changes in this increment

### Frontend
- Product master data can be edited through an owner-validated RPC.
- Product can be activated/deactivated without deleting historical SKU records.
- Additional variants can be appended to an existing article; the browser never calculates article or variant numbers.
- Variants can be activated/deactivated while retaining their SKU identity.
- Catalogue filters now include brand, category, and product status.
- Future-dated price changes remain visible in history but do not appear as the active selling price before their effective timestamp.

### Database migration 004

File: `supabase/migrations/202612140004_catalog_hardening.sql`.
- Global case-insensitive unique index for trimmed non-empty barcode values.
- Global unique index for current brand SKU prefixes and a permanent prefix registry. Previously issued prefixes remain reserved even after a brand changes its current prefix. If existing brands have duplicate prefixes, the migration intentionally fails rather than silently changing an identifier; resolve duplicates through an explicit business decision before applying.
- Security-invoker view `variant_active_prices`, restricted to active variants, products, brands, active contract periods, and prices effective at query time.
- `update_product_master` updates descriptive product fields and status only.
- `update_product_variant_details` updates descriptive variant fields and status only; SKU, article number, variant number, brand, product, and organization are immutable.
- `append_product_variants` locks the product row, continues variant numbering from the highest issued number, preserves the prefix embedded in the existing SKU, and creates variant plus initial price rows in one transaction.
- SECURITY DEFINER user-context helpers have explicit authenticated-only execute grants.

## Source-level verification performed

- `node --test tests/*.test.mjs`: PASS, 5/5 source-contract checks using Node built-ins only.
- TypeScript/TSX syntax transpilation: PASS, all 4 non-declaration source files checked with 0 syntax diagnostics using the globally installed TypeScript compiler API.
- ZIP integrity: PASS, final candidate archive passed `unzip -t`; 42 entries.

## Verification not performed / release blockers

- `npm install` timed out; `node_modules` and a reproducible lockfile are unavailable.
- Full `npm run typecheck` cannot complete: frontend packages/types (`react`, `react-dom`, `@supabase/supabase-js`, `lucide-react`) are unresolved.
- Vite production build not verified.
- Migrations 001-004 have not been executed against PostgreSQL/Supabase.
- `supabase/tests/catalog_security_smoke.sql` has not been executed.
- RLS isolation using separate owner/staff/anonymous identities not verified.
- Concurrent article allocation and concurrent append-variant behavior not runtime-tested.
- Forced transaction rollback and sequence rollback not runtime-tested.
- Responsive visual QA on real Android browser not performed.

## Acceptance boundary

v0.3.2 is a development increment, not an accepted release and not production-ready. Do not connect it to store operations or POS until dependency-based checks and disposable Supabase integration tests pass. No production database or payment service was accessed.

## Remaining work before Phase 3

1. Resolve any existing duplicate global brand prefixes/barcodes in a reviewed development dataset, if present.
2. Install dependencies in a registry-enabled environment, generate and commit `package-lock.json`, run typecheck/build, and fix all issues.
3. Execute migrations 001-004 in a disposable Supabase project and run the SQL smoke test.
4. Add authenticated integration tests for owner/staff/anonymous access, cross-organization isolation, global SKU/barcode uniqueness, immutable SKU, concurrent create/append, and rollback.
5. Verify the price view around scheduled effective timestamps and contract start/end boundaries.
6. Run Android and desktop browser QA.
7. Implement and test the inventory intake/inspection and inventory movement ledger before claiming inventory readiness. This is outside the completed scope of the current product-catalogue increment.

## Follow-on v0.3.3 development
See `PHASE2_CHANGELOG_v0.3.3.md` for the first inventory receiving/inspection/ledger and monthly stocktake database increment. This does not mean the inventory UI or PostgreSQL runtime acceptance has passed.
