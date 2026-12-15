# Phase 7 — Separate POS (v0.7.0)

## Implemented in this checkpoint
- Added a dedicated `POS Kasir` navigation entry and cashier landing route. Cashier sign-in opens POS directly; cashier navigation is restricted to POS and Returns/Refunds.
- Kept the management `Penjualan` workspace separate for owner/admin/supervisor workflows. Admin and owner can open POS when operationally needed; supervisor remains in management mode.
- Added a dedicated POS entry component and cashier-focused presentation. It delegates all transaction operations to the canonical server-backed sales engine; no second pricing, inventory, payment, allocation, or journal implementation was introduced.
- Existing cashier-session lifecycle remains mandatory. Drafts are tied to the authenticated user's open session. Server RPCs continue to validate current pricing, inventory, discount authorization, payment state, finalization, and journal posting.
- Existing 85% brand / 15% store allocation logic is preserved in the database. POS does not directly mutate stock or journal tables.

## Explicitly not implemented / acceptance blockers
- Offline transaction queue and deterministic reconnect conflict-resolution workflow are NOT implemented. The POS explicitly blocks the assumption that an offline cart is a committed sale; checkout requires a working connection and server validation.
- Barcode scanner integration, receipt/PDF template, browser print queue, and receipt reprint/audit workflow are NOT implemented in this checkpoint.
- No browser visual QA, device/printer testing, PostgreSQL/Supabase runtime, RLS role matrix, or concurrent multi-cashier integration test was executed here.
- No local sale is treated as paid, no inventory is decremented offline, and no local cache is promoted into authoritative financial evidence.

## Verification
- Automated Node tests include Phase 7 route separation and canonical-engine contract checks.
- TypeScript project build and runtime integration require dependencies and a disposable staging Supabase environment; these are not claimed as passed.

## Acceptance
Phase 7 is a source implementation checkpoint, NOT production accepted. Offline queue/sync, receipt/print, barcode, device QA, database/RLS and concurrent cashier testing remain required before acceptance. Phases 0–6 retain their independent acceptance gates.
