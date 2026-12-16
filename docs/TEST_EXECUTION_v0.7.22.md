# BCM v0.7.22 Test Execution

- Core `npm test`: **139 passed, 0 failed**.
- Core `npm run verify:migrations`: **PASS** — 27 ordered migrations, 25 SQL smoke files.
- Core `npm run audit:sql`: **PASS** — 27 migrations, 901 statements, 60/60 public tables with RLS, 96 functions (72 SECURITY DEFINER), 79 policies, 10 views, 103 triggers; 0 errors, 0 warnings. Static source parser only.
- Core `npm run typecheck:offline`: **PASS** — 0 diagnostics with stubbed external declarations; not authoritative.
- POS `npm test`: **55 passed, 0 failed**.
- POS offline proxy typecheck: **PASS** — 0 diagnostics with stubbed external declarations; not authoritative.
- `npm run typecheck` and `npm run build` for both apps: **FAILED / BLOCKED** because real dependencies are absent. Compiler output reports missing React, React DOM, Supabase JS, Vite, JSX and related type declarations; no successful build is claimed.
- `npm ci` in Core and POS: **FAILED / BLOCKED** with npm `EUSAGE` because neither app has `package-lock.json` or `npm-shrinkwrap.json`. No fabricated lockfiles included.
- PostgreSQL/Supabase migration replay, all SQL smoke execution, internal-role RLS, Storage policy runtime, concurrency, financial reconciliation, backup/restore, browser, live Realtime and physical printer: **NOT RUN**.

No production database or deployment was modified.
