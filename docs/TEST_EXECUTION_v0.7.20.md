# BCM v0.7.20 Test Execution

> Historical checkpoint: figures below describe the version/date named in this document, not the current v0.7.22 source inventory. See `RELEASE_REPORT_v0.7.22.md` for the current source audit.


- Core `npm test`: 137/137 passed.
- POS `npm test`: 54/54 passed.
- Core `npm run typecheck:offline`: 0 diagnostics with stubbed externals; proxy check only.
- Core `npm run verify:migrations`: passed, 26 ordered migrations and 24 SQL smoke tests.
- Core `npm run audit:sql`: 0 errors, 0 warnings; static source audit only.
- Real `npm run build` was attempted and blocked: React, Supabase, Vite and their type declarations are absent; `npm run typecheck` is likewise not verified.
- PostgreSQL/Supabase staging migration replay, RLS role matrix, payment/provider concurrency, reconciliation, backup/restore, browser responsive, live Realtime and physical printer tests: not run.
