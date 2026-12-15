# BCM v0.7.6 — staging, RLS, concurrency, reconciliation, backup/restore and browser acceptance

This bundle adds executable acceptance tooling. It does not claim that external staging or physical hardware has been tested from the build environment. Never point destructive workflows at production.

## 1. Migration replay and staging deploy

Prerequisites: Supabase CLI, Docker for local replay, PostgreSQL client tools, and a disposable Supabase staging project.

Local full replay (destructive to the local Supabase DB only):

```bash
BCM_LOCAL_RESET_CONFIRM=RESET_LOCAL_BCM_DATABASE ./scripts/test-migration-replay-local.sh
```

Staging deployment is explicitly gated by a verified off-host backup and independent project-ref confirmation. Keep all credentials in a secret manager, never in chat or `.env` committed to source control:

```bash
export SUPABASE_ACCESS_TOKEN='from-secret-manager'
# `supabase link` will prompt interactively for the database password; do not pass it as a command-line argument.
export SUPABASE_PROJECT_REF='staging-project-ref'
export BCM_STAGING_PROJECT_REF='independently-verified-same-staging-ref'
export BCM_STAGING_CONFIRM='I_CONFIRM_THIS_IS_STAGING'
export BCM_STAGING_BACKUP_VERIFIED='YES'
./scripts/deploy-staging.sh                 # link + migration list + dry run only
APPLY_MIGRATIONS_TO_STAGING=YES ./scripts/deploy-staging.sh
```

The apply step runs `supabase db push --linked`; inspect the dry-run output before applying. Verify `supabase migration list --linked` shows all 18 migration versions.

## 2. RLS four-role matrix

Create four disposable auth users in the same test organization, then assign `user_profiles.role` values owner/admin/supervisor/cashier using the approved admin process. Supply only UUIDs, not passwords:

```bash
export DATABASE_URL='staging-postgres-url-from-secret-manager'
export BCM_STAGING_CONFIRM=YES
export BCM_OWNER_USER_ID='...'
export BCM_ADMIN_USER_ID='...'
export BCM_SUPERVISOR_USER_ID='...'
export BCM_CASHIER_USER_ID='...'
./scripts/run-rls-role-matrix.sh
```

The runner first verifies that the fifth active outsider fixture belongs to a different organization from the four role fixtures. The test then sets authenticated JWT claims in each transaction and checks organization/outlet visibility, cross-organization denial, profile visibility, permission catalog access, and expected permission grants. It rolls back and does not mutate business data. This is not a complete policy test for every table; add second-organization fixtures for tenant-isolation acceptance before production.

## 3. Concurrent idempotency

Prepare a disposable `pending_payment` sale owned by the test cashier with an open cashier session. Use a unique payment idempotency key. The test runs two concurrent `record_sale_payment` calls under the cashier JWT and requires both to return the same payment UUID with exactly one payment row.

```bash
export BCM_CASHIER_USER_ID='...'
export BCM_TEST_PENDING_SALE_ID='...'
export BCM_TEST_PAYMENT_IDEMPOTENCY_KEY='bcm-concurrency-test-unique-001'
export BCM_TEST_PAYMENT_AMOUNT='1.00'
# Amount must be strictly greater than zero; 0 and 0.00 are rejected before DB access.
./scripts/run-concurrency-idempotency.sh
```

This leaves one `pending` payment on the disposable fixture sale. Never use a real customer transaction. It does not finalize the sale or post stock/journal entries.

## 4. Financial and inventory reconciliation

Run the read-only reconciliation on staging:

```bash
npm run test:reconciliation:staging
```

It checks paid sale tender totals, sale journals and journal lines, the 85/15 allocation snapshot, sale stock consumption, return journals, refund payout amounts, settlement journals/evidence, provider-fee journals, and return restock allocations. A zero-sales staging DB emits a warning: passing empty data is not evidence of a completed transaction lifecycle. Create approved disposable fixtures and repeat before sign-off.

## 5. Backup and restore rehearsal

Use a fresh isolated restore target with no application tables. This full custom-format dump can contain auth and business data; encrypt it and restrict access. Restore-target emptiness checks include all non-system schemas, not only `public`. The standalone backup script is staging-only and requires `BCM_STAGING_DATABASE_URL` plus `BCM_STAGING_CONFIRM=YES`; it no longer accepts a generic `DATABASE_URL` that could accidentally point at production.

```bash
export BCM_BACKUP_SOURCE_URL='staging-source-url-from-secret-manager'
export BCM_RESTORE_TARGET_URL='new-isolated-restore-target-url-from-secret-manager'
export BCM_STAGING_CONFIRM='I_CONFIRM_STAGING_BACKUP_RESTORE'
./scripts/backup-restore-drill.sh
```

The drill verifies the dump archive index and SHA-256, rejects source/target URLs that resolve to the same host/port/database even if credentials or URL spelling differ, requires zero non-system base tables across all schemas on the isolated target, restores to the empty compatible PostgreSQL clone, and compares a control snapshot. This generic `pg_restore` path is not a hosted Supabase project restore: for managed Supabase use the provider-supported backup/PITR restore workflow to a new project, then run the snapshot, RLS and sign-in checks. Never aim this generic restore script at a hosted Supabase target unless the provider procedure explicitly supports it. A snapshot match alone is not a full restore acceptance.

## 6. Browser and cashier device acceptance

Build and deploy the web app to staging, then run the Playwright smoke test from a machine with Python Playwright and Chromium installed:

```bash
export BCM_BROWSER_BASE_URL='https://staging-web-url'
export CHROMIUM_EXECUTABLE_PATH='/usr/bin/chromium' # if using system Chromium
# Optional: disposable cashier test credentials for authenticated POS navigation only.
export BCM_QA_CASHIER_EMAIL='qa-cashier@example.invalid'
export BCM_QA_CASHIER_PASSWORD='from-secret-manager'
python scripts/browser-smoke.py
```

The script checks login rendering, uncaught browser exceptions, and horizontal overflow at mobile/tablet/desktop widths. With disposable cashier credentials it also opens the POS workspace; it deliberately does not submit sales or payments.

Physical cashier acceptance must be signed off on the actual supported devices:

- USB/Bluetooth keyboard-wedge scanner: scan known SKU, unknown SKU, rapid consecutive scans, quantity updates, focus loss/recovery.
- Receipt printer: correct paper width, margins, Indonesian currency, long SKU/name wrapping, reprint reason/audit.
- Cash drawer: open only after a confirmed cash-paid transaction if a drawer integration exists; never infer success from browser print.
- Touchscreen/tablet: buttons, numeric input, modal scrolling, landscape/portrait, network loss/reconnect.
- Offline: draft remains visibly uncommitted; reconnect conflict is explicit; no local stock decrement or paid receipt.
- Verify no accidental duplicate sale, payment, stock movement, journal or refund after retries.

Record device make/model, OS/browser version, scanner/printer model, test operator, timestamp, evidence and pass/fail. Hardware cannot be certified by headless browser tests.

## Acceptance rule

Do not mark Phase 0–7 production accepted until migration replay, RLS, concurrency, non-empty financial reconciliation, backup/restore, browser, and physical cashier tests all have captured passing evidence. Preserve the 85% brand / 15% store split. Keep live production transactions disabled until sign-off.
