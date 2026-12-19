-- Read-only structural acceptance for the POS operational sales summary (contract revision 26).
-- Behavioural proof (figures, visibility, day boundaries, reconciled QRIS) lives in tests/integration/operational-summary.test.mjs.
do $$
declare
  v_fn regprocedure := 'public.get_pos_operational_sales_summary(uuid,date)'::regprocedure;
  v_def text;
  v_contract text;
  v_row pg_proc%rowtype;
begin
  select * into v_row from pg_proc where oid = v_fn;
  if not v_row.prosecdef then
    raise exception 'POS operational summary must be SECURITY DEFINER so it can apply the canonical verified-tender rule';
  end if;
  if v_row.provolatile <> 's' then
    raise exception 'POS operational summary must be STABLE (read-only)';
  end if;
  if v_row.proconfig is null or not exists (select 1 from unnest(v_row.proconfig) c where c like 'search_path=%') then
    raise exception 'POS operational summary must pin its search_path';
  end if;
  if has_function_privilege('anon', v_fn, 'execute') then
    raise exception 'anon must not execute the POS operational summary';
  end if;
  if not has_function_privilege('authenticated', v_fn, 'execute') then
    raise exception 'authenticated users must be able to execute the POS operational summary';
  end if;
  if coalesce(v_row.proacl::text, '') like '%,=X/%' or coalesce(v_row.proacl::text, '') like '{=X/%' then
    raise exception 'PUBLIC must not execute the POS operational summary';
  end if;

  v_def := pg_get_functiondef(v_fn);
  if v_def not like '%public.has_permission(''sales.operate'')%' or v_def not like '%auth.uid() is null%' then
    raise exception 'POS operational summary is missing the authenticated sales-operator check';
  end if;
  if v_def not like '%public.sale_verified_tender_totals(%' then
    raise exception 'POS operational summary must use the canonical verified-tender rule (sale_verified_tender_totals)';
  end if;
  if v_def not like '%''Asia/Jakarta''%' then
    raise exception 'POS operational summary must use the Asia/Jakarta business day';
  end if;
  if v_def not like '%public.is_owner()%' or v_def not like '%cashier_user_id = auth.uid()%' or v_def not like '%''admin'', ''supervisor''%' then
    raise exception 'POS operational summary must keep the same visibility as the sales_scoped_read policy';
  end if;
  if v_def not like '%status = ''paid''%' or v_def not like '%payment_state = ''paid''%' then
    raise exception 'POS operational summary must count only finalized paid sales';
  end if;

  select pg_get_functiondef('public.get_pos_integration_contract()'::regprocedure) into v_contract;
  if v_contract not like '%operational_sales_summary_rpc%' or v_contract not like '%get_pos_operational_sales_summary%' then
    raise exception 'POS contract does not advertise the operational summary capability and RPC';
  end if;
end $$;
