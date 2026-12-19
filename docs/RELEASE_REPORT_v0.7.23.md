# BCM Management System v0.7.23 — Development Release Report

## Scope

Audit and hardening of the CORE ⇄ POS synchronization ("application cloning architecture"): two separate applications over
one Supabase database owned by Core, bidirectional synchronization by domain authority.

## Changes

- **Migration 028** (`20261217090000_pos_operational_sales_summary.sql`): POS contract **schema revision 26**; read-only RPC
  `get_pos_operational_sales_summary(outlet, business_date)` (canonical verified-tender rule, Asia/Jakarta business day,
  the cashier's own visibility); required capability `operational_sales_summary_rpc`; the read models `brands`,
  `brand_contracts` and `variant_active_prices` are now declared in the contract; `server_release` is 0.7.23. Purely
  additive: revision-25 clients keep working. Not applied to any Supabase project.
- **PostgreSQL-backed integration suite** (61 tests, `npm run test:integration`) with a reusable kit (`tests/integration/helpers`)
  that the POS repository imports; CI job `integration` on `postgres:17`. `pg` added as an exact devDependency.
- Test and tooling fixes: three stale SQL smoke assertions corrected (mutation-checked); the staging acceptance runner
  matches the migration ledger by version or name; pins for 28 migrations / 26 smoke files; a test that the advertised
  `server_release` is never newer than the package.
- Documentation: authority per domain and synchronization mechanism (`docs/BCM_POS_INTEGRATION_CONTRACT_v1.md`), residual
  risks, owner decisions, and the Indonesian architecture audit.

## Required with this release

BCM POS v0.18.2 (its handshake requires revision 26). A POS 0.18.1 terminal fails closed against a Core that is still on
revision 25 and cannot be used until migrations 026, 027 and 028 are applied.

## Verification

See `docs/TEST_EXECUTION_v0.7.23.md`: 140/142 unit tests (2 skipped by design), 61/61 integration tests on PostgreSQL 16,
28 migrations audited with 0 errors, TypeScript and build pass.

## Not verified / open

PostgreSQL 17 (CI job pending), hosted Supabase, Auth/Storage/Realtime, devices and printer, Netlify; migrations 026–028 on
staging; owner decisions R1, R2, R4, R5. See `docs/RESIDUAL_RISKS_v0.7.23.md`.

## Release decision

**Source delivery candidate — NOT production-approved.** Apply migrations only to a disposable staging project first and
complete the external acceptance gates before production.
