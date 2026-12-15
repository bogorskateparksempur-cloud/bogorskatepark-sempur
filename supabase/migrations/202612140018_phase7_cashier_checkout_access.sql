-- BCM Phase 7 integration hardening: authorize the complete cashier checkout path.
-- Cashiers may pay/finalize/journal only their own sale while their session remains open.
-- Owners/admin/supervisors with sales.operate retain organization-scoped management access.
-- Canonical pricing, stock, payment and journal calculations are retained verbatim.

-- Cashier access is constrained to the caller's own still-open session.
create or replace function public.assert_cashier_sale_access(p_sale_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_sale public.sales%rowtype;
  v_session public.cashier_sessions%rowtype;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  select * into v_sale from public.sales where organization_id=v_org and id=p_sale_id;
  if not found then raise exception 'Sale not found in current organization' using errcode='42501'; end if;
  if public.current_user_role()='cashier' then
    if v_sale.cashier_user_id is distinct from auth.uid() or v_sale.cashier_session_id is null then
      raise exception 'Cashier can operate only their own session sales' using errcode='42501';
    end if;
    select * into v_session from public.cashier_sessions
      where organization_id=v_org and id=v_sale.cashier_session_id
        and outlet_id=v_sale.outlet_id and cashier_user_id=auth.uid() and status='open'
      for update;
    if not found then raise exception 'Cashier session is not open' using errcode='42501'; end if;
  end if;
end;
$$;
revoke all on function public.assert_cashier_sale_access(uuid) from public,anon,authenticated;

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
  perform public.assert_cashier_sale_access(p_sale_id);
  if v_sale.status<>'pending_payment' then raise exception 'Sale is not awaiting payment'; end if;
  if coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then raise exception 'Invalid payment idempotency key'; end if;
  select * into v_existing_payment from public.sale_payments where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing_payment.sale_id<>p_sale_id then raise exception 'Payment idempotency key is already bound to another sale'; end if;
    select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) into v_verified
      from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id;
    return jsonb_build_object('sale_id',p_sale_id,'payment_id',v_existing_payment.id,'verified_total',v_verified,'amount_due',v_sale.amount_due,'payment_state',v_sale.payment_state,'replayed',true);
  end if;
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
create or replace function public.finalize_paid_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_line record; v_lot record; v_paid numeric(18,2); v_key text; v_to_consume bigint; v_take bigint;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;
  perform public.assert_cashier_sale_access(p_sale_id);
  if v_sale.status='paid' then return jsonb_build_object('sale_id',p_sale_id,'status','paid','replayed',true); end if;
  if v_sale.status<>'pending_payment' then raise exception 'Sale cannot be finalized from current state'; end if;
  if exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id and (sp.status in ('authorized','pending') or (sp.status='unknown' and r.id is null))) then raise exception 'Unresolved payment attempt must be reconciled before finalization'; end if;
  select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) into v_paid
    from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id;
  if v_paid<>v_sale.amount_due then raise exception 'Verified tender total must equal sale amount exactly'; end if;
  for v_line in select * from public.sale_lines where organization_id=v_org and sale_id=p_sale_id loop
    if v_line.discount_approval_id is not null and not exists(select 1 from public.brand_discount_approvals a where a.id=v_line.discount_approval_id and a.organization_id=v_org and a.status='approved' and a.valid_from<=now() and (a.valid_until is null or a.valid_until>now())) then raise exception 'Brand discount approval is no longer valid'; end if;
    if not exists(select 1 from public.brands b join public.brand_contracts bc on bc.organization_id=b.organization_id and bc.brand_id=b.id where b.id=v_line.brand_id and b.organization_id=v_org and b.is_active and bc.status='active' and bc.starts_on<=(now() at time zone 'Asia/Jakarta')::date and (bc.ends_on is null or bc.ends_on>=(now() at time zone 'Asia/Jakarta')::date)) then raise exception 'Brand contract is no longer active'; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_sale.outlet_id::text || ':' || v_line.variant_id::text,0));
    v_to_consume := v_line.quantity;
    for v_lot in
      select l.id,l.expires_at,l.accepted_at,
        (select coalesce(sum(sl.quantity_delta),0)::bigint from public.stock_ledger sl where sl.organization_id=l.organization_id and sl.lot_id=l.id) as remaining_qty
      from public.inventory_lots l
      where l.organization_id=v_org and l.outlet_id=v_sale.outlet_id and l.variant_id=v_line.variant_id and l.expires_at>now()
        and exists(select 1 from public.stock_ledger sx where sx.organization_id=l.organization_id and sx.lot_id=l.id group by sx.lot_id having sum(sx.quantity_delta)>0)
      order by l.expires_at asc,l.accepted_at asc,l.id
      for update of l
    loop
      exit when v_to_consume=0;
      v_take := least(v_to_consume,v_lot.remaining_qty);
      v_key := 'sale:' || p_sale_id::text || ':' || v_line.id::text || ':' || v_lot.id::text;
      insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
      values(v_org,v_sale.outlet_id,v_line.variant_id,v_lot.id,'sale',-v_take,'sale',p_sale_id::text,v_key,'Paid sale '||v_sale.transaction_number,auth.uid())
      on conflict (organization_id,idempotency_key) do nothing;
      v_to_consume := v_to_consume-v_take;
    end loop;
    if v_to_consume>0 then raise exception 'Unexpired lot stock changed before finalization for SKU %',v_line.sku_snapshot; end if;
  end loop;
  update public.sales set status='paid',payment_state='paid',paid_at=now() where id=p_sale_id;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,p_sale_id,'paid',jsonb_build_object('verified_amount',v_paid,'stock_posted',true),auth.uid());
  -- Keep payment finalization, stock posting and the balanced journal in one transaction.
  perform public.post_paid_sale_journal(p_sale_id);
  return jsonb_build_object('sale_id',p_sale_id,'status','paid','paid_at',now(),'replayed',false);
