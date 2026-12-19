# BCM v0.7.21 Test Execution

> Historical checkpoint: figures below describe the version/date named in this document, not the current v0.7.23 source inventory. See `RELEASE_REPORT_v0.7.23.md` for the current source audit.


- `npm test`: 137 passed, 0 failed.
- `npm run typecheck:offline`: 0 diagnostics; external libraries are stubbed, so this is not a substitute for real TypeScript checking.
- `npm run audit:sql`: 26 migrations, 897 statements, 60/60 tables with RLS, 0 errors, 0 warnings. Static source audit only.
- `npm run verify:migrations`: 26 ordered migrations and 24 SQL smoke tests verified.
- `npm run typecheck`: not executable in this environment because project dependencies are not installed.
- PostgreSQL/Supabase staging, RLS runtime, payment concurrency, financial reconciliation, backup/restore, browser and printer hardware tests: not run.
