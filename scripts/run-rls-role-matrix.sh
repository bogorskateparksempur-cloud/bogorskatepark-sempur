#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to staging only}"
: "${BCM_OTHER_ORG_USER_ID:?Existing user UUID in a different organization required}"
[[ "${BCM_STAGING_CONFIRM:-}" == YES ]] || { echo 'Refusing: BCM_STAGING_CONFIRM=YES is required.' >&2; exit 2; }
OWNER_ID="${BCM_OWNER_USER_ID:-}"; ADMIN_ID="${BCM_ADMIN_USER_ID:-}"; SUPERVISOR_ID="${BCM_SUPERVISOR_USER_ID:-}"; CASHIER_ID="${BCM_CASHIER_USER_ID:-}"
for v in "$OWNER_ID" "$ADMIN_ID" "$SUPERVISOR_ID" "$CASHIER_ID"; do [[ -n "$v" ]] || { echo 'All four BCM_*_USER_ID variables are required.' >&2; exit 2; }; done
FIXTURE_OK="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v owner="$OWNER_ID" -v admin="$ADMIN_ID" -v supervisor="$SUPERVISOR_ID" -v cashier="$CASHIER_ID" -f - <<'SQL'
select case when count(distinct organization_id)=1 and count(*)=4 and bool_and(is_active) then 1 else 0 end
from public.user_profiles
where (user_id,role) in ((:'owner'::uuid,'owner'),(:'admin'::uuid,'admin'),(:'supervisor'::uuid,'supervisor'),(:'cashier'::uuid,'cashier'));
SQL
)"
[[ "$FIXTURE_OK" == 1 ]] || { echo 'Role fixtures must be four active users in the same organization with exact expected roles.' >&2; exit 2; }
OTHER_ORG_ID="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v outsider="$BCM_OTHER_ORG_USER_ID" -f - <<'SQL'
select organization_id from public.user_profiles where user_id=:'outsider'::uuid and is_active;
SQL
)"
[[ -n "$OTHER_ORG_ID" ]] || { echo 'Other-organization fixture user is missing or inactive.' >&2; exit 2; }
SAME_ORG="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v outsider_org="$OTHER_ORG_ID" -v owner="$OWNER_ID" -f - <<'SQL'
select case when exists (
  select 1 from public.user_profiles outsider
  join public.user_profiles owner on owner.user_id=:'owner'::uuid
  where outsider.user_id in (select user_id from public.user_profiles where organization_id=:'outsider_org'::uuid)
    and outsider.organization_id=owner.organization_id
) then 1 else 0 end;
SQL
)"
[[ "$SAME_ORG" == 0 ]] || { echo 'Outsider fixture must belong to a different organization from the four role fixtures.' >&2; exit 2; }
for role in owner admin supervisor cashier; do
  var="BCM_${role^^}_USER_ID"
  uid="${!var:-}"
  echo "[RLS] Testing $role"
  python3 scripts/pg-run.py DATABASE_URL -- psql --no-psqlrc -X -v ON_ERROR_STOP=1 -v test_uid="$uid" -v expected_role="$role" -v other_org_uid="$BCM_OTHER_ORG_USER_ID" -v other_org_id="$OTHER_ORG_ID" \
    -f supabase/tests/rls_role_matrix.sql
done
