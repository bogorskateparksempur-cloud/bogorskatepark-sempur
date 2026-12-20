# BCM v0.7.24 Test Execution

Run on 2026-12-20 in a Linux workspace (Node 22.23.5, npm 10.9.9, PostgreSQL 16.15, real dependencies installed). Nothing was
run against a hosted Supabase project, and **no production build was run** (owner instruction: do not build yet).

| Check | Result |
| --- | --- |
| Core `npm test` | 157 tests: 155 passed, 0 failed, 2 skipped (the stub-based proxy typecheck tests skip by design once real dependencies are installed) |
| Core `npm run test:integration` on PostgreSQL 16.15, legacy default privileges | **61 passed, 0 failed** (migrations 001–031 replayed; driven as the `authenticated` role with RLS and grants in force) |
| Same suite with `BCM_TEST_DEFAULT_PRIVILEGES=hosted` (hosted-like default privileges) | **61 passed, 0 failed** |
| Same suite on PostgreSQL 17 | runs in CI jobs `integration` and `integration-hosted-defaults` (service `postgres:17`); **not run locally**, see below |
| Core `npm run verify:migrations` | PASS — 31 ordered migrations, 27 SQL smoke files |
| Core `npm run audit:sql` | PASS — 31 migrations, 923 statements, 60/60 public tables with RLS, 97 functions (73 SECURITY DEFINER), 79 policies, 10 views, 103 triggers; 47 dynamic statements expanded; 0 errors, 0 warnings (static parser only) |
| Core SQL smoke files executed on PostgreSQL 16 (both privilege modes) | 24 of 27 pass in each mode. The other three (`rls_role_matrix`, `financial_reconciliation_readonly`, `financial_reconciliation_snapshot`) are psql scripts for staging |
| Mutation proof of `api_roles_privilege_hardening_smoke.sql` | baseline passes and **all 17 injected regressions are caught** (TRUNCATE/REFERENCES/TRIGGER leaks, default-ACL grants, EXECUTE to PUBLIC, DELETE on payroll_runs/brands, anon SELECT and column privilege, INSERT on a view, lost INSERT/SELECT/UPDATE(read_at) the applications need) in both modes; baseline passes again after reverting |
| API-role privileges after the chain (legacy defaults) | TRUNCATE/TRIGGER/REFERENCES: authenticated 37 → 0, anon 5 → 0; authenticated DELETE 21 → 0; anon any privilege 5 → 0; views writable by authenticated 9 → 0; internal functions executable 5 → 0 (before = migrations 001–028) |
| Privilege signature, fresh replay vs live project (read-only), 173 rows | legacy defaults 001–030: 45 differ; **001–031: 17 differ** (only SECURITY INVOKER trigger/helper functions, effective privileges identical); hosted-like defaults 001–030: 0; **001–031: 0** |
| Schema signature, fresh replay of migrations 001–031 vs the live project (read-only `SELECT`, `scripts/schema-signature.sql`) | **482 objects identical, 0 different, 0 missing, 0 extra**; 3 platform extensions only on the live project (informational). A first run without CRLF normalisation showed exactly 2 function bodies differing, identical after CRLF→LF |
| `tests/schema-signature-tool.test.mjs` (read-only SQL guard, parsers, exit codes 0/1/2, dump refuses a non-disposable target) | 5/5 |
| Core pagination tests (`tests/pagination-contract.test.mjs`) | 6/6, including max-rows below the page size (1800/100/500, 250/1/500, 999/7/50) and the request count |
| Core typecheck without emit (`tsc -p tsconfig.app.json --noEmit`) | 0 errors |
| `npm ci` from a clean directory with the committed `package-lock.json` | success (93 packages); all `resolved` URLs on `registry.npmjs.org`, integrity on every entry |
| Core `npm run build`, `npm run typecheck` (`tsc -b`) | **not run** (build deferred by the owner; the typecheck above covers the same sources without emitting) |
| Lint | **not configured** in Core or POS |

## Not run

- PostgreSQL 17 locally: an attempt to start an embedded PostgreSQL 17 in this workspace was stopped by an automated safety
  check and was not retried; CI covers PostgreSQL 17.
- Hosted Supabase after applying migrations 029–031, real PostgREST `max_rows`, Auth (leaked-password protection), Storage,
  Realtime, backup/restore, browser, devices, printer, Netlify.
- Production build, Android APK, Windows installer.

No production database or deployment was modified, and no write was made to any Supabase project.
