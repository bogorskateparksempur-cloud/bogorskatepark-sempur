# BCM Phase status — v0.7.7

## Delivered in this checkpoint

- Hardened backup/restore source-target separation: URL aliases that resolve to the same PostgreSQL host, port and database are rejected even when credentials, URL scheme, host casing or explicit default port differ.
- Restore-target preflight now checks for non-system base tables across every schema, rather than checking only `public`; this prevents restoring into a database that contains application tables under another schema.
- Added automated regression tests for both protections and updated the staging acceptance runbook.
- Existing migrations, application modules, POS/payment flow and locked 85% brand / 15% store allocation are unchanged.

## Verification

- Automated test suite: run for this checkpoint; see release report for exact result.
- Migration inventory: run for this checkpoint; no migration files were changed.
- Shell/Python syntax: run for this checkpoint.

## Acceptance status

No live database connection, staging credentials, PostgreSQL client tools, Supabase CLI, deployed browser URL or physical cashier hardware are available in this execution context. This checkpoint does not claim database restore, RLS, concurrency, migration replay, or production acceptance.

**Status: QA tooling hardening only; production acceptance remains blocked pending isolated staging execution.**
