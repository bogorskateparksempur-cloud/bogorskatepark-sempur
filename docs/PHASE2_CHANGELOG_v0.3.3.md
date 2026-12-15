# Phase 2 — v0.3.3 development increment

Date: 14 December 2026

## Phase 0 artifacts added
- Architecture blueprint with current-source audit, domain data dictionary, logical ERD, trust boundaries, accounting/inventory flows, POS API principles, security baseline, test strategy and Phase 0–8 exit gates.
- Risk register and execution roadmap.
- Explicitly recorded that the Excel workbook, Trace Consultants ZIP and BudskyBot reference ZIP were not available in the accessible file set; no audit claims are made for them.

## Phase 1.2 foundation hardening
- Added a permission catalog and role-to-permission map for owner/admin/supervisor/cashier/staff.
- Added server-side `has_permission` helper.
- Added immutable, append-only system settings versions through a serialized RPC; direct client writes are revoked.

## Phase 2.2 inventory backend increment
- Added goods receipt headers and lines with organization/outlet/brand/variant references.
- Added inspection workflow requiring accepted + rejected quantities to equal received quantity.
- Only accepted quantity creates a stock lot and positive stock-ledger movement. Rejected-at-receipt quantity never becomes sellable stock.
- Added a private `inventory-evidence` Supabase Storage bucket with organization-prefixed paths, bounded image types/size, upload/read policies, and no browser update/delete policy. Receiving and stocktake screens upload JPG/PNG/WebP evidence directly.
- Added 30-day lot expiry and H-7/H-3/expired alert projection.
- Added ledger-derived inventory balance view; direct browser stock mutations are revoked.
- Added one-per-outlet-per-calendar-month stocktake uniqueness, physical count capture, discrepancy investigation evidence, owner approval and append-only adjustment movements. Added Management UI for receiving, stock ledger balances/expiry alerts, and stocktake counts/investigations/approval.
- Negative stocktake variance is removed against traceable lots in earliest-expiry order. Positive variance is deliberately blocked from direct stock adjustment: it must first be reconciled through a verified goods receipt/inspection, then the owner may refresh the stocktake baseline with reason and evidence. This avoids creating untraceable consignment stock or silently resetting its 30-day age.

## Verification boundary
- Node source-contract suite: 13/13 passing in this workspace.
- TypeScript/TSX syntax transpilation: 5 source files, 0 syntax diagnostics.
- Added `docs/PHASE_STATUS_v0.3.3.md` so no incomplete phase is represented as complete.
- PostgreSQL migrations 005–007 have not been executed; SQL syntax/runtime, RLS, Storage policies, trigger behavior, row locking, concurrency and end-to-end receiving/stocktake remain unverified.
- Full TypeScript project typecheck and production build are blocked because npm dependency installation timed out and `node_modules` is absent; do not interpret syntax transpilation as typecheck/build success.
- Frontend receiving/stocktake screens are not yet connected to these RPCs. Phase 2 is therefore still in progress.

## Phase 2.3 inventory exception and return increment
- Added damage/loss case reporting with mandatory photo evidence, a stock hold that immediately removes affected units from sellable balance, and owner-controlled resolution.
- Captured the agreed active selling-price snapshot at the time the exception is reported. If store negligence is approved, the system records a separate brand liability at 85% × agreed unit price × affected quantity; it is not mixed with sales or stock revenue.
- External damage and brand responsibility require evidence/agreement; a no-issue outcome releases the held stock through a compensating ledger movement.
- Added brand return documents for unsold accepted lots, rejected-at-receipt goods (which never entered stock), and resolved physical damage cases. Unsold returns post negative lot-ledger movements; rejected goods and already-held damaged goods do not get deducted twice.
- Added owner/audit-protected handover confirmation with private evidence. No storage fee is created for delayed brand pickup.
- These workflows are database/RPC increments; corresponding Management UI and PostgreSQL runtime acceptance are still outstanding.
