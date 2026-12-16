# Test Execution v0.7.18 — 2026-12-16

> Historical checkpoint: figures below describe the version/date named in this document, not the current v0.7.22 source inventory. See `RELEASE_REPORT_v0.7.22.md` for the current source audit.


- POS v0.18.0: `npm test` — 46 passed, 0 failed, 0 skipped.
- Core v0.7.18: `npm test` — 129 passed, 0 failed, 0 skipped.
- Core migration inventory: 26 ordered migration files and 24 SQL smoke files verified.
- Core static SQL audit: 0 errors, 0 warnings; source-level only.
- Core offline proxy typecheck: 0 diagnostics; stubbed declarations only, not a replacement for real TypeScript typecheck.
- Real typecheck/build for both applications: blocked because dependencies are absent in the current environment.
- PostgreSQL replay, SQL smoke execution, RLS, concurrency, reconciliation, backup/restore, browser/device, and printer hardware: NOT RUN.
