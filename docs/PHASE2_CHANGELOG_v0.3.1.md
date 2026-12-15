# Phase 2 changelog — v0.3.1

Date: 14 December 2026

## Added
- Connected Product & SKU catalogue and multi-variant product form.
- Server-side atomic product/variant/SKU/initial-price creation RPC.
- Global SKU uniqueness and immutable SKU identity.
- Composite organization-scoped foreign keys.
- Server-side append-only effective-dated price change RPC.
- Product detail view, price history display, and audit-event display.
- Responsive styles for catalogue, variant editor, and detail views.

## Security hardening
- Revoked browser write access to product, variant, price, and SKU sequence tables.
- Restricted product creation and price changes to owner-validated SECURITY DEFINER RPCs.
- RPCs use a fixed `search_path`, validate the active organization and owner role, and use row locks for per-brand article allocation and per-variant price sequencing.

## Not claimed
- No full TypeScript typecheck, Vite build, database migration execution, RLS test, concurrent request test, rollback test, or browser/Android QA is claimed.
- No production deployment or production database changes occurred.
