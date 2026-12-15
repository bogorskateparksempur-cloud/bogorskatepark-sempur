-- Run only after migrations 001-010 on a disposable Supabase database.
do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname='sale_payment_verification_guard'
      and tgrelid='public.sale_payments'::regclass and not tgisinternal
  ) then raise exception 'Missing non-cash payment verification guard'; end if;

  if not exists (
    select 1 from pg_trigger
    where tgname='payment_reconciliation_source_guard'
      and tgrelid='public.sale_payment_reconciliations'::regclass and not tgisinternal
  ) then raise exception 'Missing reconciliation source allow-list guard'; end if;

  if position('v_start + interval ''1 month''' in pg_get_functiondef('public.create_monthly_brand_settlements(date)'::regprocedure))=0 then
    raise exception 'Settlement due-date function does not use next-month anchor';
  end if;
end $$;
