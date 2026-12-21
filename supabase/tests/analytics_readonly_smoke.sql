-- Smoke for migration 032 (read-only inventory and business-intelligence layer).
-- Read-only: it inspects the catalog and calls the functions WITHOUT an authenticated session, which must fail closed.
-- It never inserts, updates, deletes or alters anything. Works on PostgreSQL 15-17.
do $$
declare
  v_expected text[] := array[
    'accounting_general_ledger',
    'analytics_brand_performance',
    'analytics_cash_flow',
    'analytics_category_performance',
    'analytics_inventory_aging',
    'analytics_inventory_kpis',
    'analytics_inventory_position',
    'analytics_outlet_performance',
    'analytics_profit_loss',
    'analytics_sales_summary',
    'analytics_sales_trend',
    'analytics_stock_card'
  ];
  v_found text[];
  v_bad text;
  v_denied boolean;
begin
  -- 1. Exactly the twelve functions exist (no more, no fewer) so a rename or a stray overload is noticed.
  select array_agg(p.proname order by p.proname) into v_found
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and (p.proname like 'analytics\_%' or p.proname = 'accounting_general_ledger');
  if v_found is distinct from v_expected then
    raise exception 'Analytics function set differs: expected %, found %', v_expected, v_found;
  end if;

  -- 2. They only read (STABLE) and they run with the caller's privileges (SECURITY INVOKER), so RLS keeps applying.
  select string_agg(p.proname, ', ' order by p.proname) into v_bad
    from pg_proc p
   where p.proname = any (v_expected) and p.pronamespace = 'public'::regnamespace
     and (p.provolatile <> 's' or p.prosecdef);
  if v_bad is not null then
    raise exception 'Analytics functions must be STABLE and SECURITY INVOKER: %', v_bad;
  end if;

  -- 3. Every function pins its search_path.
  select string_agg(p.proname, ', ' order by p.proname) into v_bad
    from pg_proc p
   where p.proname = any (v_expected) and p.pronamespace = 'public'::regnamespace
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) as c(setting) where c.setting like 'search_path=%');
  if v_bad is not null then
    raise exception 'Analytics functions without a fixed search_path: %', v_bad;
  end if;

  -- 4. Privileges: authenticated may execute; anon and PUBLIC may not.
  select string_agg(p.proname, ', ' order by p.proname) into v_bad
    from pg_proc p
   where p.proname = any (v_expected) and p.pronamespace = 'public'::regnamespace
     and (has_function_privilege('anon', p.oid, 'EXECUTE')
          or has_function_privilege('public', p.oid, 'EXECUTE')
          or not has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if v_bad is not null then
    raise exception 'Analytics function privileges are wrong (anon/PUBLIC must not execute, authenticated must): %', v_bad;
  end if;

  -- 5. Fail closed: without an authenticated user (auth.uid() is null in this session) every function refuses with 42501,
  --    before it reads a single row.
  v_denied := false;
  begin
    perform * from public.analytics_sales_summary(current_date, current_date);
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'analytics_sales_summary must refuse a caller without a session'; end if;

  v_denied := false;
  begin
    perform * from public.analytics_inventory_position();
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'analytics_inventory_position must refuse a caller without a session'; end if;

  v_denied := false;
  begin
    perform * from public.analytics_profit_loss(current_date, current_date);
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'analytics_profit_loss must refuse a caller without a session'; end if;

  v_denied := false;
  begin
    perform * from public.accounting_general_ledger('1010', current_date, current_date);
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'accounting_general_ledger must refuse a caller without a session'; end if;
end $$;
