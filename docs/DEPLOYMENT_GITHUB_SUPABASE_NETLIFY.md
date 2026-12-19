# BCM v0.7.23 — GitHub, Supabase and Netlify Deployment Guide

## Release classification

This checkpoint is **deployment-preview/staging only**, not production-approved. The source test suite and static SQL checks do not prove PostgreSQL execution, RLS behavior, concurrency, financial reconciliation, browser behavior, or restore readiness.

## 1. GitHub

1. Create a private GitHub repository for BCM.
2. Extract this project and push the project root (the directory containing `package.json`).
3. Do not commit `.env`, database dumps, backups, Supabase service-role keys, or real database credentials.
4. Keep `.env.example` as the variable-name reference.
5. Generate and commit `package-lock.json` from a network-enabled environment using `npm install`. This ZIP intentionally does not fabricate a lockfile; the current environment could not reach the npm registry.
6. The GitHub Actions workflow runs tests, static SQL audit, migration inventory verification, and the real TypeScript/Vite build.

## 2. Supabase — create a disposable staging project first

1. Create a separate Supabase project for staging. Do not use the production project for first migration replay.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from the staging project in the local `.env` and in Netlify's staging environment.
3. Use only the publishable/anon key in browser builds. Never expose `service_role`, database passwords, or `DATABASE_URL` as `VITE_*` variables.
4. Review the 28 files in `supabase/migrations/` in timestamp order and apply them to the disposable staging database. Migrations 026, 027 and 028 are required by BCM POS v0.18.2 (its handshake needs schema revision 26); apply them in order and never out of order.
5. Follow the staging acceptance runbook and run all 26 SQL smoke files (23 run in-database; `rls_role_matrix` and the two reconciliation files are psql scripts), the four-role RLS matrix, payment/provider-reference concurrency tests, financial reconciliation, and backup/restore drill.
6. Migration 012 has an explicit legacy-compensation prerequisite. Resolve that condition on the disposable database before proceeding; do not bypass its guard.
7. Configure Supabase Auth Site URL and redirect URLs to the actual staging Netlify URL. The values in `supabase/config.toml` are local-development URLs and are not production URLs.
8. Verify owner bootstrap and role assignment using the documented trusted procedure. Never place owner bootstrap SQL or privileged credentials in frontend code.

## 3. Netlify — staging site

1. Import the GitHub repository into Netlify.
2. Set the base directory to the repository root.
3. Build command: `npm run build`.
4. Publish directory: `dist`.
5. Set environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the staging project values. Trigger a new deploy after changing variables.
6. Confirm the deploy log shows a successful TypeScript build and Vite production build.
7. Add the deployed Netlify URL to Supabase Auth redirect allowlist and test login, logout, refresh, and role-specific navigation.
8. Test browser console/network errors and responsive behavior on desktop and cashier mobile devices.

`netlify.toml` supplies the build/publish settings, SPA fallback, Node version, and baseline response headers. Review headers against any future integrations before adding external scripts or embedded content.

## 4. Production go-live gates

Do not switch live store operations to BCM until all of the following are evidenced:

- Real dependency install and committed lockfile; `npm test`, `npm run typecheck`, and `npm run build` pass.
- All 28 migrations replay cleanly on a fresh staging project and all 26 SQL smoke files pass; `npm run test:integration` is green on PostgreSQL 17 (the CI job `integration`).
- RLS role matrix passes for owner, admin, supervisor, and cashier, including anonymous denial and cross-organization isolation.
- Payment idempotency and provider-reference concurrency tests pass against PostgreSQL.
- Financial reconciliation passes for payments, journals, 85/15 allocation, stock, returns, refunds, and settlements.
- Backup/restore drill passes against distinct non-production source and target databases.
- Browser/device acceptance passes, including cashier workflow and recovery from network interruption.
- Owner decisions D-01 through D-12 are resolved or explicitly accepted as documented; accounting sign-off is obtained.
- Production Supabase backup/PITR plan and operational monitoring are active.

## 5. Current known limitations

- No `package-lock.json` is included. Generate it with a network-enabled `npm install` and commit it before production release.
- Full dependency-based build could not be completed in the isolated audit environment because dependencies were absent and npm install timed out.
- PostgreSQL/Supabase execution, RLS integration, concurrency, backup/restore, and browser acceptance have not been demonstrated by this package audit.
- Four static SQL hygiene warnings are documented by `npm run audit:sql`; they are not currently classified as structural errors. Review them before production sign-off.
- The documented owner/accounting decisions remain release gates.

## 6. Separate BCM POS deployment

BCM POS is a different frontend release and must be published from its own repository and Netlify site. Do not combine its source, build command, or `dist` output with BCM Core. Both frontends use the same Supabase project and Core RPC/schema contract. Follow the POS-specific `docs/DEPLOYMENT_GITHUB_SUPABASE_NETLIFY.md` in the POS source package for its independent pipeline.
