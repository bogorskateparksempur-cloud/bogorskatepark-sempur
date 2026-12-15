-- Run inside a disposable Supabase database after migration 013.
do $$
begin
  if to_regclass('public.cashier_sessions') is null then raise exception 'cashier_sessions table missing'; end if;
  if not exists(select 1 from pg_indexes where schemaname='public' and indexname='cashier_one_open_session_per_user_outlet') then raise exception 'one-open-session uniqueness guard missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sales_require_open_cashier_session' and not tgisinternal) then raise exception 'sale session trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sale_payments_require_open_cashier_session' and not tgisinternal) then raise exception 'cash payment session trigger missing'; end if;
  if has_function_privilege('anon','public.open_cashier_session(uuid,numeric,text)','EXECUTE') then raise exception 'anonymous can open cashier session'; end if;
  if has_function_privilege('anon','public.close_cashier_session(uuid,numeric,text)','EXECUTE') then raise exception 'anonymous can close cashier session'; end if;
  if not has_function_privilege('authenticated','public.open_cashier_session(uuid,numeric,text)','EXECUTE') then raise exception 'authenticated cannot call open RPC'; end if;
  if not has_function_privilege('authenticated','public.close_cashier_session(uuid,numeric,text)','EXECUTE') then raise exception 'authenticated cannot call close RPC'; end if;
  if (select relrowsecurity from pg_class where oid='public.cashier_sessions'::regclass) is not true then raise exception 'cashier_sessions RLS is disabled'; end if;
end $$;
