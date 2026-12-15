# Phase 2 — Brand, Product & SKU foundation (v0.3 draft)

## Scope
This package prepares the database model for:
- Brand owner records and distinct brand records.
- One primary consignment agreement per brand (the schema permits contract history).
- Brand settlement bank account metadata.
- Product master and variant-level SKU.
- Immutable SKU uniqueness and atomic per-brand article number allocation.
- Effective-dated selling price history.
- Owner-only RLS and audit triggers.

## Locked business rules represented
- Consignment split: brand 85%, store 15%.
- Consignment period: 30 days from accepted inventory intake (intake module will enforce start date).
- Settlement: monthly.
- Brand prefix is set at brand creation.
- SKU belongs to each variant, globally unique within the organization, never reused.
- SKU article counter is allocated atomically by database function.
- Price changes create new rows; historical prices are retained.

## Important implementation notes
- `account_number_encrypted` is intentionally not populated by browser code. Before storing full bank account numbers, choose an approved encryption/key-management approach. Until then store only masked account numbers and perform payment using a verified external process.
- The SQL function allocates an article number, but SKU string formatting and variant suffix generation must be implemented in a trusted server-side transaction/RPC. Never trust a number generated only in the browser.
- The migration depends on Phase 1 tables/functions (`organizations`, `current_user_org_id`, `is_owner`, `audit_row_change`).
- RLS and grants are intentionally owner-only for this first management release. POS read policies are a separate reviewed phase.
- Contract history is supported. A brand must have no more than one active contract at a time; this invariant needs a dedicated database exclusion/trigger check before activation.
- This is a schema draft. It has not been applied to PostgreSQL/Supabase and is not production-ready.

## Acceptance checklist
1. Owner can create/edit/deactivate owner, brand, product and variant records.
2. Non-owner and anonymous users cannot read or mutate master data.
3. Cross-organization foreign-key mismatches are rejected.
4. Concurrent article number allocation never returns duplicates.
5. SKU uniqueness is enforced at database level.
6. Deactivated or retired SKU is never reused.
7. Price history remains immutable and historical transactions can reference the correct price snapshot.
8. Contract activation validates date overlap and signed-document evidence.
9. Settlement account number is masked in UI and not exposed to logs.
10. Every master-data mutation creates an audit record.

## Known gaps before implementation
- No UI or server action is included yet.
- Need contract activation overlap guard and document validation.
- Need enforce immutability of old price rows through DB trigger/permissions.
- Need complete organization-scoped composite foreign keys for every relationship.
- Need test suite against disposable PostgreSQL/Supabase.


## Audit corrections in v0.3.1
- Explicitly revoke client writes to `sku_sequences`; only the SECURITY DEFINER allocator can advance counters.
- Validate organization consistency for brand-owner and contract-brand references.
- Prevent overlapping active contract periods for the same brand.
- Make product price history append-only at database level.
