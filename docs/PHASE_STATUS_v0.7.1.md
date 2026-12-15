# BCM phase status — v0.7.1

| Phase | Status |
|---|---|
| 0–4 | Source work carried forward; **NOT ACCEPTED** pending staging PostgreSQL/Supabase RLS, reconciliation and backup/restore acceptance gates. |
| 5 | HR & payroll source implementation checkpoint; runtime/RLS not accepted. |
| 6 | Dashboard, reports and document center source checkpoint; production acceptance pending. |
| 7 | Dedicated POS, IndexedDB uncommitted offline-intent queue, manual server revalidation, barcode keyboard-wedge input and paid-only receipt printing implemented; **NOT ACCEPTED** pending PWA/device/printer, database/RLS and concurrency tests. |
| 8 | Not started — end-to-end hardening and release acceptance. |

The POS is a distinct cashier entry point, not a duplicate financial engine. Existing database-controlled pricing, inventory, payments, accounting, cashier sessions and 85/15 allocation remain authoritative. Local offline intents are not sales and cannot be paid, journaled or posted to stock before server acceptance. No earlier phase is marked accepted by this release.
