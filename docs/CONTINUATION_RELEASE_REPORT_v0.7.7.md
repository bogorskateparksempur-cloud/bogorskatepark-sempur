# BCM continuation release report — v0.7.7

## Scope completed

This continuation is a QA safety hardening increment on top of v0.7.6. It does not change business workflows, migrations, or accounting rules.

1. Added `scripts/assert-distinct-postgres-targets.py` to compare normalized PostgreSQL endpoints (hostname, effective port, decoded database name), not raw URL strings. It rejects aliases that target the same database despite different credentials, URL scheme, host casing, or explicit default port.
2. Updated `scripts/backup-restore-drill.sh` to run that endpoint check before any backup/restore work.
3. Strengthened restore-target preflight in both the drill and standalone restore script: the target must have zero non-system base tables across every schema, not merely zero tables in `public`.
4. Added regression tests for same-endpoint URL aliases and cross-schema target contamination.
5. Updated README, runbook and release status; package version is now 0.7.7.

## Verification actually executed

- `npm test`: **74 passed, 0 failed**.
- `npm run verify:migrations`: **18 ordered migrations**, **17 SQL smoke tests**, required test inventory present.
- `bash -n scripts/*.sh`: passed.
- `python3 -m py_compile scripts/*.py`: passed.
- Endpoint guard manual checks: different database endpoints accepted; equivalent endpoint aliases rejected.
- No migration files changed; no database connection attempted; no production or staging data changed.

## Not executed

- `npm run typecheck` / `npm run build`: dependencies are not installed in this runtime and offline package cache is unavailable.
- Supabase migration replay/deploy, RLS role matrix, concurrent PostgreSQL payment calls, financial reconciliation, backup/restore against a real isolated database, deployed browser smoke, and physical cashier device checks: not run because the required Supabase/PostgreSQL tools, staging connection and hardware are unavailable.

## Acceptance status

**Development / staging QA tooling checkpoint only. Not production accepted.** Phase 0–7 production acceptance remains blocked until real staging evidence and physical device sign-off are recorded. The 85% brand / 15% store allocation remains unchanged.
