# BCM Owner Decisions — v0.7.24

## Locked product decisions (unchanged from v0.7.23)

1. BCM is an internal store operations and accounting/finance application. Individual Brand owners have no login, no portal and
   no access to internal BCM data; `brand_owners` is internal contact/master data.
2. BCM is two separate applications — CORE (management) and POS (cashier) — each with its own repository, build, deployment,
   configuration, version and tests. They are never merged. They share one Supabase database with one authority per domain:
   master product/brand/price = CORE; inventory = CORE stock ledger; sale and payment records = created by POS through
   idempotent RPCs and verified by CORE; accounting and reports = CORE only.
3. Brand/BCM allocation remains 85:15; the 30-day consignment rule is unchanged; history, ledger, journal and audit trail stay intact.
4. Non-cash payment stays `unknown` until trusted reconciliation; offline drafts are not committed sales.
5. Direction confirmed on 2026-12-20: the target look is a dark premium black interface (not white-orange); the six
   distributions (CORE and POS as web, Android APK and Windows installer) must each be built and tested before being called done.
   Priorities: P0 security/data integrity/accounting/inventory/duplication/race/posting/RLS/migration compatibility, then P1
   core operations, P2 BI, P3 UX, P4 distribution. Owner instruction: **do not build yet** after the work.

## Decisions and actions still required

- **Approve a build/PR:** opening a Pull Request runs CI, which includes `npm run build`. The branches are pushed without a PR
  until you confirm.
- **Migrations:** approve applying 029, 030 and 031 to staging and later production. 029/030 are already in the live ledger
  (applied by another session on 2026-12-19); 031 is a no-op there. Use a reviewed PR + `supabase db push`, not the SQL Editor.
- **R1:** how to protect the last unit of a SKU when two terminals sell it at once (soft reservation, an owner void flow, or both).
- **R2:** who reconciles QRIS/transfer sales and how fast.
- **R5:** whether opening day can run without a POS returns screen.
- **Cashier account:** give the real cashier the `cashier` role (the `staff` role has no `sales.operate`); close the stale open
  cashier session. Both are owner actions in the app, not done by this work.
- **Auth setting:** enable leaked-password protection in the Supabase dashboard (may require the Pro plan).
- **`service_role` grants (live):** it holds no `SELECT/INSERT/UPDATE/DELETE` on `public` relations. Decide whether any server-side
  job will ever need the service key; if so, grant deliberately. Never place the service key in a frontend.
- **BI cost basis (P2):** decide how COGS and inventory value are defined for consignment stock versus store-owned stock before
  the inventory-turnover, DIO, sell-through, stock-cover and GMROI reports are built.
- **Repository visibility:** both repositories are public and carry the schema and internal documents; consider making them private.
- Accountant validation, role-matrix approval and user provisioning, staging evidence (RLS, Storage, backup/restore, rollback),
  device and printer acceptance, and explicit approval before any production migration or deployment.
