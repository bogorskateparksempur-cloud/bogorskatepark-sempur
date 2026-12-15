-- Run after migrations 001-018 on a disposable PostgreSQL/Supabase database.
-- Structural/grant checks only; execute the role matrix with real fixture users separately.
do $$
declare
  v_payment text;
  v_finalize text;
  v_journal text;
  v_helper text;
begin
  if to_regprocedure('public.assert_cashier_sale_access(uuid)') is null then
    raise exception 'Missing cashier sale access assertion';
  end if;
  select pg_get_functiondef('public.assert_cashier_sale_access(uuid)'::regprocedure) into v_helper;
  if position('cashier_user_id' in v_helper)=0 or position('status=''open''' in v_helper)=0
     or position('public.has_permission(''sales.operate'')' in v_helper)=0 then
    raise exception 'Cashier sale access assertion must enforce permission, ownership and open session';
  end if;

  select pg_get_functiondef('public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text)'::regprocedure) into v_payment;
  select pg_get_functiondef('public.finalize_paid_sale(uuid)'::regprocedure) into v_finalize;
  select pg_get_functiondef('public.post_paid_sale_journal(uuid)'::regprocedure) into v_journal;
  if position('public.assert_cashier_sale_access(p_sale_id)' in v_payment)=0
     or position('public.assert_cashier_sale_access(p_sale_id)' in v_finalize)=0
     or position('public.assert_cashier_sale_access(p_sale_id)' in v_journal)=0 then
    raise exception 'Payment, finalization and journal RPCs must assert cashier sale access';
  end if;
  if position('not public.is_owner()' in v_payment)=0
     or position('Non-cash payments require owner-controlled trusted reconciliation' in v_payment)=0 then
    raise exception 'Non-cash paid state must remain owner-controlled';
  end if;
  if has_function_privilege('anon','public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text)','EXECUTE')
     or has_function_privilege('anon','public.finalize_paid_sale(uuid)','EXECUTE')
     or has_function_privilege('anon','public.post_paid_sale_journal(uuid)','EXECUTE') then
    raise exception 'Anonymous users must not execute cashier checkout RPCs';
  end if;
  if has_function_privilege('authenticated','public.assert_cashier_sale_access(uuid)','EXECUTE') then
    raise exception 'Access assertion must not be directly callable by authenticated clients';
  end if;
end $$;
