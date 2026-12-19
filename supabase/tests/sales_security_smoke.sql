-- Run after all migrations (001-025) in a disposable Supabase project. Created for 001-008; the draft-RPC
-- grant assertions were updated for migration 017 (legacy create_sale_draft revoked, create_sale_draft_pos granted).
do $$
begin
  if to_regclass('public.sales') is null or to_regclass('public.sale_lines') is null
     or to_regclass('public.sale_payments') is null or to_regclass('public.sale_payment_reconciliations') is null or to_regclass('public.sale_events') is null then
    raise exception 'Sales tables missing';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.sales'::regclass) then raise exception 'Sales RLS disabled'; end if;
  if not (select relrowsecurity from pg_class where oid='public.sale_payments'::regclass) then raise exception 'Sale payment RLS disabled'; end if;
  if not (select relrowsecurity from pg_class where oid='public.sale_payment_reconciliations'::regclass) then raise exception 'Payment reconciliation RLS disabled'; end if;
  if not (select relrowsecurity from pg_class where oid='public.brand_discount_approvals'::regclass) then raise exception 'Discount approval RLS disabled'; end if;
  if has_function_privilege('anon','public.create_sale_draft(uuid,text,text,jsonb,uuid)','EXECUTE') then raise exception 'Anonymous can create sale'; end if;
  if has_function_privilege('anon','public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text)','EXECUTE') then raise exception 'Anonymous can record payment'; end if;
  if has_function_privilege('anon','public.finalize_paid_sale(uuid)','EXECUTE') then raise exception 'Anonymous can finalize sale'; end if;
  if has_function_privilege('anon','public.reconcile_unknown_sale_payment(uuid,text,text,text,text,text,text)','EXECUTE') then raise exception 'Anonymous can reconcile payment'; end if;
  if has_function_privilege('anon','public.create_brand_discount_approval(uuid,numeric,timestamptz,timestamptz,text,text,text)','EXECUTE') then raise exception 'Anonymous can create discount approval'; end if;
  -- Migration 017 closed direct access to the legacy draft RPC on purpose: clients must go through
  -- the scoped POS wrapper, which validates the open cashier session and idempotency ownership.
  if has_function_privilege('authenticated','public.create_sale_draft(uuid,text,text,jsonb,uuid)','EXECUTE') then raise exception 'Legacy create_sale_draft must not be directly executable by authenticated'; end if;
  if has_function_privilege('anon','public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)','EXECUTE') then raise exception 'Anonymous can create POS sale draft'; end if;
  if not has_function_privilege('authenticated','public.create_sale_draft_pos(uuid,text,text,jsonb,uuid)','EXECUTE') then raise exception 'Authenticated POS draft RPC grant missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sale_lines_no_mutation' and not tgisinternal) then raise exception 'Sale line immutability trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sale_payments_no_mutation' and not tgisinternal) then raise exception 'Payment immutability trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sale_events_no_mutation' and not tgisinternal) then raise exception 'Sale event immutability trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sale_payment_reconciliations_no_mutation' and not tgisinternal) then raise exception 'Payment reconciliation immutability trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='stock_ledger_serialize_variant' and not tgisinternal) then raise exception 'Stock ledger serialization trigger missing'; end if;
  if not exists(select 1 from pg_trigger where tgname='sales_no_delete' and not tgisinternal) then raise exception 'Sale delete protection missing'; end if;
end $$;

-- Business invariant assertions are covered by source-contract tests until a disposable DB is available.
-- Required invariants: store=15% of original price; brand=85% of original price less approved discount;
-- discount requires prior brand approval; electronic tender needs merchant/provider reference;
-- unknown payment blocks additional tender and finalization; stock decrements only on paid finalization.