end;
$$;
create or replace function public.post_paid_sale_journal(p_sale_id uuid)
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_sale public.sales%rowtype;
  v_journal uuid;
  v_existing uuid;
  v_debit numeric(20,4);
  v_brand numeric(20,4);
  v_store numeric(20,4);
  v_code text;
  v_amount numeric(20,4);
  v_line integer:=0;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found or v_sale.status<>'paid' then raise exception 'Only finalized paid sales can be posted'; end if;
  perform public.assert_cashier_sale_access(p_sale_id);
  select id into v_existing from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=p_sale_id;
  if v_existing is not null then return v_existing; end if;
  select coalesce(sum(brand_entitlement),0),coalesce(sum(store_share),0)
    into v_brand,v_store from public.sale_lines where organization_id=v_org and sale_id=p_sale_id;
  select coalesce(sum(verified_amount),0) into v_debit from public.sale_verified_tender_totals(p_sale_id);
  if v_brand+v_store<>v_sale.amount_due or v_debit<>v_sale.amount_due then
    raise exception 'Sale allocation or verified tender total does not balance';
  end if;
  insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(v_org,v_sale.outlet_id,'JRN-SALE-'||replace(p_sale_id::text,'-',''),(v_sale.paid_at at time zone 'Asia/Jakarta')::date,
    'sale',p_sale_id,'Penjualan '||v_sale.transaction_number,v_debit,v_debit,
    jsonb_build_object('brand_share_percent',85,'store_share_percent',15,'discount_bearer','brand','store_share_basis','original_price',
      'store_internal_allocation',jsonb_build_object('operations_pool_percent',8,'social_campaign_percent',3.5,'zakat_percent',2.5,'bank_collective_percent',1,'automatic_expense',false),
      'verified_tenders_include_owner_reconciled_non_cash',true),auth.uid()) returning id into v_journal;
  for v_code,v_amount in
    select case tender_type when 'cash' then '1010' when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end,
      verified_amount from public.sale_verified_tender_totals(p_sale_id) order by 1
  loop
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id(v_code),'Penerimaan tender terverifikasi '||v_code,v_amount,0);
  end loop;
  if v_brand>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('2010'),'Kewajiban brand konsinyasi',0,v_brand);
  end if;
  if v_store>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('4010'),'Pendapatan bagi hasil toko',0,v_store);
  end if;
  if (select coalesce(sum(debit),0) from public.journal_lines where organization_id=v_org and journal_id=v_journal)<>
     (select coalesce(sum(credit),0) from public.journal_lines where organization_id=v_org and journal_id=v_journal) then
    raise exception 'Journal lines are unbalanced';
  end if;
  return v_journal;
end;
$$;
-- Restrict receipt audit visibility to the sale's cashier or authorized managers.
drop policy if exists sale_receipt_print_events_read on public.sale_receipt_print_events;
create policy sale_receipt_print_events_read on public.sale_receipt_print_events
  for select to authenticated
  using (organization_id=public.current_user_org_id() and exists (
    select 1 from public.sales s
    where s.organization_id=sale_receipt_print_events.organization_id
      and s.id=sale_receipt_print_events.sale_id
      and (s.cashier_user_id=auth.uid() or public.is_owner()
        or public.current_user_role() in ('admin','supervisor'))
  ));

