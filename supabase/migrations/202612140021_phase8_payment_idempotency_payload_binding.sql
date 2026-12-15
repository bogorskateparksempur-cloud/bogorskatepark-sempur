-- BCM Phase 8: bind payment idempotency keys to the complete request payload.
-- Also allow a matching retry to replay after sale/session completion without
-- reopening the cashier session. No historical payment or journal rows are changed.

create or replace function public.record_sale_payment(
  p_sale_id uuid,
  p_tender_type text,
  p_amount numeric,
  p_status text,
  p_idempotency_key text,
  p_provider_name text default null,
  p_provider_reference text default null,
  p_evidence_path text default null,
  p_verification_source text default null
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_payment_id uuid; v_verified numeric(18,2); v_existing_payment public.sale_payments%rowtype;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
  if p_amount<=0 or p_amount>9999999999999999 then raise exception 'Invalid payment amount'; end if;
  if p_tender_type not in ('cash','edc','qris','bank_transfer','e_wallet','virtual_account') then raise exception 'Unsupported tender'; end if;
  if p_status not in ('pending','authorized','paid','failed','expired','unknown') then raise exception 'Invalid payment state'; end if;
  if p_status='paid' and p_tender_type<>'cash' and not public.is_owner() then
    raise exception 'Non-cash payments require owner-controlled trusted reconciliation' using errcode='42501';
  end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;
  if coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then raise exception 'Invalid payment idempotency key'; end if;
  -- Serialize a key even when competing requests target different sale rows.
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':sale-payment-idempotency:' || p_idempotency_key,0));
  select * into v_existing_payment from public.sale_payments where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing_payment.sale_id is distinct from p_sale_id then
      raise exception 'Payment idempotency key is already bound to another sale' using errcode='22023';
    end if;
    -- A retry may arrive after the original request completed and the sale/session
    -- moved forward. Authorize replay against immutable sale ownership, not open-session
    -- state, then require every business-significant request field to match.
    if public.current_user_role()='cashier' and
       (v_sale.cashier_user_id is distinct from auth.uid() or v_sale.cashier_session_id is null) then
      raise exception 'Cashier can replay only their own session sale' using errcode='42501';
    end if;
    if v_existing_payment.tender_type is distinct from p_tender_type
       or v_existing_payment.amount is distinct from p_amount
       or v_existing_payment.status is distinct from p_status
       or v_existing_payment.provider_name is distinct from p_provider_name
       or v_existing_payment.provider_reference is distinct from p_provider_reference
       or v_existing_payment.evidence_path is distinct from p_evidence_path
       or v_existing_payment.verification_source is distinct from
          (case when p_status='paid' and p_tender_type='cash'
                then coalesce(nullif(btrim(p_verification_source),''),'cashier_recorded')
                else p_verification_source end) then
      raise exception 'Payment idempotency key is already bound to a different payment request' using errcode='22023';
    end if;
    select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) into v_verified
      from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id;
    return jsonb_build_object('sale_id',p_sale_id,'payment_id',v_existing_payment.id,'verified_total',v_verified,'amount_due',v_sale.amount_due,'payment_state',v_sale.payment_state,'replayed',true);
  end if;
  perform public.assert_cashier_sale_access(p_sale_id);
  if v_sale.status<>'pending_payment' then raise exception 'Sale is not awaiting payment'; end if;
  if exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id and sp.status='unknown' and r.id is null) then raise exception 'Unknown payment must be reconciled before another tender'; end if;
  if (select coalesce(sum(case when sp.status in ('paid','authorized','pending') then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id) + p_amount > v_sale.amount_due then raise exception 'Tender total would exceed amount due'; end if;
  if p_status='paid' and p_tender_type in ('qris','bank_transfer','e_wallet','virtual_account') and (nullif(btrim(p_provider_reference),'') is null or nullif(btrim(p_verification_source),'') is null) then
    raise exception 'Electronic payment requires merchant/provider verification reference';
  end if;
  if p_status='paid' and p_tender_type='edc' and nullif(btrim(p_provider_reference),'') is null then raise exception 'EDC requires terminal approval/reference'; end if;
  if p_status='paid' and p_tender_type<>'cash' and nullif(btrim(p_verification_source),'') is null then raise exception 'Non-cash payment requires trusted verification source'; end if;
  insert into public.sale_payments(organization_id,sale_id,tender_type,status,amount,provider_name,provider_reference,evidence_path,idempotency_key,verified_at,verification_source,created_by)
  values(v_org,p_sale_id,p_tender_type,p_status,p_amount,p_provider_name,p_provider_reference,p_evidence_path,p_idempotency_key,
    case when p_status='paid' then now() else null end,case when p_status='paid' and p_tender_type='cash' then coalesce(nullif(btrim(p_verification_source),''),'cashier_recorded') else p_verification_source end,auth.uid()) returning id into v_payment_id;
  select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) into v_verified
    from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id;
  update public.sales set payment_state=case when v_verified>=amount_due then 'paid' when exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id and sp.status='unknown' and r.id is null) then 'unknown' when exists(select 1 from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and status='authorized') then 'authorized' else 'pending' end where id=p_sale_id;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,p_sale_id,case when p_status='unknown' then 'payment_unknown' else 'payment_recorded' end,jsonb_build_object('payment_id',v_payment_id,'tender_type',p_tender_type,'status',p_status,'amount',p_amount,'provider_reference',p_provider_reference),auth.uid());
  return jsonb_build_object('sale_id',p_sale_id,'payment_id',v_payment_id,'verified_total',v_verified,'amount_due',v_sale.amount_due,'payment_state',(select payment_state from public.sales where id=p_sale_id),'replayed',false);
end;
$$;
