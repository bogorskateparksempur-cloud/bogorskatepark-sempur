-- Run only after migrations 001-007 on a disposable Supabase project.
-- Structural checks only; runtime authorization and concurrency tests remain required.
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.inventory_exceptions'::regclass) then
    raise exception 'RLS is not enabled on inventory_exceptions';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.brand_compensation_liabilities'::regclass) then
    raise exception 'RLS is not enabled on brand compensation liabilities';
  end if;
  if has_function_privilege('anon','public.create_inventory_exception_case(uuid,text,integer,text,jsonb)','EXECUTE') then
    raise exception 'Anonymous role can open inventory exception cases';
  end if;
  if has_function_privilege('anon','public.resolve_inventory_exception_case(uuid,text,text,jsonb)','EXECUTE') then
    raise exception 'Anonymous role can resolve inventory exception cases';
  end if;
  if has_function_privilege('anon','public.create_brand_return(uuid,uuid,text,text,jsonb,jsonb)','EXECUTE') then
    raise exception 'Anonymous role can issue brand returns';
  end if;
  if not exists (select 1 from pg_trigger where tgname='inventory_exceptions_no_delete' and not tgisinternal) then
    raise exception 'Inventory exception delete protection is missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname='brand_returns_no_delete' and not tgisinternal) then
    raise exception 'Brand return delete protection is missing';
  end if;
end;
$$;
