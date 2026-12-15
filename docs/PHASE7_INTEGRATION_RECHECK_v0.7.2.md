# Phase 7 integration re-check — v0.7.2

## Additional hardening

- Added `create_sale_draft_pos`, a scoped authenticated entry point for POS draft creation and offline-intent synchronization.
- The wrapper locks and verifies the current user's open cashier session, outlet, organization, client transaction ID and idempotency key before delegating to the existing `create_sale_draft` sales engine.
- Idempotency replay is rejected if the key belongs to another cashier, cashier session, outlet or client transaction.
- Direct authenticated execution of the legacy `create_sale_draft` RPC is revoked so clients cannot bypass the scoped wrapper.
- No pricing, inventory, payment, journal or 85/15 allocation logic is duplicated or changed.

## Source verification

- Node source-contract suite: run separately; these tests validate source-level contracts, not PostgreSQL runtime behavior.
- TypeScript/TSX transpilation: syntax-only check; not a full typecheck or production build.
- SQL migration replay, function grants, RLS behavior, cashier concurrency and payment/receipt workflows still require an isolated PostgreSQL/Supabase staging project.

## Known release blockers

- The ZIP does not include a package lockfile. `npm ci` cannot run until a lockfile is generated from a reachable npm registry and committed.
- Dependency installation timed out in this environment; full TypeScript typecheck and Vite production build are not verified.
- No PostgreSQL client or configured staging database is available here; migrations and SQL smoke tests were not executed.
- Phase 0–4, Phase 5, Phase 6 and Phase 7 remain development checkpoints, not production accepted.
