# BCM Management System v0.7.22 — Development Release Report

## Scope

This increment corrects the internal-only Brand-owner access boundary and promotes POS payment-evidence Storage access into the ordered Core migration chain.

## Changes

- Brand owners are explicitly non-users: no login, portal, invitations, or access to internal BCM transactions, stock, reports, accounting or settlement.
- `brand_owners` remains internal Brand contact/master data; `user_profiles.role='owner'` is an internal BCM organization role.
- Added migration 027 `20261216100000_pos_cashier_payment_evidence_access.sql`. Authenticated users with `sales.operate` can upload/read evidence only for their own cashier sale and organization. This does not grant payment verification, sale finalization, journals, settlement, update or delete access.
- Added SQL smoke test `pos_payment_evidence_access_smoke.sql`.
- Updated migration verifier, staging acceptance runner and regression tests to 27 ordered migrations / 25 SQL smoke files.
- Updated Core and POS documentation to the confirmed business operating model.

## Verification

- Core Node source tests: 139 passed / 0 failed.
- POS Node source tests: 55 passed / 0 failed.
- Core SQL static audit: 0 errors / 0 warnings; 27 migrations, 901 statements, 60/60 public tables with RLS, 96 functions (72 SECURITY DEFINER), 79 policies, 10 views, 103 triggers.
- Migration verifier: PASS — 27 ordered migrations, 25 SQL smoke files.
- Core and POS offline proxy typecheck: 0 diagnostics using stubbed external declarations only.

## Not verified

- `npm ci` fails for both apps with `EUSAGE` because no `package-lock.json` or `npm-shrinkwrap.json` exists. A genuine lockfile could not be generated in the isolated environment; none was fabricated.
- Real TypeScript typecheck and production build fail/block on missing React/Supabase/Vite/JSX dependencies; no successful build is claimed.
- Migration 027 and migrations 001–026 have not been replayed on PostgreSQL/Supabase staging.
- SQL smoke tests have not been executed against a database.
- Internal-role RLS, Storage policy runtime, payment concurrency, financial reconciliation, Realtime, browser/device and printer acceptance remain outstanding.
- No live database, GitHub, Netlify deployment, account, or production data was changed.

## Release decision

**Full source delivery candidate — NOT production-approved.** Apply migrations only to a disposable staging project first and complete all external acceptance gates before production.
