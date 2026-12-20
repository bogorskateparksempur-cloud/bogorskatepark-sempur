-- Smoke for migrations 029, 030 and 031 (API-role privilege hardening and least privilege).
-- Read-only: it only inspects privileges and catalog entries; it never executes TRUNCATE, DELETE or any DDL.
-- Works on PostgreSQL 15-17 (the MAINTAIN privilege exists only on 17+).
do $$
declare
  v_privs text[] := array['TRUNCATE', 'TRIGGER', 'REFERENCES'];
  v_hr text[] := array['employees', 'employee_compensation', 'employee_attendance', 'employee_leave_requests',
                       'payroll_periods', 'payroll_runs', 'payroll_items'];
  v_bad text;
begin
  if current_setting('server_version_num')::int >= 170000 then
    v_privs := v_privs || 'MAINTAIN';
  end if;

  -- 1. Existing tables, partitioned tables, views, materialized views and foreign tables of schema public.
  select string_agg(r.rolname || ':' || c.relname || ':' || p.priv, ', ' order by c.relname, r.rolname, p.priv) into v_bad
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
   cross join (values ('anon'), ('authenticated')) as r(rolname)
   cross join unnest(v_privs) as p(priv)
   where has_table_privilege(r.rolname, c.oid, p.priv);
  if v_bad is not null then
    raise exception 'API roles still hold dangerous table privileges: %', v_bad;
  end if;

  -- 2. Default privileges: relations created later by role postgres (migrations) must not inherit them either.
  select string_agg(coalesce(n.nspname, '(global)') || ':' || pg_get_userbyid(e.grantee) || ':' || e.privilege_type, ', ') into v_bad
    from pg_default_acl d
    left join pg_namespace n on n.oid = d.defaclnamespace
   cross join lateral aclexplode(d.defaclacl) as e
   where d.defaclobjtype = 'r'
     and pg_get_userbyid(d.defaclrole) = 'postgres'
     and (d.defaclnamespace = 0 or n.nspname = 'public')
     and e.grantee <> 0
     and pg_get_userbyid(e.grantee) in ('anon', 'authenticated')
     and e.privilege_type = any (v_privs);
  if v_bad is not null then
    raise exception 'Default privileges of role postgres still grant dangerous privileges to API roles: %', v_bad;
  end if;

  -- 3. HR/payroll history must not be deletable through the API, and the anonymous role must see none of it.
  select string_agg(r.rolname || ':' || t.name, ', ' order by t.name, r.rolname) into v_bad
    from unnest(v_hr) as t(name)
   cross join (values ('anon'), ('authenticated')) as r(rolname)
   where has_table_privilege(r.rolname, ('public.' || t.name)::regclass, 'DELETE');
  if v_bad is not null then
    raise exception 'HR/payroll history tables are still deletable through the API: %', v_bad;
  end if;

  select string_agg(t.name || ':' || p.priv, ', ' order by t.name, p.priv) into v_bad
    from unnest(v_hr) as t(name)
   cross join (values ('SELECT'), ('INSERT'), ('UPDATE')) as p(priv)
   where has_table_privilege('anon', ('public.' || t.name)::regclass, p.priv);
  if v_bad is not null then
    raise exception 'The anonymous role can reach HR/payroll tables: %', v_bad;
  end if;

  -- 4. Regression guard: the revokes must not take away what the application needs. The HR workspace reads and
  --    writes these tables directly (select/insert/update/upsert); login and the catalogue read the two below.
  select string_agg(t.name || ':' || p.priv, ', ' order by t.name, p.priv) into v_bad
    from unnest(v_hr) as t(name)
   cross join (values ('SELECT'), ('INSERT'), ('UPDATE')) as p(priv)
   where not has_table_privilege('authenticated', ('public.' || t.name)::regclass, p.priv);
  if v_bad is not null then
    raise exception 'authenticated lost privileges the HR workspace needs: %', v_bad;
  end if;

  if not has_table_privilege('authenticated', 'public.user_profiles'::regclass, 'SELECT')
     or not has_table_privilege('authenticated', 'public.products'::regclass, 'SELECT') then
    raise exception 'authenticated lost SELECT on user_profiles or products';
  end if;

  -- 5. (migration 031) The anonymous role holds nothing on any public relation, not even a column privilege.
  select string_agg(c.relname, ', ' order by c.relname) into v_bad
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
   where exists (select 1 from unnest(v_privs || array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p(priv)
                  where has_table_privilege('anon', c.oid, p.priv))
      or has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES');
  if v_bad is not null then
    raise exception 'The anonymous role still holds privileges on: %', v_bad;
  end if;

  -- 6. (migration 031) Signed-in users never DELETE through the API, and views are read-only for them.
  select string_agg(c.relname || ':' || p.priv, ', ' order by c.relname, p.priv) into v_bad
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
   cross join (values ('DELETE', false), ('INSERT', true), ('UPDATE', true)) as p(priv, views_only)
   where has_table_privilege('authenticated', c.oid, p.priv)
     and (not p.views_only or c.relkind in ('v', 'm', 'f'));
  if v_bad is not null then
    raise exception 'authenticated holds write privileges it must not have (DELETE anywhere, INSERT/UPDATE on views): %', v_bad;
  end if;

  -- 7. (migration 031) Default privileges hand nothing to the API roles (and no schema-level EXECUTE grant to PUBLIC):
  --    every GRANT in a migration must be explicit.
  select string_agg(d.defaclobjtype::text || ':' || case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end
                    || ':' || e.privilege_type, ', ' order by d.defaclobjtype, e.privilege_type) into v_bad
    from pg_default_acl d
    left join pg_namespace n on n.oid = d.defaclnamespace
   cross join lateral aclexplode(d.defaclacl) as e
   where pg_get_userbyid(d.defaclrole) = 'postgres'
     and (d.defaclnamespace = 0 or n.nspname = 'public')
     and d.defaclobjtype in ('r', 'S', 'f')
     and ((e.grantee <> 0 and pg_get_userbyid(e.grantee) in ('anon', 'authenticated'))
          or (e.grantee = 0 and d.defaclobjtype = 'f'));
  if v_bad is not null then
    raise exception 'Default privileges of role postgres still hand privileges to the API roles or PUBLIC: %', v_bad;
  end if;

  -- 8. (migration 031) Regression guard for what the applications really need: CORE writes the master-data tables
  --    directly, reads every view, and marks notifications read through a column-level UPDATE.
  select string_agg(t.name || ':' || p.priv, ', ' order by t.name, p.priv) into v_bad
    from unnest(array['brands', 'brand_owners', 'brand_contracts', 'brand_settlement_accounts', 'outlets']) as t(name)
   cross join (values ('INSERT'), ('UPDATE')) as p(priv)
   where not has_table_privilege('authenticated', ('public.' || t.name)::regclass, p.priv);
  if v_bad is not null then
    raise exception 'authenticated lost write privileges on master-data tables: %', v_bad;
  end if;

  select string_agg(t.name, ', ' order by t.name) into v_bad
    from unnest(array['accounting_balance_sheet', 'accounting_cash_movements', 'accounting_profit_loss',
                      'accounting_trial_balance', 'consignment_expiry_alerts', 'inventory_balances',
                      'sellable_inventory_balances', 'unresolved_sale_payment_attempts', 'variant_active_prices']) as t(name)
   where not has_table_privilege('authenticated', ('public.' || t.name)::regclass, 'SELECT');
  if v_bad is not null then
    raise exception 'authenticated lost SELECT on views: %', v_bad;
  end if;

  if not has_column_privilege('authenticated', 'public.operational_notifications'::regclass, 'read_at', 'UPDATE') then
    raise exception 'authenticated lost UPDATE(read_at) on operational_notifications';
  end if;
end $$;
