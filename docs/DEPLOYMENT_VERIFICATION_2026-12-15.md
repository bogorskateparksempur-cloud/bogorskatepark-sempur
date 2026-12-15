# BCM v0.7.18 — Deployment Verification Report

Date: 2026-12-15  
Scope: local verification of the supplied v0.7.18 source package and deployment configuration.

## Verified successfully in this execution

- Runtime: Node.js `v22.16.0`; npm `10.9.2`.
- `npm test`: **127 passed, 0 failed, 0 skipped**.
- `npm run audit:sql`: **0 errors, 4 warnings**. The warnings concern missing explicit `REVOKE` hygiene on four SECURITY DEFINER trigger functions; the static audit classifies them as hygiene warnings, not structural errors. Review before production.
- `npm run verify:migrations`: passed; 24 ordered migrations and 23 SQL smoke tests are present.
- `npm run typecheck:offline`: 0 diagnostics using the project's explicitly limited proxy checker. It uses stub declarations and TypeScript 5.8.3; it is **not** a substitute for the real dependency-backed typecheck.
- Netlify configuration is present with `npm run build`, `dist`, SPA fallback, Node version, and baseline response headers.
- GitHub Actions workflow is present and runs dependency installation, tests, static SQL audit, migration verification, and production build.

## Blocked / not verified

- `npm install --no-audit --no-fund --fetch-retries=1 --fetch-timeout=30000` did not complete. A direct request to `registry.npmjs.org` failed DNS resolution (`Could not resolve host`). `node_modules` remains effectively empty.
- No `package-lock.json` was generated. Do not fabricate one; generate it in a network-enabled environment with `npm install`, commit it, then use `npm ci` for reproducible CI/deploy builds.
- Therefore `npm run typecheck` and `npm run build` have **not** been verified with the real pinned React, Supabase, Lucide, Vite, and TypeScript dependencies.
- No Supabase staging credentials/database connection were supplied. PostgreSQL migration replay, SQL smoke tests, RLS role matrix, concurrency/idempotency, financial reconciliation, and backup/restore were not executed against a live staging database.
- No GitHub or Netlify account/repository/site authorization was supplied. No remote push or deployment was performed.
- Browser/device acceptance was not executed.

## Release decision

**Deployment preview/staging preparation only. Not production-approved.**

## Required next actions in a network-enabled environment

1. Run `npm install`, commit the generated `package-lock.json`, then verify `npm ci`, `npm test`, `npm run typecheck`, and `npm run build`.
2. Replay all migrations on a disposable Supabase staging project; run all SQL smoke tests and the staging RLS, concurrency, reconciliation, and backup/restore drills.
3. Deploy a Netlify staging site and complete browser/device acceptance.
4. Resolve or explicitly accept owner decisions D-01 through D-12 and obtain accounting sign-off before production go-live.

Never commit `.env`, database credentials, Supabase `service_role` keys, or production dumps. Only the public publishable/anon key belongs in `VITE_*` browser configuration.
