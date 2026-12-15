-- RUN ONCE in Supabase SQL Editor as the project administrator (postgres role).
-- First create the intended owner account in Supabase Authentication.
-- Replace the email below with that exact account. Never expose this operation publicly.
do $$
declare
  v_owner_email text := 'REPLACE-WITH-OWNER-EMAIL';
  v_org_id uuid;
  v_user_id uuid;
  v_owner_count bigint;
begin
  if v_owner_email = 'REPLACE-WITH-OWNER-EMAIL' or position('@' in v_owner_email)=0 then
    raise exception 'Set the exact owner email before running this bootstrap';
  end if;
  select id into v_org_id from public.organizations where slug='bogor-collective-market';
  if v_org_id is null then raise exception 'BCM organization is missing'; end if;
  select count(*) into v_owner_count from public.user_profiles where organization_id=v_org_id and role='owner';
  if v_owner_count > 0 then raise exception 'An owner already exists; bootstrap is one-time only'; end if;
  select id into v_user_id from auth.users where lower(email)=lower(v_owner_email);
  if v_user_id is null then raise exception 'Create the exact Auth user first'; end if;
  update public.user_profiles
     set role='owner', is_active=true
   where user_id=v_user_id and organization_id=v_org_id;
  if not found then raise exception 'User profile was not provisioned by the auth trigger'; end if;
end $$;

-- Verify the result. Expect exactly one row with role=owner.
select p.user_id,p.email,p.role,p.is_active,o.name as organization
from public.user_profiles p join public.organizations o on o.id=p.organization_id
where lower(p.email)=lower('REPLACE-WITH-OWNER-EMAIL');
