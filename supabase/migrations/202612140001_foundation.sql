-- BCM Phase 1 foundation. Apply only to a NEW Supabase project after review.
-- Never put service_role keys in the browser or commit secrets.
create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.organizations (name, slug)
values ('Bogor Collective Market', 'bogor-collective-market')
on conflict (slug) do nothing;

create table if not exists public.outlets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  code text not null,
  name text not null,
  address text,
  timezone text not null default 'Asia/Jakarta',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code),
  unique (organization_id, name)
);

insert into public.outlets (organization_id, code, name)
select id, 'MAIN', 'Toko Utama'
from public.organizations where slug = 'bogor-collective-market'
on conflict (organization_id, code) do nothing;

create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  full_name text,
  email text not null,
  role text not null default 'staff' check (role in ('owner','admin','supervisor','cashier','staff')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.system_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  setting_key text not null,
  setting_value jsonb not null default '{}'::jsonb,
  version integer not null default 1 check (version > 0),
  effective_at timestamptz not null default now(),
  reason text,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (organization_id, setting_key, version)
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  table_name text not null,
  record_key text,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_org_created_idx on public.audit_logs (organization_id, created_at desc);
create index if not exists outlets_org_active_idx on public.outlets (organization_id, is_active);

create or replace function public.current_user_org_id()
returns uuid
language sql stable security definer
set search_path = public, pg_temp
as $$
  select organization_id from public.user_profiles
  where user_id = auth.uid() and is_active = true
  limit 1;
$$;

create or replace function public.current_user_role()
returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select role from public.user_profiles
  where user_id = auth.uid() and is_active = true
  limit 1;
$$;

create or replace function public.is_owner()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$ select coalesce(public.current_user_role() = 'owner', false); $$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.audit_row_change()
returns trigger
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  old_json jsonb;
  new_json jsonb;
  org_id uuid;
  row_key text;
begin
  if tg_op = 'INSERT' then
    new_json := to_jsonb(new);
    org_id := nullif(new_json->>'organization_id','')::uuid;
    if org_id is null then org_id := public.current_user_org_id(); end if;
    row_key := coalesce(new_json->>'id', new_json->>'user_id');
  elsif tg_op = 'UPDATE' then
    old_json := to_jsonb(old);
    new_json := to_jsonb(new);
    org_id := coalesce(nullif(new_json->>'organization_id','')::uuid, nullif(old_json->>'organization_id','')::uuid, public.current_user_org_id());
    row_key := coalesce(new_json->>'id', new_json->>'user_id', old_json->>'id', old_json->>'user_id');
  else
    old_json := to_jsonb(old);
    org_id := coalesce(nullif(old_json->>'organization_id','')::uuid, public.current_user_org_id());
    row_key := coalesce(old_json->>'id', old_json->>'user_id');
  end if;

  insert into public.audit_logs (organization_id, actor_user_id, table_name, record_key, action, before_data, after_data)
  values (org_id, auth.uid(), tg_table_name, row_key, tg_op, old_json, new_json);

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- Trigger functions are invoked by PostgreSQL triggers, never exposed as RPCs.
revoke all on function public.audit_row_change() from public, anon;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql security definer
set search_path = public, auth, pg_temp
as $$
declare
  org uuid;
begin
  select id into org from public.organizations where slug = 'bogor-collective-market' limit 1;
  if org is null then raise exception 'BCM organization is not initialized'; end if;
  insert into public.user_profiles (user_id, organization_id, full_name, email, role)
  values (new.id, org, coalesce(new.raw_user_meta_data->>'full_name',''), coalesce(new.email,''), 'staff')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon;

drop trigger if exists on_auth_user_created_bcm on auth.users;
create trigger on_auth_user_created_bcm
after insert on auth.users
for each row execute procedure public.handle_new_auth_user();

drop trigger if exists outlets_touch_updated_at on public.outlets;
create trigger outlets_touch_updated_at before update on public.outlets
for each row execute procedure public.touch_updated_at();
drop trigger if exists profiles_touch_updated_at on public.user_profiles;
create trigger profiles_touch_updated_at before update on public.user_profiles
for each row execute procedure public.touch_updated_at();

drop trigger if exists outlets_audit on public.outlets;
create trigger outlets_audit after insert or update or delete on public.outlets
for each row execute procedure public.audit_row_change();
drop trigger if exists profiles_audit on public.user_profiles;
create trigger profiles_audit after insert or update or delete on public.user_profiles
for each row execute procedure public.audit_row_change();
drop trigger if exists settings_audit on public.system_settings;
create trigger settings_audit after insert or update or delete on public.system_settings
for each row execute procedure public.audit_row_change();

alter table public.organizations enable row level security;
alter table public.outlets enable row level security;
alter table public.user_profiles enable row level security;
alter table public.system_settings enable row level security;
alter table public.audit_logs enable row level security;

-- Organization visibility is limited to authenticated members of that organization.
drop policy if exists org_select_member on public.organizations;
create policy org_select_member on public.organizations for select to authenticated
using (id = public.current_user_org_id());

drop policy if exists outlets_select_member on public.outlets;
create policy outlets_select_member on public.outlets for select to authenticated
using (organization_id = public.current_user_org_id());
drop policy if exists outlets_owner_insert on public.outlets;
create policy outlets_owner_insert on public.outlets for insert to authenticated
with check (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists outlets_owner_update on public.outlets;
create policy outlets_owner_update on public.outlets for update to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner())
with check (organization_id = public.current_user_org_id() and public.is_owner());

-- Users may read their own profile. Owner may read/update members in the same organization.
drop policy if exists profiles_select_self_or_owner on public.user_profiles;
create policy profiles_select_self_or_owner on public.user_profiles for select to authenticated
using (user_id = auth.uid() or (organization_id = public.current_user_org_id() and public.is_owner()));
drop policy if exists profiles_owner_update on public.user_profiles;
create policy profiles_owner_update on public.user_profiles for update to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner())
with check (organization_id = public.current_user_org_id() and public.is_owner());

-- Settings are versioned: client inserts a new version; it never edits a version already used.
drop policy if exists settings_select_member on public.system_settings;
create policy settings_select_member on public.system_settings for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists settings_owner_insert on public.system_settings;
create policy settings_owner_insert on public.system_settings for insert to authenticated
with check (organization_id = public.current_user_org_id() and public.is_owner() and created_by = auth.uid());

-- Audit records are readable by owner only; writes come from database triggers.
drop policy if exists audit_owner_select on public.audit_logs;
create policy audit_owner_select on public.audit_logs for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());

revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
revoke insert, update, delete on public.organizations from anon, authenticated;
revoke insert, update, delete on public.user_profiles from anon, authenticated;
revoke update, delete on public.system_settings from anon, authenticated;
revoke all on public.outlets from anon;
grant select, insert, update on public.outlets to authenticated;
grant select on public.organizations, public.user_profiles, public.system_settings to authenticated;
grant insert on public.system_settings to authenticated;

-- IMPORTANT BOOTSTRAP:
-- After creating the owner's Auth user in Supabase Dashboard, assign the owner role
-- manually from SQL Editor using the exact Auth user UUID:
-- update public.user_profiles set role='owner' where user_id='<AUTH_USER_UUID>';
-- Never allow public self-registration to assign the owner role.
