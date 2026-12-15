# Security hygiene repair — 2026-12-15

## Changes

- Added explicit `REVOKE ALL ... FROM PUBLIC, anon` statements for the SECURITY DEFINER trigger functions `audit_row_change`, `handle_new_auth_user`, `enforce_open_cashier_session_for_sale`, and the final `enforce_open_cashier_session_for_cash_payment` definition.
- Kept trigger execution intact: PostgreSQL invokes these functions through their triggers; the application does not call them as RPCs.
- Preserved the existing SalesWorkspace null guard and the locked BCM business rules.

## Source-level verification

- Static SQL audit: 0 errors, 0 warnings.
- Automated tests: 127 passed, 0 failed, 0 skipped.
- Migration bundle: 24 ordered migrations and 23 SQL smoke tests verified.

## Remaining external gates

- This environment could not complete a registry-backed `npm install`; do not treat the Babel override as confirmed until GitHub Actions completes a clean install. No fabricated lockfile is included.
- The static SQL auditor does not execute migrations. Replay all migrations against a disposable PostgreSQL/Supabase staging database before applying them to production.
- RLS role matrix, payment concurrency, reconciliation, browser smoke, and backup/restore drills still require a real staging environment and credentials.
- No production migration or deployment was executed by this repair.
