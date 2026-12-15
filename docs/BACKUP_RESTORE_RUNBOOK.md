# BCM database backup and restore runbook

## Requirements

- PostgreSQL client tools (`pg_dump`, `pg_restore`, `sha256sum`).
- A non-production staging connection string supplied through `BCM_STAGING_DATABASE_URL`; never commit it.
- Explicit confirmation `BCM_STAGING_CONFIRM=YES` after independently verifying the target project is staging.
- Backup destination outside the application host and outside the repository.
- Encrypt backup artifacts at rest using the organization's approved key-management process.

## Create a backup

```bash
export BCM_STAGING_DATABASE_URL='postgresql://...staging...'
export BCM_STAGING_CONFIRM='YES'
BACKUP_DIR=/secure/off-host-staging ./scripts/backup-db.sh
```

The script writes a custom-format dump, validates that `pg_restore --list` can read it, and writes a SHA-256 manifest. Copy the dump and manifest to encrypted off-host storage. Restrict access because the dump contains business and personal data.

## Restore drill (isolated target only)

```bash
export DATABASE_URL='postgresql://...isolated-restore-target...'
export BACKUP_FILE='/secure/off-host-staging/bcm-YYYYMMDDTHHMMSSZ.dump'
export CONFIRM_RESTORE='RESTORE_TO_ISOLATED_TARGET'
./scripts/restore-db.sh
```

By default the script restores into a fresh isolated target and does not drop existing objects. The repository restore script refuses non-empty targets and intentionally does not support production restore. Use the provider-approved recovery procedure for production.

## Post-restore checks

1. Confirm expected schemas, tables, indexes, policies, functions and migration history.
2. Run `supabase/tests/*.sql` using role-specific test identities.
3. Compare row counts and key financial control totals with the backup source.
4. Verify journal debit equals credit and stock ledger totals reconcile.
5. Sign in as owner, admin, supervisor and cashier; test allowed and denied access.
6. Run a no-money end-to-end transaction and a return/refund flow using disposable test data.
7. Record restore duration, data-loss window, discrepancies and approver.

## Operational policy

- Schedule backups based on the business recovery-point objective; this repository does not assume a specific retention period.
- Keep at least one encrypted off-host copy and periodically test restore, not just backup creation.
- Never paste service-role keys or database passwords into client-side environment variables.
- A successful `pg_dump` is not proof that restore works; the restore drill is mandatory before production acceptance.

## Supabase managed-project limitation

The repository `backup-restore-drill.sh` is a full PostgreSQL custom-dump rehearsal for a compatible isolated PostgreSQL clone that can recreate the dumped schemas. It is **not** a command to restore a hosted Supabase dump into another managed Supabase project's pre-created `auth`/`storage` schemas. For hosted Supabase, create/restore the target using Supabase's supported project backup/PITR workflow, then run the financial snapshot, four-role RLS matrix, and application sign-in checks against that restored project. Do not run generic `pg_restore` against a managed Supabase database unless the provider's documented restore procedure explicitly calls for it.
