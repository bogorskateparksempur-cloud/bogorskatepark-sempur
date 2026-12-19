# BCM v0.7.23 Test Execution

Run on 2026-12-19 in a Linux workspace (Node 22.23.5, PostgreSQL 16.15, real dependencies installed). Nothing was run
against a hosted Supabase project.

| Check | Result |
| --- | --- |
| Core `npm test` | 142 tests: 140 passed, 0 failed, 2 skipped (the stub-based proxy typecheck tests skip by design once real dependencies are installed) |
| Core `npm run test:integration` on PostgreSQL 16.15 | **61 passed, 0 failed** (real migrations 001–028 replayed; driven as the `authenticated` role with RLS and grants in force) |
| Same suite on PostgreSQL 17 | runs in CI job `integration` (service `postgres:17`); **not run locally**, see below |
| Core `npm run verify:migrations` | PASS — 28 ordered migrations, 26 SQL smoke files |
| Core `npm run audit:sql` | PASS — 28 migrations, 907 statements, 60/60 public tables with RLS, 97 functions (73 SECURITY DEFINER), 79 policies, 10 views, 103 triggers; 0 errors, 0 warnings (static parser only) |
| Core SQL smoke files executed on PostgreSQL 16 | 23 of 26 pass. The other three (`rls_role_matrix`, `financial_reconciliation_readonly`, `financial_reconciliation_snapshot`) are psql scripts for staging |
| `supabase/tests/financial_reconciliation_readonly.sql` against a database holding POS-made sales | `RECONCILIATION PASS` (payment, journal, 85:15 allocation, stock, return, refund, settlement mismatches all 0) |
| Core `npm run typecheck` / `npm run build` | 0 TypeScript errors / production build succeeds |
| POS `npm test` | 105 passed, 0 failed |
| POS `npm run test:integration` against this Core on PostgreSQL 16.15 | **70 passed, 0 failed** |
| POS `npx tsc -b`, `npm run build`, `npm ci` from a clean copy | pass |
| Mutation checks | SQL smoke assertions for the contract (3/3 detected); the books checker fails on corrupted books; POS guards (minimum-client check, pending-sale reuse, resume of a paid-unfinalized sale, amount recorded ≠ server amount) all detected |

## What the integration suite proves

`tests/integration/` replays every migration into a throw-away database and then plays both applications against it:
CORE → POS (new product, approved and scheduled price change, deactivation, ended brand contract, stock authority);
POS → CORE (one sale, one payment, one stock deduction, one balanced 85:15 journal, role visibility, shift rules, QRIS flow
across both apps, terminals cannot write facts directly); replay, payload binding and concurrency (8–12 simultaneous
requests, two terminals in parallel); a stale-price terminal; the server-computed day summary; and a books checker
(`invariants.mjs`) that is itself shown to fail on corrupted books. The POS repository adds 70 tests that run its real
modules against the same schema.

## Not run

- PostgreSQL 17 locally: an attempt to start an embedded PostgreSQL 17 in this workspace was stopped by an automated safety
  check and was not retried; CI covers PostgreSQL 17.
- Hosted Supabase (migrations 026–028 are not applied to staging), real PostgREST `max_rows`, Auth, Storage, Realtime,
  backup/restore, browser, devices, printer, Netlify.

No production database or deployment was modified, and no write was made to any Supabase project.
