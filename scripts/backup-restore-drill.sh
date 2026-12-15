#!/usr/bin/env bash
set -euo pipefail
: "${BCM_BACKUP_SOURCE_URL:?Set staging source PostgreSQL URL}"
: "${BCM_RESTORE_TARGET_URL:?Set isolated empty restore-target PostgreSQL URL}"
[[ "${BCM_STAGING_CONFIRM:-}" == 'I_CONFIRM_STAGING_BACKUP_RESTORE' ]] || { echo 'Refusing: explicit isolated staging confirmation required.' >&2; exit 2; }
python3 scripts/assert-distinct-postgres-targets.py BCM_BACKUP_SOURCE_URL BCM_RESTORE_TARGET_URL
command -v pg_dump >/dev/null; command -v pg_restore >/dev/null; command -v psql >/dev/null
OUT_DIR="${BCM_BACKUP_DIR:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="$OUT_DIR/bcm-staging-$STAMP.dump"
SRC_SNAPSHOT="$OUT_DIR/bcm-staging-$STAMP.source.json"
DST_SNAPSHOT="$OUT_DIR/bcm-staging-$STAMP.restored.json"
# Ensure the restore target has no application tables before restoring.
TARGET_TABLES="$(python3 scripts/pg-run.py BCM_RESTORE_TARGET_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -c "select count(*) from information_schema.tables where table_type='BASE TABLE' and table_schema not in ('pg_catalog','information_schema') and table_schema not like 'pg_toast%'")"
[[ "$TARGET_TABLES" == 0 ]] || { echo "Restore target is not empty (non-system base tables: $TARGET_TABLES). Use a new disposable target." >&2; exit 2; }
python3 scripts/pg-run.py BCM_BACKUP_SOURCE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -f supabase/tests/financial_reconciliation_snapshot.sql > "$SRC_SNAPSHOT"
python3 scripts/pg-run.py BCM_BACKUP_SOURCE_URL -- pg_dump --format=custom --no-owner --no-acl --file="$DUMP"
pg_restore --list "$DUMP" >/dev/null
sha256sum "$DUMP" > "$DUMP.sha256"
sha256sum --check "$DUMP.sha256"
python3 scripts/pg-run.py BCM_RESTORE_TARGET_URL -- pg_restore --exit-on-error --no-owner --no-acl --dbname=@PGDATABASE@ "$DUMP"
python3 scripts/pg-run.py BCM_RESTORE_TARGET_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -f supabase/tests/financial_reconciliation_snapshot.sql > "$DST_SNAPSHOT"
if ! cmp -s "$SRC_SNAPSHOT" "$DST_SNAPSHOT"; then
  echo 'Restore snapshot differs from source. Do not cut over.' >&2
  diff -u "$SRC_SNAPSHOT" "$DST_SNAPSHOT" || true
  exit 1
fi
printf '[BACKUP/RESTORE] PASS: archive index, SHA-256 and post-restore control snapshot match.\n'
printf 'Dump: %s\n' "$DUMP"
printf 'Keep the dump encrypted and off-host. A snapshot match is not a substitute for auth login and application RLS smoke tests.\n'
