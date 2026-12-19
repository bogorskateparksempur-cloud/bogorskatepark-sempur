# BCM Management System v0.7.23 — source package manifest

- Source baseline: BCM Management System/Core v0.7.23 (CORE ⇄ POS synchronization audit).
- Ordered migrations: 001–028 (28 files); SQL smoke files: 26 (23 executable in-database, 3 psql scripts for staging).
- POS contract: `bcm.pos` v1, schema revision 26 (migration 028). Companion application: BCM POS v0.18.2.
- Automated source tests: 140 passed, 0 failed, 2 skipped by design (`npm test`).
- Integration tests: 61 passed, 0 failed on PostgreSQL 16.15 (`npm run test:integration`); CI job on PostgreSQL 17.
- Static SQL audit: 28 migrations, 0 errors, 0 warnings. TypeScript and production build: pass.
- Not verified: PostgreSQL 17 locally, hosted Supabase (migrations 026–028 not applied to staging), Auth/Storage/Realtime, devices, printer, Netlify.
- Boundary: internal BCM staff only; Brand owners have no login. Allocation Brand 85% / BCM Store 15%.

This is a source delivery candidate, not a production-approved release. See `docs/RELEASE_REPORT_v0.7.23.md`,
`docs/TEST_EXECUTION_v0.7.23.md`, `docs/RESIDUAL_RISKS_v0.7.23.md` and `docs/OWNER_DECISIONS_v0.7.23.md`.
