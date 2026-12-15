#!/usr/bin/env bash
set -euo pipefail
command -v supabase >/dev/null || { echo 'Supabase CLI is required.' >&2; exit 2; }
command -v psql >/dev/null || { echo 'psql is required.' >&2; exit 2; }
[[ "${BCM_LOCAL_RESET_CONFIRM:-}" == 'RESET_LOCAL_BCM_DATABASE' ]] || { echo 'This destroys the local Supabase database. Set BCM_LOCAL_RESET_CONFIRM=RESET_LOCAL_BCM_DATABASE.' >&2; exit 2; }
supabase start
supabase db reset --local
supabase migration list --local
for file in supabase/tests/*.sql; do
  [[ "$file" == *rls_role_matrix.sql || "$file" == *financial_reconciliation_readonly.sql || "$file" == *financial_reconciliation_snapshot.sql ]] && continue
  psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -X --no-psqlrc -v ON_ERROR_STOP=1 -f "$file"
done
printf '\nLOCAL MIGRATION REPLAY PASS. This does not replace staging JWT role, fixture, provider or device acceptance.\n'
