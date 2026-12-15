-- Run after migrations 001-012 on a disposable Supabase database.
do $$
begin
  if to_regclass('public.brand_settlement_compensation_lines') is null then raise exception 'Missing settlement compensation line snapshots'; end if;
  if to_regclass('public.unresolved_sale_payment_attempts') is null then raise exception 'Missing unresolved payment action view'; end if;
  if to_regprocedure('public.post_compensation_liability_journal()') is null then raise exception 'Missing compensation recognition journal trigger function'; end if;
  if to_regprocedure('public.sync_brand_settlement_compensation(uuid,text)') is null then raise exception 'Missing settlement compensation refresh workflow'; end if;
  if position('compensation_payable' in pg_get_functiondef('public.create_monthly_brand_settlements(date)'::regprocedure))=0 then
    raise exception 'Monthly settlement does not include pending compensation liabilities';
  end if;
  if position('Unassigned pending compensation exists' in pg_get_functiondef('public.mark_brand_settlement_paid(uuid,text,text,date)'::regprocedure))=0 then
    raise exception 'Settlement payment must block unassigned compensation liabilities';
  end if;
  if position('2020' in pg_get_functiondef('public.mark_brand_settlement_paid(uuid,text,text,date)'::regprocedure))=0 then
    raise exception 'Settlement payment does not clear the separate compensation liability account';
  end if;
  if not exists(select 1 from pg_trigger where tgname='brand_compensation_post_journal' and tgrelid='public.brand_compensation_liabilities'::regclass and not tgisinternal) then
    raise exception 'Compensation recognition must create its own journal';
  end if;
  if not exists(select 1 from pg_trigger where tgname='brand_compensation_update_guard' and tgrelid='public.brand_compensation_liabilities'::regclass and not tgisinternal) then
    raise exception 'Compensation liability status changes must be guarded';
  end if;
  if has_table_privilege('authenticated','public.brand_settlement_compensation_lines','INSERT') then
    raise exception 'Clients must not directly insert settlement compensation snapshots';
  end if;
  if has_function_privilege('anon','public.create_monthly_brand_settlements(date)','EXECUTE')
    or has_function_privilege('anon','public.mark_brand_settlement_paid(uuid,text,text,date)','EXECUTE') then
    raise exception 'Anonymous role must not prepare or pay settlements';
  end if;
end $$;
