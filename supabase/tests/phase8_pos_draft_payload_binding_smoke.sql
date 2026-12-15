-- Structural acceptance: an existing POS idempotency key must match the exact
-- normalized line payload before the existing sale is replayed.
do $$
declare v_def text;
begin
  select pg_get_functiondef('public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)'::regprocedure) into v_def;
  if v_def is null or v_def not like '%v_requested_lines%' or v_def not like '%v_existing_lines%' then
    raise exception 'POS draft replay payload normalization is missing';
  end if;
  if v_def not like '%v_existing_lines is distinct from v_requested_lines%' then
    raise exception 'POS draft replay does not reject a changed line payload';
  end if;
  if v_def not like '%pg_advisory_xact_lock%' then
    raise exception 'POS draft idempotency key is not serialized';
  end if;
  if v_def not like '%status%''open''%' then
    raise exception 'New POS drafts are not restricted to an open cashier session';
  end if;
  select pg_get_functiondef('public.finalize_paid_sale(uuid)'::regprocedure) into v_def;
  if position('if v_sale.status=''paid'' then' in v_def)=0 or position('perform public.assert_cashier_sale_access(p_sale_id)' in v_def)<position('if v_sale.status=''paid'' then' in v_def) then
    raise exception 'Finalization replay must be checked before open-session authorization';
  end if;
end $$;
