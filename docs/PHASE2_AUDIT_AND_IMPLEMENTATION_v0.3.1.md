# BCM Phase 2 — Audit, Implementation & Verification v0.3.1

Date: 14 December 2026

## Scope and baseline

The v0.3 input ZIP was inspected before editing. It contained 32 ZIP entries and passed the ZIP CRC test. The package is a React 19 + TypeScript + Vite frontend with Supabase JS, two SQL migrations, and Phase 0/1/2 decision and audit documents.

The original README explicitly stated that product/variant creation and atomic SKU generation were not implemented, database migrations and RLS had not been executed, and the application was not production-ready.

## Findings from source inspection

### Critical / release blockers

1. No product catalogue screen or product creation flow existed; `src/App.tsx` routed `Produk & SKU` to `ModulePlaceholder`.
2. No database RPC created a product, its complete variant set, SKU values, and initial prices in one transaction.
3. SKU was unique only on `(organization_id, sku)` in migration `202612140002_brand_product.sql`; the locked requirement calls for global SKU uniqueness.
4. The existing article allocator was a separate callable function, not an atomic product-creation transaction. It did not itself create variants or price records.
5. Direct authenticated table write grants in migration 002 could bypass the intended single trusted SKU-generation path.

### High

1. `product_variants.sku`, `article_number`, and `variant_number` had no immutable-identity trigger.
2. Composite organization-scoped foreign keys were incomplete; some relationships were checked by triggers only.
3. No database-backed price-change operation was exposed to the UI, despite append-only price history existing in the schema.
4. No product detail view exposed variant and price history.
5. No inventory movement/ledger tables or intake/inspection workflow were present. Inventory modules remained placeholders.

### Medium

1. No package lockfile was included.
2. There was no test script or automated project test suite in the input package.
3. No browser/mobile QA evidence or disposable Supabase migration/RLS test evidence was included.

## Implemented in v0.3.1

### Frontend

- Added a connected `Produk & SKU` catalogue route in `src/App.tsx`.
- Added catalogue search across product name, brand, category, variant, SKU, and barcode.
- Added brand filter and active product/variant/brand counts.
- Added multi-variant product form with optional manual barcode and initial selling price.
- Product + variant creation calls `create_product_with_variants` RPC; the browser no longer computes or submits SKU/article/variant numbers.
- Added product detail view with variant identities, SKU, barcode, size/color, historical prices, and available audit events.
- Added effective-dated price change form calling `add_variant_price` RPC.
- Added responsive catalogue, variant form, and detail styles while retaining the existing visual system.

### Database migration 003

File: `supabase/migrations/202612140003_product_sku_atomic.sql`

- Adds a global unique index on `product_variants.sku`.
- Adds composite organization-scoped foreign keys for product→brand, variant→product, variant→brand, and price→variant.
- Makes published SKU identity fields immutable on variant updates.
- Adds `create_product_with_variants(jsonb)` as a SECURITY DEFINER transaction. It verifies authenticated owner and organization scope, locks the brand row, allocates the next per-brand article number, inserts the product, every variant, and each initial numeric price. Any exception rolls back the entire RPC transaction.
- Uses the current brand prefix for new SKUs; previously issued SKU strings are not rewritten when a brand prefix changes.
- Removes browser insert/update/delete privileges on product, variant, price, and sequence tables; browser reads remain subject to owner-only RLS. Product creation and price changes use narrowly scoped RPCs.
- Adds `add_variant_price(...)`; new prices are append-only, effective-dated records. Previous price rows are never updated or deleted.
- Keeps the SKU sequence inaccessible to authenticated browser clients.

## Business rules preserved

- The existing 85% brand / 15% store contract values were not changed.
- No sales, settlement, tax, or payment workflow was activated.
- No inventory was treated as store-owned stock.
- No production deployment, production database mutation, or real payment was performed.

## Verification actually performed

| Check | Result | Evidence / limitation |
|---|---|---|
| Input ZIP integrity | PASS | `ZipFile.testzip()` returned no corrupt entry; 32 entries |
| TypeScript/TSX syntax transpilation | PASS | TypeScript compiler API transpiled all four TS/TSX source files without syntax diagnostics |
| Full TypeScript typecheck | BLOCKED | `tsc -p tsconfig.app.json` could not resolve `react`, `@supabase/supabase-js`, and `lucide-react` because dependencies were not installed |
| Dependency installation | BLOCKED | `npm install --ignore-scripts --no-audit --no-fund` exceeded the execution timeout; no lockfile was generated |
| Production build | NOT RUN | Dependencies unavailable |
| SQL migration execution | NOT RUN | No PostgreSQL/Supabase instance or credentials provided |
| RLS/security integration tests | NOT RUN | Requires disposable Supabase project and test identities |
| Concurrent SKU test | NOT RUN | Requires PostgreSQL concurrency harness |
| Transaction rollback test | NOT RUN | Requires database execution |
| Browser/Android responsive QA | NOT RUN | No browser/device test environment available |

A successful syntax transpilation is not a substitute for a full typecheck or production build. No database behavior is claimed as runtime-verified.

## Required release gate before using the module

1. Install dependencies in a registry-enabled environment and commit the generated lockfile.
2. Run `npm run typecheck` and `npm run build`; fix all errors before acceptance.
3. Apply migrations 001, 002, and 003 in order to a disposable Supabase project.
4. Test RPC execution as owner, staff, and anonymous user. Confirm only an active owner can create products or change prices.
5. Test concurrent creation for the same brand; article numbers and SKU must remain unique.
6. Force a failure on a later variant (e.g. duplicate barcode) and verify product, all variants, prices, and sequence advancement roll back together.
7. Test global SKU uniqueness, SKU identity immutability, cross-organization foreign keys, and append-only price history.
8. Verify scheduled price activation and the exact business timezone behavior.
9. Run desktop and Android viewport QA.

## Remaining Phase 2 / broader system work

- Brand edit/deactivation workflow and safe SKU-prefix edit workflow.
- Product edit/deactivation workflow and explicit product status management.
- Dedicated price history presentation and POS-ready effective-price read service.
- Barcode generator (manual barcode entry is supported; generator not implemented).
- Intake, inspection/rejection, consignment aging reminders, stock movement ledger, returns, damage/loss, and monthly stock opname.
- POS API, idempotent transaction ingestion, offline queue, and reconciliation.
- Accounting ledger, settlement, discount approval, provider-fee and tax handling.

This package is a Phase 2 development increment, not a completed or production-ready retail ERP.
