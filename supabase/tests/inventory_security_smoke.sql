-- Run only after migrations 001-006 on a disposable Supabase project.
-- Structural smoke checks; authenticated RLS and concurrency tests are still required.
do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.goods_receipts'::regclass) then
    raise exception 'RLS is not enabled on goods_receipts';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.stock_ledger'::regclass) then
    raise exception 'RLS is not enabled on stock_ledger';
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.monthly_stocktakes'::regclass and contype='u' and pg_get_constraintdef(oid) like '%organization_id, outlet_id, period_start%') then
    raise exception 'Monthly stocktake uniqueness constraint is missing';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='inspect_goods_receipt_line') then
    raise exception 'Missing inspection RPC';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='approve_monthly_stocktake') then
    raise exception 'Missing owner stocktake approval RPC';
  end if;
  if has_function_privilege('anon','public.create_goods_receipt(uuid,uuid,text,date,text,text,jsonb)','EXECUTE') then
    raise exception 'Anonymous role can create goods receipts';
  end if;
  if has_function_privilege('anon','public.inspect_goods_receipt_line(uuid,integer,integer,text,jsonb,text)','EXECUTE') then
    raise exception 'Anonymous role can inspect goods receipts';
  end if;
  if has_function_privilege('anon','public.approve_monthly_stocktake(uuid,text)','EXECUTE') then
    raise exception 'Anonymous role can approve stocktakes';
  end if;
  if not exists (select 1 from storage.buckets where id='inventory-evidence') then
    raise exception 'Inventory evidence bucket is missing';
  end if;
  if (select public from storage.buckets where id='inventory-evidence') then
    raise exception 'Inventory evidence bucket must remain private';
  end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='inventory_evidence_upload') then
    raise exception 'Inventory evidence upload policy is missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname='stock_ledger_immutable' and not tgisinternal) then
    raise exception 'Stock ledger immutability trigger is missing';
  end if;
end;
$$;
