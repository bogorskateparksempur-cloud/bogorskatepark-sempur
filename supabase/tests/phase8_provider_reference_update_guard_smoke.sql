-- Structural acceptance: provider-reference uniqueness must protect UPDATE as well as INSERT.
do $$
declare v_payment_trigger text; v_reconciliation_trigger text;
begin
  select pg_get_triggerdef(t.oid) into v_payment_trigger
    from pg_trigger t
   where t.tgrelid='public.sale_payments'::regclass
     and t.tgname='sale_payments_cross_table_provider_reference_guard'
     and not t.tgisinternal;
  select pg_get_triggerdef(t.oid) into v_reconciliation_trigger
    from pg_trigger t
   where t.tgrelid='public.sale_payment_reconciliations'::regclass
     and t.tgname='sale_payment_reconciliations_cross_table_provider_reference_guard'
     and not t.tgisinternal;
  if v_payment_trigger is null or position('UPDATE' in upper(v_payment_trigger))=0 then
    raise exception 'sale_payments cross-table provider guard does not protect UPDATE';
  end if;
  if v_reconciliation_trigger is null or position('UPDATE' in upper(v_reconciliation_trigger))=0 then
    raise exception 'sale_payment_reconciliations cross-table provider guard does not protect UPDATE';
  end if;
end $$;
