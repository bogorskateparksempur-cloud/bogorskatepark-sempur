#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to the isolated restore target}"
: "${BACKUP_FILE:?Set BACKUP_FILE to a verified custom-format dump}"
if [[ "${CONFIRM_RESTORE:-}" != "RESTORE_TO_ISOLATED_TARGET" ]]; then
  echo "Refusing restore. Set CONFIRM_RESTORE=RESTORE_TO_ISOLATED_TARGET explicitly." >&2
  exit 2
fi
if [[ "${ALLOW_PRODUCTION_RESTORE:-}" == "YES" ]]; then
  echo "Production restore is intentionally unsupported by this script. Use the provider's approved recovery procedure." >&2
  exit 2
fi
if [[ ! -f "$BACKUP_FILE" || ! -f "$BACKUP_FILE.sha256" ]]; then
  echo "Backup file or SHA-256 manifest is missing." >&2
  exit 2
fi
sha256sum --check "$BACKUP_FILE.sha256"
pg_restore --list "$BACKUP_FILE" >/dev/null
TARGET_TABLES="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -c "select count(*) from information_schema.tables where table_type='BASE TABLE' and table_schema not in ('pg_catalog','information_schema') and table_schema not like 'pg_toast%'")"
[[ "$TARGET_TABLES" == 0 ]] || { echo "Restore target is not empty (non-system base tables: $TARGET_TABLES). Use a fresh isolated database." >&2; exit 2; }
python3 scripts/pg-run.py DATABASE_URL -- pg_restore --exit-on-error --no-owner --no-acl --dbname=@PGDATABASE@ "$BACKUP_FILE"
printf 'Isolated restore command completed. Run post-restore integrity checks and application smoke tests before cutover.\n'
