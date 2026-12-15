# BCM phase status — v0.7.0

| Phase | Status |
|---|---|
| 0–4 | Source work carried forward; **NOT ACCEPTED** pending staging PostgreSQL/Supabase RLS, reconciliation and backup/restore acceptance gates. |
| 5 | HR & payroll source implementation checkpoint; runtime/RLS not accepted. |
| 6 | Dashboard, reports and document center source checkpoint; production acceptance pending. |
| 7 | Separate cashier POS route and canonical sales-engine integration implemented; **NOT ACCEPTED** pending offline queue/sync, receipt/print, barcode, device, DB/RLS and concurrency tests. |
| 8 | Not started — end-to-end hardening and release acceptance. |

The POS is a distinct cashier entry point, not a duplicate financial engine. Existing database-controlled pricing, inventory, payments, accounting, cashier sessions and 85/15 allocation remain authoritative. No earlier phase is marked accepted by this release.
