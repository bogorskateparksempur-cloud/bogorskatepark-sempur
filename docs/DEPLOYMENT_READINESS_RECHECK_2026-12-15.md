# BCM v0.7.18 — Deployment Readiness Recheck

Date: 2026-12-15
Baseline: BCM-Management-System-v0.7.18-AUDIT-FIXED

## Executed checks

| Check | Result | Scope / limitation |
|---|---|---|
| `npm test` | PASS — 127 tests, 0 failures | Automated Node test suite only |
| `npm run audit:sql` | PASS — 0 errors, 4 warnings | Static/source-level audit; SQL was not executed against PostgreSQL |
| `npm run verify:migrations` | PASS — 24 ordered migrations and 23 SQL smoke tests inventoried | Bundle/inventory verification, not a live database migration |
| `npm run typecheck:offline` | PASS — 0 diagnostics | Proxy check with stubbed external declarations; not a substitute for full TypeScript check |
| `npm install --no-audit --no-fund --fetch-retries=1 --fetch-timeout=30000` | BLOCKED — command timed out in this environment | Dependency registry/network access unavailable or too slow |
| `npm run typecheck` | NOT RUN successfully | Required compiler/dependencies are absent |
| `npm run build` | NOT RUN successfully | Required compiler/Vite/React/Supabase dependencies are absent |

## Static SQL warnings remaining

Four trigger functions lack explicit `REVOKE` statements from `PUBLIC`/`anon`:

- `audit_row_change`
- `handle_new_auth_user`
- `enforce_open_cashier_session_for_sale`
- `enforce_open_cashier_session_for_cash_payment`

The static auditor classifies these as hygiene warnings because they are trigger functions and are not directly callable through RPC. They remain documented for review; no unverified SQL migration was applied during this recheck.

## Deployment configuration present

- `netlify.toml` publishes `dist`, runs `npm run build`, configures Node 22.16.0, and provides an SPA fallback and baseline response headers.
- `.github/workflows/ci.yml` installs dependencies, runs tests, static SQL audit, migration inventory verification, and production build on pushes to `main`/`master` and pull requests.
- `.env.example` documents public Supabase browser configuration and warns against exposing service-role credentials.
- `.gitignore` excludes `.env*` (except `.env.example`), `node_modules`, build output, and backup artifacts.

## Outstanding release gates

1. Restore reliable npm registry access and generate/commit a reviewed `package-lock.json`.
2. Run `npm ci`, `npm run typecheck`, and `npm run build` successfully on the exact release commit.
3. Replay all 24 migrations on a disposable local PostgreSQL instance, then deploy and test against a dedicated Supabase staging project.
4. Execute staging RLS role matrix, concurrency/idempotency, financial reconciliation, browser smoke, and backup/restore drills.
5. Configure Netlify environment variables (`VITE_SUPABASE_URL` and the publishable/anon key) and verify a deploy preview.
6. Review and close or explicitly accept the four SQL hygiene warnings.
7. Complete business-owner sign-off for accounting and operational policies before production transactions.

## Safety statement

This recheck does not establish production readiness. No GitHub repository, Supabase project, or Netlify site was connected or modified. No production database migration was executed. Do not use this release for live financial transactions until all release gates are passed.
