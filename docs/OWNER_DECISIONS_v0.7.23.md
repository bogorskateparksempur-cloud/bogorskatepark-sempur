# BCM Owner Decisions — v0.7.23

## Locked product decisions (unchanged)

1. BCM is an internal store operations and accounting/finance application.
2. Individual Brand owners have no login, no portal and no access to internal BCM data.
3. `brand_owners` is internal contact/master data. `user_profiles.role='owner'` means an authorized internal BCM organization user.
4. Staff manually records events requiring human observation: goods receipt/purchase, opening stock, physical stocktake, expenses and approved corrections.
5. Core automatically processes committed events into canonical stock, sale, payment, allocation, journal and report facts.
6. POS and Management share one Core/Supabase source of truth.
7. Brand/BCM allocation remains 85:15; the 30-day consignment rule remains unchanged.
8. Non-cash payment remains unknown until trusted reconciliation. A customer screenshot or client callback is not payment verification.
9. Offline draft intents are not committed sales and cannot consume stock or post journals.

## Architecture direction confirmed on 2026-12-16 ("application cloning architecture")

10. BCM is two separate applications — BCM CORE (management) and BCM POS (cashier) — each with its own repository, build, deployment, configuration, release version and tests. They are never merged.
11. They stay consistent through one authority per domain: master product/brand/price = CORE; inventory = CORE stock ledger; sale and payment records = created by POS through idempotent RPCs and verified by CORE; accounting and financial reports = CORE only. "Cloning" never means copying a database or creating a second source of truth.
12. Synchronization is bidirectional by domain authority over the shared Supabase database (no sync daemon, so no sync loop). Every transaction carries a traceable identity and is replay-safe.

## Decisions still required (details in `docs/RESIDUAL_RISKS_v0.7.23.md`)

- **R1**: how to protect the last unit of a SKU when two terminals sell it at once (soft reservation at draft time, an owner void flow for paid-unfinalized sales, or both).
- **R2**: who reconciles QRIS/transfer sales, and how fast; what the cashier tells the customer meanwhile.
- **R4**: whether to publish tables to Realtime (polling every 10 s is sufficient for one store).
- **R5**: whether opening day can run without a POS returns/cancellation screen.
- Approval to apply migrations 026, 027 and 028 to the staging project (and later production), after the CI job on PostgreSQL 17 is green.
- Create the POS GitHub repository; decide whether the Core repository should be private; merge Core's pull request #1.
- Accountant validation of chart of accounts, tax treatment, journals, settlement and report definitions.
- Approval of the internal role-permission matrix and actual user provisioning.
- Staging evidence for RLS, Storage, backup/restore and rollback; browser, device and physical printer acceptance.
- Explicit approval before any production migration or deployment.
