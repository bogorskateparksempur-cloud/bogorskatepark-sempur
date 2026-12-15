#!/usr/bin/env bash
set -euo pipefail
: "${BCM_STAGING_DATABASE_URL:?Set BCM_STAGING_DATABASE_URL to a non-production staging PostgreSQL connection string}"
[[ "${BCM_STAGING_CONFIRM:-}" == 'YES' ]] || { echo 'Refusing backup: set BCM_STAGING_CONFIRM=YES only after independently verifying this is staging.' >&2; exit 2; }
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/bcm-staging-${STAMP}.dump"
python3 scripts/pg-run.py BCM_STAGING_DATABASE_URL -- pg_dump --format=custom --no-owner --no-acl --file="$OUT"
pg_restore --list "$OUT" >/dev/null
sha256sum "$OUT" > "$OUT.sha256"
printf 'Staging backup created and archive index verified: %s\n' "$OUT"
printf 'Store this artifact encrypted and off-host; do not commit it to source control.\n'
