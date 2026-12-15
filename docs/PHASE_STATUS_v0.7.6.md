# BCM Phase status — v0.7.6

## Delivered in this checkpoint

- Supabase CLI project configuration and local migration replay script.
- Staging deploy workflow with project-ref equality, explicit staging confirmation, verified-backup gate, dry-run preview and separate apply flag.
- Parameterized authenticated-JWT RLS matrix for owner/admin/supervisor/cashier plus a fifth user from a different organization.
- Two-session concurrent payment-idempotency test against the canonical `record_sale_payment` RPC, using a disposable pending sale.
- Read-only financial/inventory reconciliation covering paid tenders, sale journals, journal lines, 85/15 allocation, stock consumption, returns, refund payouts, settlement and provider-fee adjustments.
- Backup/restore drill with archive index, SHA-256 and post-restore control snapshot comparison; managed Supabase restore limitations are documented.
- Playwright browser smoke for login shell, cashier POS navigation (optional disposable account), uncaught page errors and responsive overflow.
- Physical scanner/printer/touchscreen/offline acceptance checklist.

## Source-level verification

- Automated Node tests: 72 passed, 0 failed.
- Migration inventory: 18 ordered SQL migrations.
- SQL inventory: 17 files; parameterized RLS and snapshot files are deliberately excluded from the generic read-only smoke runner and invoked by dedicated workflows.
- Bash scripts: syntax check passed.
- Python browser test: bytecode/syntax check passed.
- ZIP integrity: verified at packaging time.

## External acceptance still blocked

This environment has no Supabase CLI, PostgreSQL client tools (`psql`, `pg_dump`, `pg_restore`), Docker, Vite installation, staging project URL, credentials, test user fixtures, browser deployment URL or physical cashier hardware. Dependency installation timed out. Therefore none of the following is claimed as executed: real migration replay/push, JWT RLS run, concurrent database transaction run, financial reconciliation against real data, backup/restore drill, deployed browser run, or physical scanner/printer test.

**Status: acceptance automation delivered; production acceptance remains BLOCKED pending execution in the user's disposable staging environment and physical device evidence.** No production database was modified. The 85% brand / 15% store rule remains unchanged.


## v0.7.6 local QA guardrail hardening

- RLS runner now rejects a fifth outsider fixture if it belongs to the same organization as the four role fixtures; this closes a false-positive fixture configuration.
- Concurrent payment test rejects zero-valued amounts before opening database connections.
- Standalone backup helper is explicitly staging-only and requires a staging confirmation flag; it no longer accepts an ambiguously named generic `DATABASE_URL`.
- Runbook updated to match the safer environment contract.
- Automated source tests: 72 passed, 0 failed; migration inventory: 18 ordered migrations and 17 SQL smoke tests.
- PostgreSQL/Supabase staging, deployed browser, restore drill and physical-device acceptance remain unexecuted because the required staging connection and tools are unavailable.

**Status remains development/staging-preparation only; not production accepted.**
