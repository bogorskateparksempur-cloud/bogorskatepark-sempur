-- Run after migrations 001-011 on a disposable Supabase database.
do $$
begin
  if to_regprocedure('public.sale_verified_tender_totals(uuid)') is null then raise exception 'Missing effective verified tender helper'; end if;
  if position('sale_verified_tender_totals' in pg_get_functiondef('public.post_paid_sale_journal(uuid)'::regprocedure))=0 then
    raise exception 'Sale journal does not include owner-reconciled non-cash tenders';
  end if;
  if position('sale_verified_tender_totals' in pg_get_functiondef('public.record_brand_transaction_fee(uuid,uuid,text,text,numeric,text,text,text)'::regprocedure))=0 then
    raise exception 'Provider fee function does not use effective paid tenders';
  end if;
  if to_regclass('public.bank_holidays') is null or to_regprocedure('public.add_bank_holiday(date,text,text)') is null then
    raise exception 'Missing explicit bank holiday calendar';
  end if;
  if to_regclass('public.accounting_period_locks') is null or to_regprocedure('public.close_accounting_period(date,text)') is null then
    raise exception 'Missing immutable accounting period close';
  end if;
  if to_regclass('public.accounting_trial_balance') is null or to_regclass('public.accounting_profit_loss') is null
    or to_regclass('public.accounting_balance_sheet') is null or to_regclass('public.accounting_cash_movements') is null then
    raise exception 'Missing ledger-derived accounting reports';
  end if;
  if not exists(select 1 from storage.buckets where id='financial-evidence' and public=false) then
    raise exception 'Financial evidence bucket must be private';
  end if;
  if position('pg_advisory_xact_lock' in pg_get_functiondef('public.close_accounting_period(date,text)'::regprocedure))=0 then
    raise exception 'Period close must serialize against journal posting';
  end if;
  if not exists(select 1 from pg_trigger where tgname='journal_header_balance_check' and tgrelid='public.journal_entries'::regclass and not tgisinternal) then
    raise exception 'Missing deferred journal header balance constraint';
  end if;
  if not exists(select 1 from pg_trigger where tgname='journal_period_lock_guard' and tgrelid='public.journal_entries'::regclass and not tgisinternal) then
    raise exception 'Missing journal period lock trigger';
  end if;
  if not has_table_privilege('authenticated','public.bank_holidays','SELECT') or not has_table_privilege('authenticated','public.accounting_period_locks','SELECT') then
    raise exception 'Owner-scoped read privileges are missing for finance reference tables';
  end if;
  if has_function_privilege('anon','public.close_accounting_period(date,text)','EXECUTE') then
    raise exception 'Anonymous role must not close accounting periods';
  end if;
  if has_function_privilege('anon','public.add_bank_holiday(date,text,text)','EXECUTE') then
    raise exception 'Anonymous role must not alter bank holiday calendar';
  end if;
end $$;
