# BCM staging acceptance runbook — v0.7.4

This checkpoint adds a guarded, read-only PostgreSQL staging acceptance runner. It does not apply migrations or modify the database.

## Safety requirements

- Use a disposable staging project/database, never production.
- Take and verify a backup before any migration deployment.
- Confirm the project ref, database host, database name and role out of band.
- Apply schema migrations through the normal Supabase CLI workflow so the Supabase migration ledger remains authoritative.
- Do not paste credentials into chat, tickets, shell history or logs.
- The acceptance runner requires `BCM_STAGING_DATABASE_URL` and `BCM_STAGING_CONFIRM=YES`.

## Run source checks

```bash
npm test
npm run verify:migrations
```

## Apply migrations first, then execute structural SQL smoke tests

Apply migrations `001` through `018` using the Supabase CLI's normal migration workflow for the target staging project. Confirm the migration history records all 18 versions. The acceptance runner does not apply migrations; it verifies the Supabase migration ledger and then executes every SQL file in `supabase/tests/` as read-only checks.

Set the connection URL in the shell's secret manager or protected environment. Do not commit it to `.env`, source control or documentation.

```bash
export BCM_STAGING_DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/postgres?sslmode=require'
export BCM_STAGING_CONFIRM=YES
npm run test:staging
```

The runner checks the target database identity and all 18 migration ledger entries before running smoke tests. It stops immediately on the first SQL error. It does not print the connection URL or password, and it does not alter schema or business data.

## What this runner does not prove

The SQL files are primarily catalog, grant and structural smoke tests. A successful run does not replace:

1. JWT-backed RLS tests for owner, admin, supervisor and cashier identities across two organizations and outlets.
2. Cashier ownership, cross-cashier denial, closed-session denial and session-close race tests.
3. Concurrent duplicate idempotency-key and stock contention tests.
4. Cash payment, EDC approval, QRIS/provider callback, unknown-payment reconciliation and refund behavior tests.
5. Exact 85/15 allocation, balanced journal, return/refund correction journal and settlement reconciliation assertions using real fixtures.
6. Backup/restore rehearsal and post-restore reconciliation.
7. Browser, offline reconnect, scanner, receipt, printer and device acceptance.

Do not enable production sales until those gates are separately evidenced and signed off. The runner intentionally does not create synthetic owner accounts or business transactions.
