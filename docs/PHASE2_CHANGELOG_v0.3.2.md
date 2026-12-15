# Phase 2 changelog — v0.3.2

Date: 14 December 2026

## Product catalogue improvements
- Added product master editing without changing issued SKU identity or price history.
- Added atomic append of variants to an existing product. Variant numbering is serialized by locking the product row and continues after the highest issued number.
- Added variant activation/deactivation without deleting issued SKU records.
- Added category and active/inactive catalogue filters.
- Loaded future-dated price records into the detail history while selecting only prices effective at the current instant for the catalogue display.

## Database hardening (migration 004)
- Added global uniqueness for non-empty barcodes and brand SKU prefixes.
- Added `variant_active_prices`, a read-only security-invoker view for the latest effective price of active variants/products/brands with an active contract.
- Added owner-scoped RPCs for product metadata/status changes, variant descriptive/status changes, and atomic additional-variant issuance.
- Restricted execute grants for user-context SECURITY DEFINER helper functions to authenticated sessions.

## Verification
- Node built-in source-contract tests are included and run without installing frontend dependencies.
- TypeScript/TSX syntax transpilation was checked using the globally available TypeScript compiler API.
- Full TypeScript typecheck and production build remain blocked because dependencies could not be installed in this environment.
- No PostgreSQL/Supabase migration, RLS, concurrency, rollback, or Android browser test is claimed.
