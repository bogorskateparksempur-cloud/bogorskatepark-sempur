-- Structural acceptance: the versioned handshake must fail closed on wrong roles
-- and publish the locked business allocation plus required integration capabilities.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.get_pos_integration_contract()'::regprocedure) into v_def;
  if v_def is null or v_def not like '%public.has_permission(''sales.operate'')%' then
    raise exception 'POS contract handshake is missing authenticated sales permission checks';
  end if;
  if v_def not like '%contract_id%''bcm.pos''%' or v_def not like '%contract_version%1%' then
    raise exception 'POS contract identity/version is missing';
  end if;
  if v_def not like '%schema_revision%25%' or v_def not like '%minimum_schema_revision%25%' then
    raise exception 'POS contract schema floor is not at revision 25';
  end if;
  if v_def not like '%brand_share_percent%85%' or v_def not like '%store_share_percent%15%' then
    raise exception 'POS contract does not publish the immutable 85:15 allocation';
  end if;
  if v_def not like '%offline_payment_allowed%false%' or v_def not like '%offline_stock_mutation_allowed%false%' then
    raise exception 'POS contract does not prohibit offline payment/stock posting';
  end if;
  if v_def not like '%read_models%' or v_def not like '%product_variants%' or v_def not like '%payment_tenders%' then
    raise exception 'POS contract does not publish required read-model columns and enums';
  end if;
end $$;
