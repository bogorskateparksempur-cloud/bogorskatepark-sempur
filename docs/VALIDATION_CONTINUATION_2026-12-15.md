# BCM v0.7.18 — Validation continuation (2026-12-15)

> Historical checkpoint: figures below describe the version/date named in this document, not the current v0.7.23 source inventory. See `RELEASE_REPORT_v0.7.23.md` for the current source audit.


## Checks rerun against this package

- `npm test`: PASS — 127 tests, 0 failures, 0 skipped.
- `npm run verify:migrations`: PASS — 26 ordered migrations, 24 SQL smoke-test inventory, required test inventory present.
- `npm run audit:sql`: PASS — 0 errors, 0 warnings; 26 migrations, , 60 tables (60 with RLS), 96 functions (72 SECURITY DEFINER), 77 policies, 10 views, 103 triggers; 45 dynamic statements expanded; 9 DO blocks remain for manual review.
- `npm run typecheck:offline`: PASS — 0 diagnostics using stubbed external declarations. This is a proxy check only and is not equivalent to the real TypeScript check.
- `npm install --no-audit --no-fund`: BLOCKED in this environment by registry/network timeout. No package-lock.json was generated.

## GitHub Actions observation

The latest known CI run for commit `806bcb5a0d0b536ed5edd92272dd269b1156b622` failed at `Install dependencies`; subsequent test, SQL audit, migration verification, and build steps were skipped. The package override mitigation pins `@babel/core` to `7.29.19` and `@babel/helpers` to `7.29.15`, but it has not yet been validated by a successful registry-backed install or CI run.

## Not yet verified — release blockers

- Real `npm run typecheck` and `npm run build` with installed dependencies.
- PostgreSQL/Supabase migration replay and all SQL smoke tests against a disposable staging database.
- RLS role matrix, payment/provider-reference concurrency, financial reconciliation, and backup/restore drill against staging.
- Browser and cashier-device acceptance.
- Netlify staging deployment and Supabase Auth redirect/login verification.

Do not deploy this checkpoint to live store operations. The locked 85:15 allocation rule is unchanged. Keep Supabase service-role credentials server-side and never put them in Vite-exposed variables.
