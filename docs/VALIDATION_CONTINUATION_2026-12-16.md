# BCM v0.7.22 — validation continuation (2026-12-16)

## Source baseline

- Core/Management: v0.7.22.
- Standalone POS: v0.18.1.
- Migrations: 001–027 (27 ordered files).
- SQL smoke inventory: 25 files.
- Product boundary: internal BCM users only; Brand owners do not log in or access the application.

## Source changes already present in the supplied baseline

- Migration 025 revokes PUBLIC/anon execution on trigger-only SECURITY DEFINER functions.
- Migration 026 preflights duplicate active outlets and adds a unique partial index enforcing at most one active outlet per organization.
- `bcm.pos` handshake publishes schema revision 25 and `single_active_store_per_organization`; POS requires both.
- Migration inventory verification, staging runner and regression tests expect 27 ordered migrations.
- POS v0.18.1 includes daily operational sales summary and Realtime/polling refresh behavior.
- Core migration 027 scopes private payment-evidence upload/read to the authenticated cashier's own sale and organization; it does not grant payment verification or settlement authority.

## Product-scope correction in this working package

- Removed Brand-owner portal/Auth mapping as a release blocker.
- Clarified `brand_owners` as internal Brand contact/master data and `user_profiles.role='owner'` as an internal BCM role.
- Reframed authorization work as internal owner/admin/supervisor/cashier/staff least-privilege and RLS validation.
- Added the manual event capture / automatic downstream processing operating model.

## Verification on the supplied source baseline

| Check | Result | Scope |
|---|---|---|
| Core `npm test` | PASS — 139 passed, 0 failed | Node source/model/static tests after scope documentation correction |
| POS `npm test` | PASS — 55 passed, 0 failed | Node source tests after revised boundary test |
| Core `npm run verify:migrations` | PASS — 27 ordered migrations, 25 SQL smoke files | Static inventory only |
| Core `npm run audit:sql` | PASS — 0 errors, 0 warnings | 27 migrations, 901 parsed statements, 60/60 tables with RLS; static parser only |
| Core offline proxy typecheck | PASS — 0 diagnostics | Stub-based proxy; not real TypeScript check |
| POS offline proxy typecheck | PASS — 0 diagnostics | Stub-based proxy; not real TypeScript check |
| Real `npm run typecheck` / `npm run build` | BLOCKED | Dependencies absent; no lockfile in either package |

## Not run / not verified

- No package lockfile exists in either app; none was fabricated.
- No live GitHub, Supabase project, Netlify site or remote account was connected.
- No PostgreSQL migration replay or SQL smoke execution occurred.
- No live internal-role RLS matrix, payment/provider concurrency, reconciliation, backup/restore drill, browser/device acceptance, live Realtime verification or physical printer test occurred.
- Migration 026 preflight has not been run against actual outlet data. It intentionally stops if multiple active outlets exist for an organization.

## Release decision

**Full source delivery candidate; NOT production-approved.** Complete dependency, database, security, browser, operational and hardware gates before production migration or release.
