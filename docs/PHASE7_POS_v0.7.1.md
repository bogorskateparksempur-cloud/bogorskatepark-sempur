# Phase 7 — Separate POS (v0.7.1)

## Implemented in this checkpoint
- Dedicated `POS Kasir` route and cashier landing page; management sales remains separate.
- Canonical server-backed sales engine remains the only authority for pricing, discounts, inventory, payment state, 85% brand / 15% store allocation, finalization and journal posting.
- IndexedDB stores offline **draft intents only**. Each intent has a stable idempotency key and client transaction ID. The UI labels these as `BELUM TRANSAKSI`; they do not decrement stock, accept payment, create journal entries, or count as sales.
- Manual reconnect sync submits each intent to the existing `create_sale_draft` RPC. That RPC must revalidate the current user/session, outlet, SKU, current price, available stock, discount approval and all existing business rules. Successful responses remove the local intent; validation failures are retained as conflicts; transient network failures remain pending. Stable keys protect retries when a server commit succeeded but the response was lost.
- Barcode entry supports USB/Bluetooth keyboard-wedge scanners that type a barcode and send Enter. The code resolves against the active catalogue barcode and adds/increments a cart line; server validation remains authoritative at draft creation.
- Receipt preview and browser printing are available only when the sale row is `paid` and `payment_state` is `paid`, and when server-readable sale lines and paid payment evidence are both present. Each print is recorded by an append-only server audit RPC; reprints require a reason.
- Existing cashier session requirement and 85/15 database allocation are unchanged.

## Important limitations — not complete acceptance
- This is not a full offline PWA. Offline intent capture requires the POS page to have been loaded already, browser storage to remain available, and the tab to remain usable. No service-worker app-shell cache is included. Browser/site-data clearing can remove local intents.
- Local IndexedDB is not encrypted by this application. Use managed cashier devices, OS disk encryption, device access controls and browser profile isolation. Do not use shared/untrusted devices.
- Sync is manual, not background/automatic. A session closed or invalidated while offline will be rejected by the server and retained as a conflict. Staff must inspect and deliberately recreate/resolve it; the client never overrides a server conflict.
- Barcode support is keyboard-wedge input only. Native camera scanning, vendor SDKs, barcode label generation, scanner compatibility and device QA are not implemented/tested.
- Receipt printing uses the browser print dialog and an 80mm-oriented layout. Print/reprint actions are audited, but there is no direct printer driver, queued printer spooler, PDF archival, or receipt delivery.
- Browser print preview, thermal printer compatibility, real barcode devices, offline browser behavior and reconnect race conditions have not been tested on physical devices.
- PostgreSQL/Supabase migrations, RLS, role matrix, multi-cashier concurrency, and real checkout/reconciliation have not been executed against a staging project in this environment.

## Verification
- Automated source-contract tests cover offline intent identity, IndexedDB persistence, server revalidation, conflict retention, barcode lookup, paid-only receipt gate and preservation of 85/15.
- TSX/TypeScript syntax transpilation is not a full typecheck. Full dependency-based build and browser QA must be performed in the project environment.

## Acceptance
Phase 7 remains a source implementation checkpoint, **NOT production accepted**. Full PWA offline shell, device/printer QA, PostgreSQL/RLS, concurrency and staging end-to-end tests remain open. Phases 0–6 retain their independent acceptance gates.
