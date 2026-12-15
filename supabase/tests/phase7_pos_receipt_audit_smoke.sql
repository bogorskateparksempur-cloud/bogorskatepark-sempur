-- Run against a disposable migrated Supabase database with an authenticated
-- user carrying sales.operate. These checks inspect structure/grants; role
-- execution and paid/unpaid behavioral cases must be exercised with fixtures.
do $$
begin
  if to_regclass('public.sale_receipt_print_events') is null then
    raise exception 'Missing sale_receipt_print_events';
  end if;
  if not exists(select 1 from pg_proc where proname='record_sale_receipt_print') then
    raise exception 'Missing record_sale_receipt_print RPC';
  end if;
  if has_table_privilege('authenticated','public.sale_receipt_print_events','INSERT')
     or has_table_privilege('authenticated','public.sale_receipt_print_events','UPDATE')
     or has_table_privilege('authenticated','public.sale_receipt_print_events','DELETE') then
    raise exception 'Authenticated users must not mutate receipt audit rows directly';
  end if;
  if not has_function_privilege('authenticated','public.record_sale_receipt_print(uuid,text)','EXECUTE') then
    raise exception 'Authenticated role cannot execute receipt print audit RPC';
  end if;
  if has_function_privilege('anon','public.record_sale_receipt_print(uuid,text)','EXECUTE') then
    raise exception 'Anonymous role must not execute receipt print audit RPC';
  end if;
end $$;
