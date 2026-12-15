# Release Report — v0.7.17 (forensic audit and compile-blocker repair)

**Nature:** development increment on top of `BCM-Management-System-v0.7.16-AUDIT-REPAIRED`. **Not a production release.**
Production acceptance gates remain BLOCKED / NOT RUN (see `TEST_EXECUTION_v0.7.17.md`).

## Why this release exists

An independent source audit found that v0.7.15–v0.7.16 contained 16 TypeScript errors that fail `npm run build`
(`tsc -b` runs first), while all 99 inherited tests still passed because they inspect source text rather than compile it.
This release repairs those errors, closes a silent-truncation risk on the dashboard, adds regression guards that can actually fail,
and records every finding, decision and unverified area honestly.

## Database impact

**None.** No migration was added or edited (chain = 24), and no policy, function, table or view changed. Therefore no database
rollback or backup is needed for this release. Proposed SQL changes (P1–P3) are drafts under `docs/proposed-migrations/` and are not applied by any script.

## Application changes

| Area | Change |
|------|--------|
| `src/App.tsx` | Removed the invalid TS2367 comparison; version rendered from `APP_VERSION`; dashboard warns when a 1,000-row query limit is reached; stale phase/status labels replaced. |
| `src/features/hr/HRWorkspace.tsx` | Ten functions capture `const db=supabase` after the null guard (15× TS18047). Alias-only edit; behaviour unchanged. |
| `src/lib/version.ts` | New single in-app version source (test-enforced equal to `package.json`). |

## Tooling and tests added

`scripts/audit-sql-static.mjs`, `scripts/offline-typecheck.mjs`, `tools/offline-typecheck/`, and the suites `sql-static-audit`,
`revenue-sharing-model`, `offline-typecheck`, `proposed-migrations`, plus an expanded `release-metadata`. Test count: 99 → 123.

## Verification summary

| Gate | Result |
|------|--------|
| `npm test` | PASS (123 / 123 with a TypeScript compiler on PATH; 2 proxy tests report SKIP without one) |
| `npm run verify:migrations` | PASS |
| `npm run audit:sql` | PASS: 0 errors, 4 accepted hygiene warnings |
| Proxy typecheck | PASS (0 diagnostics; baseline 16). Proxy only. |
| Real `typecheck`, `build`, ESLint, DB replay, smoke/RLS/concurrency/reconciliation, backup drill, browser | BLOCKED or NOT RUN |

## How to verify on your machine

```bash
npm install                       # creates the real package-lock.json; commit it
npm run typecheck && npm run build
npm test && npm run verify:migrations && npm run audit:sql
```

Then follow section 6 of `AUDIT_v0.7.17_FORENSIC.md` for the database gates on a **disposable** Supabase project.
Never use the `service_role` key in the frontend, and never run these scripts against production.

## Known limitations

* No `package-lock.json` (cannot be created offline; not fabricated). No ESLint configuration.
* The proxy typecheck cannot see misuse of React, Supabase or Lucide APIs; the real typecheck may report more.
* Findings F-04…F-08 and F-12…F-14 are open, proposed or owner decisions; none was silently "fixed" in production SQL.
* The master prompt supplied for this audit is truncated at section 21; requirements after that point were not available.

## Files changed since v0.7.16

* **ADDED** `CHANGELOG.md`
* **MODIFIED** `README.md`
* **ADDED** `docs/AUDIT_v0.7.17_FORENSIC.md`
* **ADDED** `docs/FINANCIAL_FORMULAS_v0.7.17.md`
* **ADDED** `docs/MANIFEST_v0.7.17.sha256`
* **ADDED** `docs/OWNER_DECISIONS_v0.7.17.md`
* **MODIFIED** `docs/PHASE0_OPEN_ITEMS.md`
* **ADDED** `docs/RELEASE_REPORT_v0.7.17.md`
* **ADDED** `docs/TEST_EXECUTION_v0.7.17.md`
* **ADDED** `docs/proposed-migrations/P1_finalize_paid_sale_deterministic_lock_order.sql`
* **ADDED** `docs/proposed-migrations/P2_trigger_function_privilege_hygiene.sql`
* **ADDED** `docs/proposed-migrations/P3_accounting_profit_loss_by_period.sql`
* **ADDED** `docs/proposed-migrations/README.md`
* **MODIFIED** `package.json`
* **ADDED** `scripts/audit-sql-static.mjs`
* **ADDED** `scripts/offline-typecheck.mjs`
* **MODIFIED** `src/App.tsx`
* **MODIFIED** `src/features/hr/HRWorkspace.tsx`
* **ADDED** `src/lib/version.ts`
* **ADDED** `tests/offline-typecheck.test.mjs`
* **MODIFIED** `tests/phase0-4-final-audit.test.mjs`
* **ADDED** `tests/proposed-migrations.test.mjs`
* **MODIFIED** `tests/release-metadata.test.mjs`
* **ADDED** `tests/revenue-sharing-model.test.mjs`
* **ADDED** `tests/sql-static-audit.test.mjs`
* **ADDED** `tools/offline-typecheck/README.md`
* **ADDED** `tools/offline-typecheck/stubs/react.d.ts`
* **ADDED** `tools/offline-typecheck/stubs/supabase.d.ts`
* **ADDED** `tools/offline-typecheck/stubs/vite-client/index.d.ts`

Unchanged: every file under `supabase/` (24 migrations, 23 SQL smoke scripts), all other source, scripts and the other 100+ historical documents.
