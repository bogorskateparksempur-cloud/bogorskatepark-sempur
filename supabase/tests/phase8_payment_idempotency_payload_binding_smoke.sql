-- Run after migrations 001-021 on a disposable PostgreSQL/Supabase database.
-- Verifies the deployed RPC rejects payload drift and supports safe post-completion replay.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef(
    'public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text)'::regprocedure
  ) into v_def;

  if position('pg_advisory_xact_lock' in v_def)=0
     or position('v_existing_payment.tender_type is distinct from p_tender_type' in v_def)=0
     or position('v_existing_payment.amount is distinct from p_amount' in v_def)=0
     or position('v_existing_payment.status is distinct from p_status' in v_def)=0
     or position('v_existing_payment.provider_reference is distinct from p_provider_reference' in v_def)=0
     or position('v_existing_payment.evidence_path is distinct from p_evidence_path' in v_def)=0
     or position('Payment idempotency key is already bound to a different payment request' in v_def)=0 then
    raise exception 'Payment replay does not bind the idempotency key to all material request fields';
  end if;

  -- The replay branch ("if found then") must come first; only a brand-new payment may require
  -- an open cashier session. Both markers must exist, otherwise the order cannot be proven.
  if position('if found then' in v_def)=0
     or position('perform public.assert_cashier_sale_access(p_sale_id)' in v_def)=0
     or position('perform public.assert_cashier_sale_access(p_sale_id)' in v_def)
          < position('if found then' in v_def) then
    raise exception 'Matching idempotent replay must be resolved before requiring an open cashier session';
  end if;

  if position('v_sale.cashier_user_id is distinct from auth.uid()' in v_def)=0 then
    raise exception 'Cashier replay must remain scoped to the original sale owner';
  end if;
end;
$$;
