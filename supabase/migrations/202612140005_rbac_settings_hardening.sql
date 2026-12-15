-- BCM Phase 1.2: permission catalog and immutable, server-versioned settings.
-- Apply only after migrations 001-004 on a disposable Supabase project.

create table if not exists public.permission_catalog (
  permission_key text primary key check (permission_key ~ '^[a-z][a-z0-9_.:-]{2,100}$'),
  description text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.role_permissions (
  role text not null check (role in ('owner','admin','supervisor','cashier','staff')),
  permission_key text not null references public.permission_catalog(permission_key) on delete restrict,
  granted_at timestamptz not null default now(),
  primary key (role, permission_key)
);

insert into public.permission_catalog(permission_key, description) values
 ('workspace.read','Read the management workspace'),
 ('outlets.manage','Create and edit outlets'),
 ('users.manage','Manage staff access and roles'),
 ('catalog.read','Read brands and product catalog'),
 ('catalog.manage','Create and edit brands and product catalog'),
 ('inventory.read','Read inventory and stock movement'),
 ('inventory.receive','Receive and inspect consignment goods'),
 ('inventory.adjust.request','Request inventory corrections'),
 ('inventory.adjust.approve','Approve inventory corrections'),
 ('sales.read','Read sales and transaction history'),
 ('sales.operate','Operate point-of-sale transactions'),
 ('sales.reverse.request','Request sale reversal or customer return'),
 ('sales.reverse.approve','Approve sale reversal or customer return'),
 ('finance.read','Read finance and settlement information'),
 ('finance.expense.request','Submit expense requests'),
 ('finance.expense.approve','Approve expense requests'),
 ('finance.settlement.manage','Prepare and approve brand settlements'),
 ('accounting.close','Close accounting periods'),
 ('settings.manage','Manage versioned business settings'),
 ('audit.read','Read audit history')
on conflict (permission_key) do update set description = excluded.description;

-- Owner receives all catalogued permissions. Other roles receive conservative defaults;
-- module-specific policies/RPCs must still enforce outlet/org scope and approval separation.
insert into public.role_permissions(role, permission_key)
select 'owner', permission_key from public.permission_catalog
on conflict do nothing;

insert into public.role_permissions(role, permission_key) values
 ('admin','workspace.read'),('admin','outlets.manage'),('admin','catalog.read'),('admin','catalog.manage'),
 ('admin','inventory.read'),('admin','inventory.receive'),('admin','inventory.adjust.request'),
 ('admin','sales.read'),('admin','finance.read'),('admin','finance.expense.request'),('admin','settings.manage'),
 ('supervisor','workspace.read'),('supervisor','catalog.read'),('supervisor','inventory.read'),
 ('supervisor','inventory.receive'),('supervisor','inventory.adjust.request'),('supervisor','sales.read'),
 ('supervisor','sales.reverse.request'),('supervisor','finance.read'),('supervisor','finance.expense.request'),
 ('cashier','workspace.read'),('cashier','catalog.read'),('cashier','sales.operate'),('cashier','sales.reverse.request'),
 ('staff','workspace.read'),('staff','catalog.read'),('staff','inventory.read'),('staff','inventory.receive'),('staff','inventory.adjust.request')
on conflict do nothing;

alter table public.permission_catalog enable row level security;
alter table public.role_permissions enable row level security;
revoke all on public.permission_catalog, public.role_permissions from public, anon, authenticated;
grant select on public.permission_catalog, public.role_permissions to authenticated;

drop policy if exists permission_catalog_owner_read on public.permission_catalog;
create policy permission_catalog_owner_read on public.permission_catalog
for select to authenticated using (public.is_owner());
drop policy if exists role_permissions_owner_read on public.role_permissions;
create policy role_permissions_owner_read on public.role_permissions
for select to authenticated using (public.is_owner());

create or replace function public.has_permission(p_permission_key text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    auth.uid() is not null
    and public.current_user_org_id() is not null
    and (
      public.is_owner()
      or exists (
        select 1
          from public.role_permissions rp
         where rp.role = public.current_user_role()
           and rp.permission_key = p_permission_key
      )
    ), false
  );
$$;
revoke all on function public.has_permission(text) from public, anon;
grant execute on function public.has_permission(text) to authenticated;

-- Settings are immutable snapshots. All future writes must use the RPC below.
create or replace function public.prevent_system_setting_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'System setting versions are immutable; create a new version';
end;
$$;
drop trigger if exists system_settings_immutable on public.system_settings;
create trigger system_settings_immutable
before update or delete on public.system_settings
for each row execute function public.prevent_system_setting_mutation();

create or replace function public.create_system_setting_version(
  p_setting_key text,
  p_setting_value jsonb,
  p_effective_at timestamptz,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_next integer;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('settings.manage') then
    raise exception 'Settings management permission required' using errcode = '42501';
  end if;
  if p_setting_key is null or p_setting_key !~ '^[a-z][a-z0-9_.:-]{2,100}$' then
    raise exception 'Invalid setting key';
  end if;
  if p_setting_value is null or jsonb_typeof(p_setting_value) not in ('object','array','string','number','boolean') then
    raise exception 'Setting value must be valid JSON';
  end if;
  if p_effective_at is null then raise exception 'Effective timestamp is required'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 or length(p_reason) > 500 then
    raise exception 'A reason between 5 and 500 characters is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || p_setting_key, 0));
  select coalesce(max(version), 0) + 1 into v_next
    from public.system_settings
   where organization_id = v_org and setting_key = p_setting_key;

  insert into public.system_settings(
    organization_id, setting_key, setting_value, version, effective_at, reason, created_by
  ) values (
    v_org, p_setting_key, p_setting_value, v_next, p_effective_at, btrim(p_reason), auth.uid()
  );
  return v_next;
end;
$$;
revoke all on function public.create_system_setting_version(text,jsonb,timestamptz,text) from public, anon;
grant execute on function public.create_system_setting_version(text,jsonb,timestamptz,text) to authenticated;

-- Remove direct insert so callers cannot choose a version or bypass reason/effective-date validation.
revoke insert, update, delete on public.system_settings from anon, authenticated;
grant select on public.system_settings to authenticated;
