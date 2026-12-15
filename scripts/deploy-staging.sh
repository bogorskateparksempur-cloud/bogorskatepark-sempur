#!/usr/bin/env bash
set -euo pipefail
: "${SUPABASE_ACCESS_TOKEN:?Set SUPABASE_ACCESS_TOKEN in a protected secret environment}"
: "${SUPABASE_PROJECT_REF:?Set SUPABASE_PROJECT_REF to the staging project ref}"
: "${BCM_STAGING_PROJECT_REF:?Set BCM_STAGING_PROJECT_REF to the independently verified staging project ref}"
[[ "$SUPABASE_PROJECT_REF" == "$BCM_STAGING_PROJECT_REF" ]] || { echo 'Refusing: linked project does not match the independently confirmed staging project.' >&2; exit 2; }
[[ "${BCM_STAGING_CONFIRM:-}" == 'I_CONFIRM_THIS_IS_STAGING' ]] || { echo 'Refusing: explicit staging confirmation is required.' >&2; exit 2; }
[[ "${BCM_STAGING_BACKUP_VERIFIED:-}" == 'YES' ]] || { echo 'Refusing: take and verify an off-host backup before migrations.' >&2; exit 2; }
command -v supabase >/dev/null || { echo 'Supabase CLI is required.' >&2; exit 2; }
# Link and preview first. No schema changes occur until the explicit apply flag is set.
supabase link --project-ref "$SUPABASE_PROJECT_REF"
# Enter the staging DB password only at the CLI prompt; do not pass it as a process argument.
supabase migration list --linked
supabase db push --linked --dry-run
[[ "${APPLY_MIGRATIONS_TO_STAGING:-}" == 'YES' ]] || { echo 'Dry-run complete. Set APPLY_MIGRATIONS_TO_STAGING=YES to apply the reviewed migration bundle.'; exit 0; }
supabase db push --linked
supabase migration list --linked
printf '\nMigration push completed. Run the role matrix, concurrency, financial reconciliation and backup/restore drill before acceptance.\n'
