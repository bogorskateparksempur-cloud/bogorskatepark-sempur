-- Run after migrations 001-020 on a disposable PostgreSQL/Supabase database.
-- Structural verification only; actual race proof is a separate staging test.
do $$
declare
  v_function text;
  v_payment_trigger boolean;
  v_reconciliation_trigger boolean;
begin
  select pg_get_functiondef('public.guard_cross_table_provider_reference()'::regprocedure)
    into v_function;
  if v_function is null
     or position('pg_advisory_xact_lock' in v_function)=0
     or position('sale_payment_reconciliations' in v_function)=0
     or position('sale_payments' in v_function)=0
     or position('23505' in v_function)=0 then
    raise exception 'Cross-table provider reference guard function is missing required serialization or duplicate rejection logic';
  end if;

  select exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='sale_payments'
      and t.tgname='sale_payments_cross_table_provider_reference_guard'
      and not t.tgisinternal
  ) into v_payment_trigger;

  select exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='sale_payment_reconciliations'
      and t.tgname='sale_payment_reconciliations_cross_table_provider_reference_guard'
      and not t.tgisinternal
  ) into v_reconciliation_trigger;

  if not v_payment_trigger or not v_reconciliation_trigger then
    raise exception 'Cross-table provider reference guard triggers are missing';
  end if;
end;
$$;
