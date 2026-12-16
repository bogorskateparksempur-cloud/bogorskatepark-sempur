# BCM v0.7.19 Test Execution

> Historical checkpoint: figures below describe the version/date named in this document, not the current v0.7.22 source inventory. See `RELEASE_REPORT_v0.7.22.md` for the current source audit.


- Core `npm test`: 135/135 passed.
- POS `npm test`: 54/54 passed.
- POS `npm test`: 54/54 expected after the daily report reconciliation test update.
- Core SQL static audit: 0 errors, 0 warnings; source-level analysis only.
- Migration bundle verification: passed for 26 ordered migrations and 24 SQL smoke tests.
- Real `npm run typecheck` / production build: not verified because dependencies are not installed in this environment.
- PostgreSQL/Supabase staging, RLS role matrix, concurrency, Realtime subscription, browser responsive, and physical printer tests: not run.
