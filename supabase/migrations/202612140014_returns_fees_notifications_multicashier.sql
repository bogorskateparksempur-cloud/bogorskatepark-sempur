-- BCM Phase 0-4 completion bundle: customer returns/refunds/exchanges,
-- post-settlement provider fee adjustments, scheduled in-app consignment alerts,
-- multi-user cashier sessions. Additive; apply to staging and verify before production.

-- ---------------------------------------------------------------------------
-- A. Permission model and multi-user cashier operation
-- ---------------------------------------------------------------------------
insert into public.permission_catalog(permission_key,description) values
 ('sales.return.approve','Approve customer returns, refunds and exchanges'),
 ('finance.provider_fee.adjust','Record and apply post-settlement provider fee adjustments'),
 ('notifications.read','Read organization operational notifications')
on conflict(permission_key) do update set description=excluded.description;
insert into public.role_permissions(role,permission_key) values
 ('admin','sales.return.approve'),('supervisor','sales.return.approve'),('admin','sales.reverse.request'),('admin','sales.operate'),('supervisor','sales.operate'),('admin','notifications.read'),
 ('admin','finance.provider_fee.adjust'),('supervisor','notifications.read'),('cashier','notifications.read')
on conflict do nothing;

create or replace function public.open_cashier_session(p_outlet_id uuid,p_opening_cash numeric,p_opening_note text default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_id uuid;
begin
 if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
 if v_org is null or p_opening_cash is null or p_opening_cash<0 or p_opening_cash>9999999999999999 then raise exception 'Invalid organization or opening cash'; end if;
 if p_opening_note is not null and length(p_opening_note)>500 then raise exception 'Opening note is too long'; end if;
 if not exists(select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_org::text||':'||p_outlet_id::text||':'||auth.uid()::text,0));
 if exists(select 1 from public.cashier_sessions where organization_id=v_org and outlet_id=p_outlet_id and cashier_user_id=auth.uid() and status='open') then raise exception 'An open cashier session already exists'; end if;
 insert into public.cashier_sessions(organization_id,outlet_id,cashier_user_id,opening_cash,opening_note)
 values(v_org,p_outlet_id,auth.uid(),p_opening_cash,nullif(btrim(p_opening_note),'')) returning id into v_id;
 return v_id;
end; $$;

create or replace function public.close_cashier_session(p_session_id uuid,p_closing_cash numeric,p_closing_note text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_session public.cashier_sessions%rowtype; v_expected numeric(18,2);
begin
 if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
 if p_closing_cash is null or p_closing_cash<0 or p_closing_cash>9999999999999999 then raise exception 'Invalid closing cash'; end if;
 if p_closing_note is not null and length(p_closing_note)>500 then raise exception 'Closing note is too long'; end if;
 select * into v_session from public.cashier_sessions where id=p_session_id and organization_id=v_org and cashier_user_id=auth.uid() for update;
 if not found then raise exception 'Cashier session not found or not owned by current cashier'; end if;
 if v_session.status<>'open' then raise exception 'Cashier session is already closed'; end if;
 if exists(select 1 from public.sales where organization_id=v_org and cashier_session_id=p_session_id and status='pending_payment') then raise exception 'Cannot close session while sales await payment'; end if;
 if exists(select 1 from public.sale_payments sp join public.sales s on s.organization_id=sp.organization_id and s.id=sp.sale_id left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where s.organization_id=v_org and s.cashier_session_id=p_session_id and sp.status='unknown' and r.id is null) then raise exception 'Cannot close session with unresolved payment attempts'; end if;
 select v_session.opening_cash+coalesce(sum(sp.amount),0)-coalesce((select sum(rp.amount) from public.customer_refund_payouts rp where rp.organization_id=v_org and rp.cashier_session_id=p_session_id and rp.payout_method in ('cash','original_tender')),0) into v_expected
 from public.sale_payments sp join public.sales s on s.organization_id=sp.organization_id and s.id=sp.sale_id
 where sp.organization_id=v_org and s.cashier_session_id=p_session_id and sp.tender_type='cash' and sp.status='paid' and sp.verified_at is not null;
 update public.cashier_sessions set status='closed',expected_cash=v_expected,closing_cash=p_closing_cash,cash_variance=p_closing_cash-v_expected,closed_at=now(),closing_note=nullif(btrim(p_closing_note),'') where id=p_session_id;
 return jsonb_build_object('session_id',p_session_id,'expected_cash',v_expected,'closing_cash',p_closing_cash,'cash_variance',p_closing_cash-v_expected,'status','closed');
end; $$;

-- POS reference data is read-only for authenticated users with sales.operate; writes stay owner-controlled.
do $$ declare t text; begin
 foreach t in array array['outlets','brands','brand_contracts','products','product_variants','product_prices','inventory_lots','stock_ledger'] loop
  execute format('drop policy if exists %I on public.%I',t||'_pos_read',t);
  execute format('create policy %I on public.%I for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission(''sales.operate''))',t||'_pos_read',t);
 end loop;
end $$;

-- A cashier sees their own sessions and own sales; managers retain organization visibility.
drop policy if exists cashier_sessions_owner_read on public.cashier_sessions;
create policy cashier_sessions_scoped_read on public.cashier_sessions for select to authenticated
using(organization_id=public.current_user_org_id() and (cashier_user_id=auth.uid() or public.is_owner() or public.current_user_role() in ('admin','supervisor')));
drop policy if exists sales_owner_read on public.sales;
create policy sales_scoped_read on public.sales for select to authenticated
using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or cashier_user_id=auth.uid()));
drop policy if exists sale_lines_owner_read on public.sale_lines;
create policy sale_lines_scoped_read on public.sale_lines for select to authenticated
using(organization_id=public.current_user_org_id() and exists(select 1 from public.sales s where s.organization_id=sale_lines.organization_id and s.id=sale_lines.sale_id and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or s.cashier_user_id=auth.uid())));
drop policy if exists sale_payments_owner_read on public.sale_payments;
create policy sale_payments_scoped_read on public.sale_payments for select to authenticated
using(organization_id=public.current_user_org_id() and exists(select 1 from public.sales s where s.organization_id=sale_payments.organization_id and s.id=sale_payments.sale_id and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or s.cashier_user_id=auth.uid())));

-- Enforce session identity for every cashier-created payment, not only cash tender.
create or replace function public.enforce_open_cashier_session_for_cash_payment()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_session_id uuid; v_outlet_id uuid; v_cashier uuid;
begin
 select cashier_session_id,outlet_id,cashier_user_id into v_session_id,v_outlet_id,v_cashier from public.sales where organization_id=new.organization_id and id=new.sale_id;
 if v_session_id is null then raise exception 'Sale is not linked to a cashier session'; end if;
 if auth.uid() is distinct from v_cashier then raise exception 'Only the cashier who opened the sale may record its payment' using errcode='42501'; end if;
 perform 1 from public.cashier_sessions cs where cs.id=v_session_id and cs.organization_id=new.organization_id and cs.outlet_id=v_outlet_id and cs.cashier_user_id=auth.uid() and cs.status='open' for update;
 if not found then raise exception 'Cashier session is not open'; end if;
 return new;
end; $$;
revoke all on function public.enforce_open_cashier_session_for_cash_payment() from public, anon;

-- Replace the original owner-only POS RPCs with the same server-side logic and permission gate.
create or replace function public.create_sale_draft(
  p_outlet_id uuid,
  p_client_transaction_id text,
  p_idempotency_key text,
  p_lines jsonb,
  p_cashier_session_id uuid default null
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_sale_id uuid;
  v_sale_number text;
  v_subtotal numeric(18,2) := 0;
  v_discount numeric(18,2) := 0;
  v_brand_payable numeric(18,4) := 0;
  v_store_share numeric(18,4) := 0;
  v_line jsonb;
  v_variant public.product_variants%rowtype;
  v_price numeric(18,2);
  v_qty integer;
  v_discount_amount numeric(18,2);
  v_approval uuid;
  v_brand_entitlement numeric(18,4);
  v_line_store numeric(18,4);
  v_line_customer numeric(18,2);
  v_product_name text;
  v_snapshots jsonb := '[]'::jsonb;
  v_available bigint;
  v_existing public.sales%rowtype;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then raise exception 'Sales operation permission required' using errcode='42501'; end if;
  if v_org is null then raise exception 'Organization context missing'; end if;
  if p_outlet_id is null or not exists(select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
  if coalesce(length(btrim(p_client_transaction_id)),0) not between 8 and 120 then raise exception 'Invalid client transaction ID'; end if;
  if coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then raise exception 'Invalid idempotency key'; end if;
  if p_lines is null then raise exception 'Sale lines are required'; end if;
  if jsonb_typeof(p_lines) <> 'array' then raise exception 'Sale lines must be an array'; end if;
  if jsonb_array_length(p_lines) not between 1 and 50 then raise exception 'Sale must contain 1 to 50 lines'; end if;

  select * into v_existing from public.sales where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.client_transaction_id<>p_client_transaction_id then raise exception 'Idempotency key is already bound to another client transaction'; end if;
    return jsonb_build_object('sale_id',v_existing.id,'transaction_number',v_existing.transaction_number,'status',v_existing.status,'replayed',true);
  end if;
  if exists(select 1 from public.sales where organization_id=v_org and client_transaction_id=p_client_transaction_id) then raise exception 'Client transaction ID is already bound to another request'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || p_idempotency_key,0));
  select * into v_existing from public.sales where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.client_transaction_id<>p_client_transaction_id then raise exception 'Idempotency key is already bound to another client transaction'; end if;
    return jsonb_build_object('sale_id',v_existing.id,'transaction_number',v_existing.transaction_number,'status',v_existing.status,'replayed',true);
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if not (v_line ? 'variant_id') then raise exception 'Each line requires variant_id'; end if;
    v_qty := (v_line->>'quantity')::integer;
    if v_qty is null or v_qty <= 0 or v_qty > 100 then raise exception 'Invalid line quantity'; end if;
    select * into v_variant from public.product_variants pv where pv.id=(v_line->>'variant_id')::uuid and pv.organization_id=v_org and pv.is_active
      and exists(select 1 from public.products p where p.id=pv.product_id and p.organization_id=v_org and p.is_active);
    if not found then raise exception 'Active SKU not found'; end if;
    if exists(select 1 from jsonb_array_elements(v_snapshots) x where x.value->>'variant_id'=v_variant.id::text) then raise exception 'Duplicate SKU lines are not allowed; combine quantity and use one approved promotion per SKU'; end if;
    if not exists(select 1 from public.brands b join public.brand_contracts bc on bc.organization_id=b.organization_id and bc.brand_id=b.id
      where b.id=v_variant.brand_id and b.organization_id=v_org and b.is_active and bc.status='active' and bc.starts_on<=(now() at time zone 'Asia/Jakarta')::date and (bc.ends_on is null or bc.ends_on>=(now() at time zone 'Asia/Jakarta')::date)) then
      raise exception 'Brand has no active consignment contract';
    end if;
    select selling_price into v_price from public.product_prices
      where organization_id=v_org and variant_id=v_variant.id and effective_from<=now()
        and (effective_until is null or effective_until>now())
      order by effective_from desc limit 1;
    if v_price is null then raise exception 'No effective selling price for SKU %',v_variant.sku; end if;
    select coalesce(sum(remaining_qty),0) into v_available from (
      select l.id,sum(sl.quantity_delta)::bigint as remaining_qty
      from public.inventory_lots l join public.stock_ledger sl on sl.organization_id=l.organization_id and sl.lot_id=l.id
      where l.organization_id=v_org and l.outlet_id=p_outlet_id and l.variant_id=v_variant.id and l.expires_at>now()
      group by l.id having sum(sl.quantity_delta)>0
    ) sellable;
    if v_available < v_qty then raise exception 'Insufficient unexpired inspected stock for SKU % (available %, requested %)',v_variant.sku,v_available,v_qty; end if;
    v_discount_amount := coalesce((v_line->>'discount_amount')::numeric,0);
    v_approval := nullif(v_line->>'discount_approval_id','')::uuid;
    if v_discount_amount < 0 then raise exception 'Discount cannot be negative'; end if;
    if v_discount_amount > 0 then
      if v_approval is null or not exists (
        select 1 from public.brand_discount_approvals a
        where a.id=v_approval and a.organization_id=v_org and a.brand_id=v_variant.brand_id and a.variant_id=v_variant.id
          and a.status='approved' and a.valid_from<=now() and (a.valid_until is null or a.valid_until>now())
          and a.approved_discount>=v_discount_amount
      ) then raise exception 'Discount requires valid prior brand approval'; end if;
    elsif v_approval is not null then raise exception 'Approval reference without discount is not allowed'; end if;
    if v_discount_amount > v_price*0.85*v_qty then raise exception 'Discount exceeds brand entitlement'; end if;
    v_line_customer := (v_price*v_qty)-v_discount_amount;
    if v_line_customer <= 0 then raise exception 'Discount leaves no payable amount'; end if;
    v_brand_entitlement := (v_price*0.85*v_qty)-v_discount_amount;
    v_line_store := v_price*0.15*v_qty;
    v_subtotal := v_subtotal + (v_price*v_qty);
    v_discount := v_discount + v_discount_amount;
    v_brand_payable := v_brand_payable + v_brand_entitlement;
    v_store_share := v_store_share + v_line_store;
    select product_name into v_product_name from public.products where id=v_variant.product_id and organization_id=v_org;
    v_snapshots := v_snapshots || jsonb_build_array(jsonb_build_object('variant_id',v_variant.id,'brand_id',v_variant.brand_id,'sku',v_variant.sku,'product_name',v_product_name,'quantity',v_qty,'price',v_price,'discount_amount',v_discount_amount,'discount_approval_id',v_approval,'customer_line_amount',v_line_customer,'brand_entitlement',v_brand_entitlement,'store_share',v_line_store));
  end loop;

  if v_subtotal-v_discount <= 0 then raise exception 'Sale amount must be greater than zero'; end if;
  if v_brand_payable+v_store_share <> v_subtotal-v_discount then raise exception 'Brand/store allocation does not balance to customer amount'; end if;
  if v_subtotal*.08+v_subtotal*.035+v_subtotal*.025+v_subtotal*.01 <> v_store_share then raise exception 'Internal store allocation does not reconcile to 15 percent'; end if;
  v_sale_number := 'BCM-' || to_char(now() at time zone 'Asia/Jakarta','YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into public.sales(organization_id,outlet_id,transaction_number,client_transaction_id,idempotency_key,subtotal,discount_total,amount_due,brand_payable,store_share,rule_snapshot,cashier_user_id,cashier_session_id,created_by)
  values(v_org,p_outlet_id,v_sale_number,p_client_transaction_id,p_idempotency_key,v_subtotal,v_discount,v_subtotal-v_discount,v_brand_payable,v_store_share,
    jsonb_build_object('brand_share_percent',85,'store_share_percent',15,'discount_bearer','brand','store_share_basis','original_price','internal_allocation',jsonb_build_object('operations_pool_8_percent',v_subtotal*.08,'social_campaign_3_5_percent',v_subtotal*.035,'zakat_2_5_percent',v_subtotal*.025,'bank_collective_1_percent',v_subtotal*.01,'is_cash_expense',false),'created_at',now()),auth.uid(),p_cashier_session_id,auth.uid())
  returning id into v_sale_id;

  for v_line in select value from jsonb_array_elements(v_snapshots) loop
    insert into public.sale_lines(organization_id,sale_id,variant_id,brand_id,sku_snapshot,product_snapshot,quantity,original_unit_price,discount_amount,customer_line_amount,brand_entitlement,store_share,discount_approval_id)
    values(v_org,v_sale_id,(v_line->>'variant_id')::uuid,(v_line->>'brand_id')::uuid,v_line->>'sku',v_line->>'product_name',
      (v_line->>'quantity')::integer,(v_line->>'price')::numeric,(v_line->>'discount_amount')::numeric,(v_line->>'customer_line_amount')::numeric,
      (v_line->>'brand_entitlement')::numeric,(v_line->>'store_share')::numeric,nullif(v_line->>'discount_approval_id','')::uuid);
  end loop;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,v_sale_id,'created',jsonb_build_object('client_transaction_id',p_client_transaction_id,'subtotal',v_subtotal,'discount_total',v_discount,'amount_due',v_subtotal-v_discount,'store_share',v_store_share,'brand_payable',v_brand_payable),auth.uid());
  return jsonb_build_object('sale_id',v_sale_id,'transaction_number',v_sale_number,'status','pending_payment','payment_state','pending','subtotal',v_subtotal,'discount_total',v_discount,'amount_due',v_subtotal-v_discount,'brand_payable',v_brand_payable,'store_share',v_store_share,'replayed',false);
end;
$$;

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
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;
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
  return jsonb_build_object('sale_id',p_sale_id,'status','paid','paid_at',now(),'replayed',false);
end;
$$;
revoke all on function public.open_cashier_session(uuid,numeric,text) from public,anon;
revoke all on function public.close_cashier_session(uuid,numeric,text) from public,anon;
revoke all on function public.create_sale_draft(uuid,text,text,jsonb,uuid) from public,anon;
revoke all on function public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text) from public,anon;
revoke all on function public.finalize_paid_sale(uuid) from public,anon;
grant execute on function public.open_cashier_session(uuid,numeric,text) to authenticated;
grant execute on function public.close_cashier_session(uuid,numeric,text) to authenticated;
grant execute on function public.create_sale_draft(uuid,text,text,jsonb,uuid) to authenticated;
grant execute on function public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text) to authenticated;
grant execute on function public.finalize_paid_sale(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- B. Customer return, refund and exchange with immutable reversal journal
-- ---------------------------------------------------------------------------
alter table public.journal_entries drop constraint if exists journal_entries_source_type_check;
alter table public.journal_entries add constraint journal_entries_source_type_check
 check(source_type in ('sale','brand_fee','brand_settlement','expense','manual_adjustment','compensation_liability','sale_return','provider_fee_adjustment','refund_payout'));

create table if not exists public.customer_returns(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 outlet_id uuid not null, sale_id uuid not null, return_number text not null,
 resolution text not null check(resolution in ('refund','exchange')),
 status text not null default 'requested' check(status in ('requested','approved_pending_payout','refunded','exchanged','rejected')),
 reason text not null check(length(btrim(reason)) between 8 and 500), refund_amount numeric(18,2) not null default 0 check(refund_amount>=0),
 exchange_sale_id uuid, journal_id uuid, requested_by uuid not null references auth.users(id), approved_by uuid references auth.users(id), approved_at timestamptz,
 created_at timestamptz not null default now(), unique(organization_id,id), unique(organization_id,return_number),
 foreign key(organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict,
 foreign key(organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
 foreign key(organization_id,exchange_sale_id) references public.sales(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict
);
alter table public.customer_returns add column if not exists decision_note text;

create table if not exists public.customer_return_lines(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 return_id uuid not null, sale_line_id uuid not null, quantity integer not null check(quantity>0), condition_code text not null check(condition_code in ('resalable','damaged','defective')),
 refund_line_amount numeric(18,2) not null check(refund_line_amount>0), created_at timestamptz not null default now(),
 foreign key(organization_id,return_id) references public.customer_returns(organization_id,id) on delete restrict,
 foreign key(organization_id,sale_line_id) references public.sale_lines(organization_id,id) on delete restrict,
 unique(organization_id,id), unique(organization_id,return_id,sale_line_id)
);
alter table public.customer_return_lines add column if not exists restocked_qty integer not null default 0 check(restocked_qty>=0);
alter table public.customer_return_lines add column if not exists quarantined_qty integer not null default 0 check(quarantined_qty>=0);
alter table public.customer_return_lines drop constraint if exists customer_return_lines_restock_quarantine_check;
alter table public.customer_return_lines add constraint customer_return_lines_restock_quarantine_check check(restocked_qty+quarantined_qty<=quantity);
create table if not exists public.customer_return_stock_allocations(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 return_line_id uuid not null, lot_id uuid not null, quantity integer not null check(quantity>0), created_at timestamptz not null default now(),
 unique(organization_id,id), unique(organization_id,return_line_id,lot_id),
 foreign key(organization_id,return_line_id) references public.customer_return_lines(organization_id,id) on delete restrict,
 foreign key(organization_id,lot_id) references public.inventory_lots(organization_id,id) on delete restrict
);

create table if not exists public.customer_refund_payouts(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 return_id uuid not null, amount numeric(18,2) not null check(amount>0), payout_method text not null check(payout_method in ('cash','bank_transfer','qris','original_tender')),
 payout_reference text not null, evidence_path text not null, paid_at timestamptz not null default now(), paid_by uuid not null references auth.users(id),
 unique(organization_id,id), unique(organization_id,return_id), foreign key(organization_id,return_id) references public.customer_returns(organization_id,id) on delete restrict
);
alter table public.customer_refund_payouts add column if not exists cashier_session_id uuid;
alter table public.customer_refund_payouts drop constraint if exists customer_refund_payouts_cashier_session_fk;

alter table public.customer_refund_payouts add constraint customer_refund_payouts_cashier_session_fk foreign key(organization_id,cashier_session_id) references public.cashier_sessions(organization_id,id) on delete restrict;
create table if not exists public.brand_return_adjustments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 return_id uuid not null, brand_id uuid not null, source_settlement_id uuid, amount numeric(20,4) not null check(amount>0), applied_amount numeric(20,4) not null default 0 check(applied_amount>=0 and applied_amount<=amount),
 journal_id uuid not null, status text not null default 'open' check(status in ('open','partially_applied','applied')), idempotency_key text not null,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), applied_at timestamptz,
 unique(organization_id,id), unique(organization_id,idempotency_key),
 foreign key(organization_id,return_id) references public.customer_returns(organization_id,id) on delete restrict,
 foreign key(organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
 foreign key(organization_id,source_settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict
);
create table if not exists public.brand_settlement_return_adjustment_lines(
 organization_id uuid not null references public.organizations(id) on delete restrict, settlement_id uuid not null, adjustment_id uuid not null,
 amount numeric(20,4) not null check(amount>0), journal_id uuid not null, created_at timestamptz not null default now(), primary key(organization_id,settlement_id,adjustment_id),
 foreign key(organization_id,settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
 foreign key(organization_id,adjustment_id) references public.brand_return_adjustments(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict
);
alter table public.customer_returns enable row level security;
alter table public.customer_return_lines enable row level security;
alter table public.customer_return_stock_allocations enable row level security;
alter table public.customer_refund_payouts enable row level security;
alter table public.brand_return_adjustments enable row level security;
alter table public.brand_settlement_return_adjustment_lines enable row level security;
revoke all on public.customer_returns,public.customer_return_lines,public.customer_return_stock_allocations,public.customer_refund_payouts,public.brand_return_adjustments,public.brand_settlement_return_adjustment_lines from public,anon,authenticated;
grant select on public.customer_returns,public.customer_return_lines,public.customer_return_stock_allocations,public.customer_refund_payouts,public.brand_return_adjustments,public.brand_settlement_return_adjustment_lines to authenticated;
drop policy if exists customer_returns_scoped_read on public.customer_returns;
create policy customer_returns_scoped_read on public.customer_returns for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or requested_by=auth.uid()));
drop policy if exists customer_return_lines_scoped_read on public.customer_return_lines;
create policy customer_return_lines_scoped_read on public.customer_return_lines for select to authenticated using(organization_id=public.current_user_org_id() and exists(select 1 from public.customer_returns r where r.organization_id=customer_return_lines.organization_id and r.id=customer_return_lines.return_id and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or r.requested_by=auth.uid())));
drop policy if exists customer_return_stock_allocations_scoped_read on public.customer_return_stock_allocations;
create policy customer_return_stock_allocations_scoped_read on public.customer_return_stock_allocations for select to authenticated using(organization_id=public.current_user_org_id() and exists(select 1 from public.customer_return_lines rl join public.customer_returns r on r.organization_id=rl.organization_id and r.id=rl.return_id where rl.organization_id=customer_return_stock_allocations.organization_id and rl.id=customer_return_stock_allocations.return_line_id and (public.is_owner() or public.current_user_role() in ('admin','supervisor') or r.requested_by=auth.uid())));
drop policy if exists customer_refund_payouts_owner_read on public.customer_refund_payouts;
create policy customer_refund_payouts_owner_read on public.customer_refund_payouts for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor')));
drop policy if exists brand_return_adjustments_finance_read on public.brand_return_adjustments;
create policy brand_return_adjustments_finance_read on public.brand_return_adjustments for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor')));
drop policy if exists brand_settlement_return_adjustments_finance_read on public.brand_settlement_return_adjustment_lines;
create policy brand_settlement_return_adjustments_finance_read on public.brand_settlement_return_adjustment_lines for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor')));

create or replace function public.request_customer_return(p_sale_id uuid,p_return_number text,p_reason text,p_resolution text,p_lines jsonb,p_exchange_sale_id uuid default null)
returns uuid language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_return uuid; v_item jsonb; v_line public.sale_lines%rowtype; v_qty integer; v_refund numeric(18,2); v_total numeric(18,2):=0; v_already integer;
begin
 if auth.uid() is null or not public.has_permission('sales.reverse.request') then raise exception 'Return request permission required' using errcode='42501'; end if;
 if p_resolution is null or p_resolution not in ('refund','exchange') or coalesce(length(btrim(p_reason)),0) not between 8 and 500 or coalesce(length(btrim(p_return_number)),0) not between 4 and 60 then raise exception 'Invalid return details'; end if;
 if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines) not between 1 and 50 then raise exception 'Return lines are required'; end if;
 select * into v_sale from public.sales where organization_id=v_org and id=p_sale_id and status='paid' for update;
 if not found then raise exception 'Only paid sales can be returned'; end if;
 if p_resolution='exchange' and (p_exchange_sale_id is null or not exists(select 1 from public.sales where organization_id=v_org and id=p_exchange_sale_id and status='paid' and outlet_id=v_sale.outlet_id)) then raise exception 'Exchange requires a paid replacement sale from the same outlet'; end if;
 insert into public.customer_returns(organization_id,outlet_id,sale_id,return_number,resolution,reason,exchange_sale_id,requested_by)
 values(v_org,v_sale.outlet_id,p_sale_id,btrim(p_return_number),p_resolution,btrim(p_reason),p_exchange_sale_id,auth.uid()) returning id into v_return;
 for v_item in select value from jsonb_array_elements(p_lines) loop
  select * into v_line from public.sale_lines where organization_id=v_org and id=(v_item->>'sale_line_id')::uuid and sale_id=p_sale_id;
  if not found then raise exception 'Sale line does not belong to source sale'; end if;
  v_qty:=(v_item->>'quantity')::integer;
  if v_qty is null or v_qty<=0 then raise exception 'Return quantity must be positive'; end if;
  select coalesce(sum(quantity),0) into v_already from public.customer_return_lines rl join public.customer_returns cr on cr.organization_id=rl.organization_id and cr.id=rl.return_id where rl.organization_id=v_org and rl.sale_line_id=v_line.id and cr.status<>'rejected';
  if v_already+v_qty>v_line.quantity then raise exception 'Return quantity exceeds quantity sold'; end if;
  if v_item->>'condition_code' is null or v_item->>'condition_code' not in ('resalable','damaged','defective') then raise exception 'Invalid returned item condition'; end if;
  v_refund:=round(v_line.customer_line_amount::numeric*v_qty/v_line.quantity,2);
  insert into public.customer_return_lines(organization_id,return_id,sale_line_id,quantity,condition_code,refund_line_amount)
  values(v_org,v_return,v_line.id,v_qty,v_item->>'condition_code',v_refund);
  v_total:=v_total+v_refund;
 end loop;
 update public.customer_returns set refund_amount=v_total where id=v_return;
 return v_return;
end; $$;

create or replace function public.approve_customer_return(p_return_id uuid,p_decision text,p_reason text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_ret public.customer_returns%rowtype; v_line record; v_orig_journal uuid; v_journal uuid; v_debit numeric(20,4); v_credit numeric(20,4); v_brand_receivable numeric(20,4); v_store_reversal numeric(20,4); v_line_no integer:=0; v_date date;
begin
 if auth.uid() is null or not public.has_permission('sales.return.approve') then raise exception 'Return approval permission required' using errcode='42501'; end if;
 if p_decision not in ('approve','reject') or coalesce(length(btrim(p_reason)),0)<8 then raise exception 'Decision reason is required'; end if;
 select * into v_ret from public.customer_returns where organization_id=v_org and id=p_return_id for update;
 if not found or v_ret.status<>'requested' then raise exception 'Return request not found or already processed'; end if;
 if p_decision='reject' then update public.customer_returns set status='rejected',approved_by=auth.uid(),approved_at=now(),decision_note=btrim(p_reason) where id=p_return_id; return jsonb_build_object('return_id',p_return_id,'status','rejected'); end if;
 select id into v_orig_journal from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=v_ret.sale_id;
 if v_orig_journal is null then raise exception 'Original sale journal must be posted before approving financial return'; end if;
 -- Reverse the actual returned sale-line allocation, not a percentage of unrelated brands in the whole sale.
 select coalesce(sum(round(sl.brand_entitlement*rl.quantity/sl.quantity,4)),0),
        coalesce(sum(rl.refund_line_amount-round(sl.brand_entitlement*rl.quantity/sl.quantity,4)),0)
 into v_brand_receivable,v_store_reversal
 from public.customer_return_lines rl join public.sale_lines sl on sl.organization_id=rl.organization_id and sl.id=rl.sale_line_id
 where rl.organization_id=v_org and rl.return_id=v_ret.id;
 if round(v_brand_receivable+v_store_reversal,2)<>v_ret.refund_amount then raise exception 'Returned sale-line allocation does not reconcile to customer refund amount'; end if;
 v_date:=(now() at time zone 'Asia/Jakarta')::date;
 insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,v_ret.outlet_id,'JRN-RETURN-'||replace(v_ret.id::text,'-',''),v_date,'sale_return',v_ret.id,'Pembalikan retur berdasarkan alokasi item penjualan',v_ret.refund_amount,v_ret.refund_amount,
 jsonb_build_object('sale_id',v_ret.sale_id,'original_journal_id',v_orig_journal,'refund_amount',v_ret.refund_amount,'brand_receivable_reversal',v_brand_receivable,'store_revenue_reversal',v_store_reversal,'approval_reason',btrim(p_reason)),auth.uid()) returning id into v_journal;
 if v_brand_receivable>0 then v_line_no:=v_line_no+1; insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values(v_org,v_journal,v_line_no,public.finance_account_id('1070'),'Piutang retur brand atas pengurangan hak brand',v_brand_receivable,0); end if;
 if v_store_reversal>0 then v_line_no:=v_line_no+1; insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values(v_org,v_journal,v_line_no,public.finance_account_id('4010'),'Pembalikan pendapatan toko atas retur',v_store_reversal,0); end if;
 v_line_no:=v_line_no+1;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values(v_org,v_journal,v_line_no,public.finance_account_id('2030'),'Utang refund pelanggan atas retur',0,v_ret.refund_amount);
 select coalesce(sum(debit),0),coalesce(sum(credit),0) into v_debit,v_credit from public.journal_lines where organization_id=v_org and journal_id=v_journal;
 if v_debit<>v_credit or v_debit<>v_ret.refund_amount then raise exception 'Return reversal journal did not balance; finance review required'; end if;
 -- Every returned brand share is a receivable until applied to the same unsettled or a later settlement.
 insert into public.brand_return_adjustments(organization_id,return_id,brand_id,source_settlement_id,amount,journal_id,idempotency_key,created_by)
 select v_org,v_ret.id,sl.brand_id,
  (select bs.id from public.brand_settlement_lines bsl join public.brand_settlements bs on bs.organization_id=bsl.organization_id and bs.id=bsl.settlement_id where bsl.organization_id=v_org and bsl.sale_id=v_ret.sale_id and bs.brand_id=sl.brand_id and bs.status='paid' order by bs.paid_at desc limit 1),
  sum(round(sl.brand_entitlement*rl.quantity/sl.quantity,4)),v_journal,'brand-return:'||v_ret.id::text||':'||sl.brand_id::text,auth.uid()
 from public.customer_return_lines rl join public.sale_lines sl on sl.organization_id=rl.organization_id and sl.id=rl.sale_line_id
 where rl.organization_id=v_org and rl.return_id=v_ret.id
 group by sl.brand_id having sum(round(sl.brand_entitlement*rl.quantity/sl.quantity,4))>0;
 for v_line in select rl.*,sl.variant_id from public.customer_return_lines rl join public.sale_lines sl on sl.organization_id=rl.organization_id and sl.id=rl.sale_line_id where rl.organization_id=v_org and rl.return_id=v_ret.id loop
  if v_line.condition_code='resalable' then
   -- Allocate each returned unit to the exact original sold lot, subtracting previous approved return allocations per lot.
   with sold as (
    select lot_id,sum((-quantity_delta))::bigint qty from public.stock_ledger
    where organization_id=v_org and source_type='sale' and source_id=v_ret.sale_id::text and variant_id=v_line.variant_id and quantity_delta<0 and lot_id is not null group by lot_id
   ), used as (
    select a.lot_id,sum(a.quantity)::bigint qty from public.customer_return_stock_allocations a
    join public.customer_return_lines prior_line on prior_line.organization_id=a.organization_id and prior_line.id=a.return_line_id
    where a.organization_id=v_org and prior_line.sale_line_id=v_line.sale_line_id group by a.lot_id
   ), eligible as (
    select s.lot_id,greatest(s.qty-coalesce(u.qty,0),0)::bigint qty,l.expires_at,l.accepted_at
    from sold s join public.inventory_lots l on l.organization_id=v_org and l.id=s.lot_id
    left join used u on u.lot_id=s.lot_id where l.expires_at>now() and s.qty>coalesce(u.qty,0)
   ), ordered as (
    select *,sum(qty) over(order by expires_at,accepted_at,lot_id) cumulative_qty from eligible
   ), allocation as (
    select lot_id,greatest(least(cumulative_qty,v_line.quantity)-(cumulative_qty-qty),0)::integer quantity from ordered
   ), inserted as (
    insert into public.customer_return_stock_allocations(organization_id,return_line_id,lot_id,quantity)
    select v_org,v_line.id,a.lot_id,a.quantity from allocation a where a.quantity>0 returning organization_id,return_line_id,lot_id,quantity
   )
   insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
   select v_org,v_ret.outlet_id,v_line.variant_id,i.lot_id,'return_from_customer',i.quantity,'customer_return',v_ret.id::text,'customer-return:'||v_ret.id::text||':'||v_line.id::text||':'||i.lot_id::text,'Returned item accepted back to its original unexpired lot',auth.uid() from inserted i;
  end if;
  update public.customer_return_lines rl set restocked_qty=coalesce((select sum(a.quantity) from public.customer_return_stock_allocations a where a.organization_id=v_org and a.return_line_id=v_line.id),0),
   quarantined_qty=v_line.quantity-coalesce((select sum(a.quantity) from public.customer_return_stock_allocations a where a.organization_id=v_org and a.return_line_id=v_line.id),0)
  where rl.organization_id=v_org and rl.id=v_line.id;
 end loop;
 update public.customer_returns set status='approved_pending_payout',journal_id=v_journal,approved_by=auth.uid(),approved_at=now(),decision_note=btrim(p_reason) where id=v_ret.id;
 return jsonb_build_object('return_id',v_ret.id,'status','approved_pending_payout','refund_amount',v_ret.refund_amount,'journal_id',v_journal);
end; $$;

drop function if exists public.record_customer_refund_payout(uuid,text,text,text);
create or replace function public.record_customer_refund_payout(p_return_id uuid,p_method text,p_reference text,p_evidence_path text,p_cashier_session_id uuid default null)
returns uuid language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_ret public.customer_returns%rowtype; v_id uuid; v_journal uuid; v_cash_account text; v_record_session_id uuid; v_session public.cashier_sessions%rowtype;
begin
 if auth.uid() is null or not public.has_permission('sales.return.approve') then raise exception 'Refund payout permission required' using errcode='42501'; end if;
 select * into v_ret from public.customer_returns where organization_id=v_org and id=p_return_id for update;
 if not found then raise exception 'Return record not found'; end if;
 select id into v_id from public.customer_refund_payouts where organization_id=v_org and return_id=p_return_id;
 if v_id is not null then
  if not exists(select 1 from public.customer_refund_payouts where organization_id=v_org and id=v_id and amount=v_ret.refund_amount and payout_method=p_method and payout_reference=btrim(p_reference) and evidence_path=p_evidence_path) then raise exception 'A different refund payout is already recorded for this return'; end if;
  return v_id;
 end if;
 if v_ret.status<>'approved_pending_payout' then raise exception 'Return is not awaiting refund payout'; end if;
 if p_method is null or p_method not in ('cash','bank_transfer','qris','original_tender') or coalesce(length(btrim(p_reference)),0)<4 then raise exception 'Refund method and payout reference are required'; end if;
 if not exists(select 1 from storage.objects o where o.bucket_id='financial-evidence' and o.name=p_evidence_path and (storage.foldername(o.name))[1]=v_org::text) then raise exception 'Refund evidence must exist in the organization financial-evidence bucket'; end if;
 if p_method='original_tender' then
  if (select count(distinct tender_type) from public.sale_payments sp join public.sales s on s.organization_id=sp.organization_id and s.id=sp.sale_id where s.organization_id=v_org and s.id=v_ret.sale_id and sp.status='paid')<>1 then raise exception 'Original tender is mixed or unavailable; select a specific payout method'; end if;
  select case tender_type when 'cash' then '1010' when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end into v_cash_account from public.sale_payments where organization_id=v_org and sale_id=v_ret.sale_id and status='paid' group by tender_type;
 else
  v_cash_account:=case p_method when 'cash' then '1010' when 'bank_transfer' then '1040' when 'qris' then '1030' else '1040' end;
 end if;
 if v_cash_account='1010' then
  if p_cashier_session_id is null then raise exception 'Cash refund requires the current operator''s open cashier session'; end if;
  select * into v_session from public.cashier_sessions where organization_id=v_org and id=p_cashier_session_id and cashier_user_id=auth.uid() and status='open' for update;
  if not found then raise exception 'Cash refund requires the current operator''s open cashier session'; end if;
  v_record_session_id:=p_cashier_session_id;
 else
  if p_method<>'original_tender' and p_cashier_session_id is not null then raise exception 'A cashier session may only be linked to a cash refund'; end if;
  v_record_session_id:=null;
 end if;
 insert into public.customer_refund_payouts(organization_id,return_id,amount,payout_method,payout_reference,evidence_path,paid_by,cashier_session_id)
 values(v_org,p_return_id,v_ret.refund_amount,p_method,btrim(p_reference),p_evidence_path,auth.uid(),v_record_session_id) returning id into v_id;
  insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(v_org,v_ret.outlet_id,'JRN-REFUND-'||replace(v_id::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,'refund_payout',v_id,'Pembayaran refund pelanggan',v_ret.refund_amount,v_ret.refund_amount,jsonb_build_object('return_id',p_return_id,'method',p_method,'reference',p_reference),auth.uid()) returning id into v_journal;
  insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values
   (v_org,v_journal,1,public.finance_account_id('2030'),'Pelunasan utang refund pelanggan',v_ret.refund_amount,0),
   (v_org,v_journal,2,public.finance_account_id(v_cash_account),'Pembayaran refund pelanggan',0,v_ret.refund_amount);
 update public.customer_refund_payouts set journal_id=v_journal where id=v_id;
 update public.customer_returns set status=case when resolution='exchange' then 'exchanged' else 'refunded' end where id=p_return_id;
 return v_id;
end; $$;

-- ---------------------------------------------------------------------------
-- C. Provider fee charged after a settlement has been paid
-- ---------------------------------------------------------------------------
alter table public.brand_settlements add column if not exists post_settlement_fee_adjustments numeric(20,4) not null default 0 check(post_settlement_fee_adjustments>=0);
alter table public.brand_settlements add column if not exists return_adjustments numeric(20,4) not null default 0 check(return_adjustments>=0);
alter table public.brand_settlements drop constraint if exists brand_settlements_total_due_check;
alter table public.brand_settlements add constraint brand_settlements_total_due_check
 check(total_due=brand_payable+other_adjustments+compensation_payable-transaction_fees-post_settlement_fee_adjustments-return_adjustments);
insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance)
select id,'1060','Piutang Biaya Provider kepada Brand','asset','debit' from public.organizations on conflict(organization_id,account_code) do nothing;
insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance)
select id,'2030','Utang Refund Pelanggan','liability','credit' from public.organizations on conflict(organization_id,account_code) do nothing;
insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance)
select id,'1070','Piutang Retur Brand','asset','debit' from public.organizations on conflict(organization_id,account_code) do nothing;
alter table public.customer_refund_payouts add column if not exists journal_id uuid;
alter table public.customer_refund_payouts drop constraint if exists customer_refund_payouts_journal_fk;
alter table public.customer_refund_payouts add constraint customer_refund_payouts_journal_fk foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict;
create table if not exists public.provider_fee_adjustments(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 brand_id uuid not null, sale_id uuid not null, settlement_id uuid, fee_amount numeric(20,4) not null check(fee_amount>0),
 tender_type text not null check(tender_type in ('edc','qris','bank_transfer','e_wallet','virtual_account')),
 provider_reference text not null, evidence_path text not null, reason text not null check(length(btrim(reason)) between 8 and 500),
 status text not null default 'open' check(status in ('open','applied')), journal_id uuid not null,
 idempotency_key text not null, created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), applied_at timestamptz,
 unique(organization_id,id), unique(organization_id,idempotency_key),
 foreign key(organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
 foreign key(organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
 foreign key(organization_id,settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict
);
create table if not exists public.brand_settlement_fee_adjustment_lines(
 organization_id uuid not null references public.organizations(id) on delete restrict, settlement_id uuid not null, adjustment_id uuid not null,
 amount numeric(20,4) not null check(amount>0), journal_id uuid not null, created_at timestamptz not null default now(), primary key(organization_id,settlement_id,adjustment_id),
 foreign key(organization_id,settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
 foreign key(organization_id,adjustment_id) references public.provider_fee_adjustments(organization_id,id) on delete restrict
);
alter table public.provider_fee_adjustments enable row level security;
alter table public.brand_settlement_fee_adjustment_lines enable row level security;
revoke all on public.provider_fee_adjustments,public.brand_settlement_fee_adjustment_lines from public,anon,authenticated;
grant select on public.provider_fee_adjustments,public.brand_settlement_fee_adjustment_lines to authenticated;
drop policy if exists brand_settlements_fee_adjust_read on public.brand_settlements;
create policy brand_settlements_fee_adjust_read on public.brand_settlements for select to authenticated using(organization_id=public.current_user_org_id() and public.has_permission('finance.provider_fee.adjust'));
drop policy if exists brands_returns_fee_read on public.brands;
create policy brands_returns_fee_read on public.brands for select to authenticated using(organization_id=public.current_user_org_id() and (public.has_permission('sales.return.approve') or public.has_permission('finance.provider_fee.adjust')));
drop policy if exists provider_fee_adjustments_finance_read on public.provider_fee_adjustments;
create policy provider_fee_adjustments_finance_read on public.provider_fee_adjustments for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor')));
drop policy if exists settlement_fee_adjustments_finance_read on public.brand_settlement_fee_adjustment_lines;
create policy settlement_fee_adjustments_finance_read on public.brand_settlement_fee_adjustment_lines for select to authenticated using(organization_id=public.current_user_org_id() and (public.is_owner() or public.current_user_role() in ('admin','supervisor')));

create or replace function public.record_post_settlement_provider_fee(p_sale_id uuid,p_brand_id uuid,p_tender_type text,p_amount numeric,p_reference text,p_evidence_path text,p_reason text,p_idempotency_key text)
returns uuid language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_set public.brand_settlements%rowtype; v_adj uuid; v_journal uuid; v_account text;
begin
 if auth.uid() is null or not public.has_permission('finance.provider_fee.adjust') then raise exception 'Provider fee adjustment permission required' using errcode='42501'; end if;
 if p_tender_type is null or p_tender_type not in ('edc','qris','bank_transfer','e_wallet','virtual_account') or p_amount is null or p_amount<=0 or p_amount<>round(p_amount,4) or coalesce(length(btrim(p_reference)),0)<4 or coalesce(length(btrim(p_reason)),0)<8 or coalesce(length(btrim(p_idempotency_key)),0)<16 then raise exception 'Verified fee details are incomplete'; end if;
 if not exists(select 1 from storage.objects where bucket_id='financial-evidence' and name=p_evidence_path and (storage.foldername(name))[1]=v_org::text) then raise exception 'Provider fee evidence must exist in private financial-evidence storage'; end if;
 if exists(select 1 from public.provider_fee_adjustments where organization_id=v_org and idempotency_key=p_idempotency_key) then
  select id into v_adj from public.provider_fee_adjustments where organization_id=v_org and idempotency_key=p_idempotency_key;
  if not exists(select 1 from public.provider_fee_adjustments where organization_id=v_org and id=v_adj and sale_id=p_sale_id and brand_id=p_brand_id and tender_type=p_tender_type and fee_amount=p_amount and provider_reference=btrim(p_reference) and evidence_path=p_evidence_path and reason=btrim(p_reason)) then raise exception 'Idempotency key is already bound to a different provider fee'; end if;
  return v_adj;
 end if;
 select * into v_sale from public.sales where organization_id=v_org and id=p_sale_id and status='paid';
 if not found or not exists(select 1 from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and tender_type=p_tender_type and status='paid') then raise exception 'Fee must match a verified paid sale tender'; end if;
 if not exists(select 1 from public.sale_lines where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id) then raise exception 'Brand is not part of the source sale'; end if;
 if p_amount>(select coalesce(sum(sp.amount),0) from public.sale_payments sp where sp.organization_id=v_org and sp.sale_id=p_sale_id and sp.tender_type=p_tender_type and sp.status='paid')
  -coalesce((select sum(f.amount) from public.brand_transaction_fees f where f.organization_id=v_org and f.sale_id=p_sale_id and f.brand_id=p_brand_id and f.tender_type=p_tender_type),0)
  -coalesce((select sum(a.fee_amount) from public.provider_fee_adjustments a where a.organization_id=v_org and a.sale_id=p_sale_id and a.brand_id=p_brand_id and a.tender_type=p_tender_type),0) then raise exception 'Post-settlement provider fee exceeds remaining verified tender amount'; end if;
 if p_amount>(select coalesce(sum(sl.brand_entitlement),0) from public.sale_lines sl where sl.organization_id=v_org and sl.sale_id=p_sale_id and sl.brand_id=p_brand_id)
  -coalesce((select sum(f.amount) from public.brand_transaction_fees f where f.organization_id=v_org and f.sale_id=p_sale_id and f.brand_id=p_brand_id),0)
  -coalesce((select sum(a.fee_amount) from public.provider_fee_adjustments a where a.organization_id=v_org and a.sale_id=p_sale_id and a.brand_id=p_brand_id),0) then raise exception 'Post-settlement fee exceeds remaining brand entitlement'; end if;
 select * into v_set from public.brand_settlements where organization_id=v_org and brand_id=p_brand_id and p_sale_id in (select sale_id from public.brand_settlement_lines where organization_id=v_org and settlement_id=brand_settlements.id) and status='paid' order by paid_at desc limit 1;
 if not found then raise exception 'Post-settlement adjustment requires an already-paid settlement containing the source sale'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_org::text||':post-settlement-fee:'||p_idempotency_key,0));
 select id into v_adj from public.provider_fee_adjustments where organization_id=v_org and idempotency_key=p_idempotency_key;
 if v_adj is not null then
  if not exists(select 1 from public.provider_fee_adjustments where organization_id=v_org and id=v_adj and sale_id=p_sale_id and brand_id=p_brand_id and tender_type=p_tender_type and fee_amount=p_amount and provider_reference=btrim(p_reference) and evidence_path=p_evidence_path and reason=btrim(p_reason)) then raise exception 'Idempotency key is already bound to a different provider fee'; end if;
  return v_adj;
 end if;
 v_account:=case p_tender_type when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end;
 insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,v_sale.outlet_id,'JRN-PFADJ-'||replace(gen_random_uuid()::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,'provider_fee_adjustment',gen_random_uuid(),'Pengakuan piutang biaya provider pasca settlement',p_amount,p_amount,jsonb_build_object('sale_id',p_sale_id,'brand_id',p_brand_id,'settlement_id',v_set.id,'reference',p_reference,'reason',p_reason),auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values
 (v_org,v_journal,1,public.finance_account_id('1060'),'Piutang biaya provider kepada brand',p_amount,0),
 (v_org,v_journal,2,public.finance_account_id(v_account),'Koreksi biaya provider pasca settlement',0,p_amount);
 insert into public.provider_fee_adjustments(organization_id,brand_id,sale_id,settlement_id,fee_amount,tender_type,provider_reference,evidence_path,reason,journal_id,idempotency_key,created_by)
 values(v_org,p_brand_id,p_sale_id,v_set.id,p_amount,p_tender_type,btrim(p_reference),p_evidence_path,btrim(p_reason),v_journal,p_idempotency_key,auth.uid()) returning id into v_adj;
 return v_adj;
end; $$;

create or replace function public.apply_provider_fee_adjustment_to_settlement(p_adjustment_id uuid,p_settlement_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_adj public.provider_fee_adjustments%rowtype; v_set public.brand_settlements%rowtype; v_source public.brand_settlements%rowtype; v_journal uuid;
begin
 if auth.uid() is null or not public.has_permission('finance.provider_fee.adjust') then raise exception 'Provider fee adjustment permission required' using errcode='42501'; end if;
 select * into v_adj from public.provider_fee_adjustments where organization_id=v_org and id=p_adjustment_id for update;
 select * into v_set from public.brand_settlements where organization_id=v_org and id=p_settlement_id for update;
 select * into v_source from public.brand_settlements where organization_id=v_org and id=v_adj.settlement_id;
 if v_adj.id is not null and v_set.id is not null and exists(select 1 from public.brand_settlement_fee_adjustment_lines where organization_id=v_org and adjustment_id=v_adj.id and settlement_id=v_set.id) then return; end if;
 if v_adj.id is null or v_set.id is null or v_source.id is null or v_adj.status<>'open' or v_set.status not in ('prepared','approved') or v_adj.brand_id<>v_set.brand_id or v_set.period_start<=v_source.period_end then raise exception 'Adjustment and eligible same-brand settlement are required'; end if;
 if v_set.total_due<=v_adj.fee_amount then raise exception 'Adjustment would make settlement non-positive'; end if;
 insert into public.journal_entries(organization_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,'JRN-PFAPPLY-'||replace(gen_random_uuid()::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,'manual_adjustment',gen_random_uuid(),'Penerapan piutang biaya provider pada settlement brand',v_adj.fee_amount,v_adj.fee_amount,jsonb_build_object('adjustment_id',v_adj.id,'settlement_id',v_set.id),auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values
 (v_org,v_journal,1,public.finance_account_id('2010'),'Pengurangan utang brand',v_adj.fee_amount,0),
 (v_org,v_journal,2,public.finance_account_id('1060'),'Pelunasan piutang biaya provider',0,v_adj.fee_amount);
 insert into public.brand_settlement_fee_adjustment_lines(organization_id,settlement_id,adjustment_id,amount) values(v_org,v_set.id,v_adj.id,v_adj.fee_amount);
 update public.brand_settlements set post_settlement_fee_adjustments=post_settlement_fee_adjustments+v_adj.fee_amount,total_due=total_due-v_adj.fee_amount,status='prepared',approval_reason=null,approved_by=null,approved_at=null where id=v_set.id;
 update public.provider_fee_adjustments set status='applied',applied_at=now() where id=v_adj.id;
end; $$;

create or replace function public.apply_brand_return_adjustment_to_settlement(p_adjustment_id uuid,p_settlement_id uuid)
returns numeric language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_adj public.brand_return_adjustments%rowtype; v_set public.brand_settlements%rowtype; v_source public.brand_settlements%rowtype; v_ret public.customer_returns%rowtype; v_sale public.sales%rowtype; v_journal uuid; v_apply numeric(20,4);
begin
 if auth.uid() is null or not public.has_permission('finance.provider_fee.adjust') then raise exception 'Brand return settlement adjustment permission required' using errcode='42501'; end if;
 select * into v_adj from public.brand_return_adjustments where organization_id=v_org and id=p_adjustment_id for update;
 select * into v_set from public.brand_settlements where organization_id=v_org and id=p_settlement_id for update;
 select * into v_ret from public.customer_returns where organization_id=v_org and id=v_adj.return_id;
 select * into v_sale from public.sales where organization_id=v_org and id=v_ret.sale_id;
 if v_adj.source_settlement_id is not null then select * into v_source from public.brand_settlements where organization_id=v_org and id=v_adj.source_settlement_id; end if;
 if v_adj.id is not null and v_set.id is not null and exists(select 1 from public.brand_settlement_return_adjustment_lines where organization_id=v_org and adjustment_id=v_adj.id and settlement_id=v_set.id) then return 0; end if;
 if v_adj.id is null or v_set.id is null or v_ret.id is null or v_sale.id is null or v_adj.status not in ('open','partially_applied') or v_set.status not in ('prepared','approved') or v_adj.brand_id<>v_set.brand_id then raise exception 'Open brand return receivable and same-brand prepared settlement are required'; end if;
 if v_adj.source_settlement_id is not null and (v_source.id is null or v_source.status<>'paid' or v_set.period_start<=v_source.period_end) then raise exception 'Return from a paid settlement can only be applied to a later settlement'; end if;
 if v_adj.source_settlement_id is null and not exists(select 1 from public.brand_settlement_lines bsl where bsl.organization_id=v_org and bsl.settlement_id=v_set.id and bsl.sale_id=v_ret.sale_id) and v_set.period_start<=date_trunc('month',(v_sale.paid_at at time zone 'Asia/Jakarta')::date)::date then raise exception 'Return receivable must be applied to a settlement containing the sale or a later period'; end if;
 v_apply:=least(v_adj.amount-v_adj.applied_amount,greatest(v_set.total_due-0.01,0));
 if v_apply<=0 then raise exception 'No positive settlement balance remains for this return adjustment'; end if;
 insert into public.journal_entries(organization_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,'JRN-BRRET-APPLY-'||replace(gen_random_uuid()::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,'manual_adjustment',gen_random_uuid(),'Penerapan piutang retur brand pada settlement',v_apply,v_apply,jsonb_build_object('return_adjustment_id',v_adj.id,'settlement_id',v_set.id,'applied_amount',v_apply),auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values
 (v_org,v_journal,1,public.finance_account_id('2010'),'Pengurangan utang brand untuk retur',v_apply,0),
 (v_org,v_journal,2,public.finance_account_id('1070'),'Pelunasan piutang retur brand',0,v_apply);
 insert into public.brand_settlement_return_adjustment_lines(organization_id,settlement_id,adjustment_id,amount,journal_id) values(v_org,v_set.id,v_adj.id,v_apply,v_journal);
 update public.brand_settlements set return_adjustments=return_adjustments+v_apply,total_due=total_due-v_apply,status='prepared',approval_reason=null,approved_by=null,approved_at=null where id=v_set.id;
 update public.brand_return_adjustments set applied_amount=applied_amount+v_apply,status=case when applied_amount+v_apply>=amount then 'applied' else 'partially_applied' end,applied_at=case when applied_amount+v_apply>=amount then now() else applied_at end where id=v_adj.id;
 return v_apply;
end; $$;

-- ---------------------------------------------------------------------------
-- D. Scheduled consignment expiry notifications (in-app, auditable queue)
-- ---------------------------------------------------------------------------
create table if not exists public.operational_notifications(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 recipient_user_id uuid not null references auth.users(id) on delete restrict, notification_type text not null,
 entity_id uuid not null, alert_bucket text not null, title text not null, body text not null,
 scheduled_for date not null, read_at timestamptz, created_at timestamptz not null default now(),
 unique(organization_id,recipient_user_id,notification_type,entity_id,alert_bucket,scheduled_for)
);
alter table public.operational_notifications enable row level security;
revoke all on public.operational_notifications from public,anon,authenticated;
grant select on public.operational_notifications to authenticated;
grant update(read_at) on public.operational_notifications to authenticated;
drop policy if exists operational_notifications_own_read on public.operational_notifications;
create policy operational_notifications_own_read on public.operational_notifications for select to authenticated
using(organization_id=public.current_user_org_id() and recipient_user_id=auth.uid());
drop policy if exists operational_notifications_own_mark_read on public.operational_notifications;
create policy operational_notifications_own_mark_read on public.operational_notifications for update to authenticated
using(organization_id=public.current_user_org_id() and recipient_user_id=auth.uid()) with check(organization_id=public.current_user_org_id() and recipient_user_id=auth.uid());

create or replace function public.enqueue_consignment_expiry_notifications(p_run_date date default (now() at time zone 'Asia/Jakarta')::date)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare v_count integer;
begin
 if p_run_date is null then raise exception 'Notification run date is required'; end if;
 if coalesce(current_setting('request.jwt.claim.role',true),'') not in ('service_role','postgres') and session_user<>'postgres' then raise exception 'Scheduler role required' using errcode='42501'; end if;
 insert into public.operational_notifications(organization_id,recipient_user_id,notification_type,entity_id,alert_bucket,title,body,scheduled_for)
 select a.organization_id,u.user_id,'consignment_expiry',a.lot_id,
  case when (a.expires_at at time zone 'Asia/Jakarta')::date-p_run_date<=0 then 'overdue' when (a.expires_at at time zone 'Asia/Jakarta')::date-p_run_date<=3 then 'd3' else 'd7' end,
  case when (a.expires_at at time zone 'Asia/Jakarta')::date-p_run_date<0 then 'Konsinyasi melewati jatuh tempo' when (a.expires_at at time zone 'Asia/Jakarta')::date=p_run_date then 'Konsinyasi jatuh tempo hari ini' else 'Konsinyasi mendekati jatuh tempo' end,
  'Lot '||a.lot_id::text||' tersisa '||a.remaining_qty::text||' unit; jatuh tempo '||(a.expires_at at time zone 'Asia/Jakarta')::date::text,
  p_run_date
 from public.consignment_expiry_alerts a join public.user_profiles u on u.organization_id=a.organization_id and u.is_active and u.role in ('owner','admin','supervisor')
 where a.remaining_qty>0 and (a.expires_at at time zone 'Asia/Jakarta')::date<=p_run_date+7 and (a.expires_at at time zone 'Asia/Jakarta')::date>=p_run_date-30
 on conflict do nothing;
 get diagnostics v_count=row_count; return v_count;
end; $$;
revoke all on function public.enqueue_consignment_expiry_notifications(date) from public,anon,authenticated;
grant execute on function public.enqueue_consignment_expiry_notifications(date) to service_role;

-- Install a daily 07:10 Asia/Jakarta schedule only when pg_cron is available.
do $$
begin
 if exists(select 1 from pg_available_extensions where name='pg_cron') then
  begin
   execute 'create extension if not exists pg_cron';
   if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='bcm-consignment-expiry-notifications';
    perform cron.schedule('bcm-consignment-expiry-notifications','10 0 * * *',$job$select public.enqueue_consignment_expiry_notifications((now() at time zone 'Asia/Jakarta')::date);$job$);
   end if;
  exception when others then raise notice 'pg_cron unavailable; configure external daily scheduler to invoke enqueue_consignment_expiry_notifications as service_role: %',sqlerrm;
  end;
 end if;
end $$;

-- Read notifications via RLS only; never expose queue mutation to browser clients.
create index if not exists operational_notifications_recipient_idx on public.operational_notifications(organization_id,recipient_user_id,created_at desc);
create index if not exists customer_returns_sale_idx on public.customer_returns(organization_id,sale_id,created_at desc);
create index if not exists provider_fee_adjustments_brand_status_idx on public.provider_fee_adjustments(organization_id,brand_id,status,created_at);
create index if not exists brand_return_adjustments_status_idx on public.brand_return_adjustments(organization_id,brand_id,status,created_at);

-- RPC grants
revoke all on function public.request_customer_return(uuid,text,text,text,jsonb,uuid) from public,anon;
revoke all on function public.approve_customer_return(uuid,text,text) from public,anon;
revoke all on function public.record_customer_refund_payout(uuid,text,text,text,uuid) from public,anon;
revoke all on function public.record_post_settlement_provider_fee(uuid,uuid,text,numeric,text,text,text,text) from public,anon;
revoke all on function public.apply_provider_fee_adjustment_to_settlement(uuid,uuid) from public,anon;
revoke all on function public.apply_brand_return_adjustment_to_settlement(uuid,uuid) from public,anon;
grant execute on function public.request_customer_return(uuid,text,text,text,jsonb,uuid) to authenticated;
grant execute on function public.approve_customer_return(uuid,text,text) to authenticated;
grant execute on function public.record_customer_refund_payout(uuid,text,text,text,uuid) to authenticated;
grant execute on function public.record_post_settlement_provider_fee(uuid,uuid,text,numeric,text,text,text,text) to authenticated;
grant execute on function public.apply_provider_fee_adjustment_to_settlement(uuid,uuid) to authenticated;
grant execute on function public.apply_brand_return_adjustment_to_settlement(uuid,uuid) to authenticated;

-- Protect financial facts and settlement adjustment lines; only explicit state transitions are allowed.
create or replace function public.guard_customer_return_mutation()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='DELETE' then raise exception 'Customer return history is immutable'; end if;
 if new.organization_id<>old.organization_id or new.outlet_id<>old.outlet_id or new.sale_id<>old.sale_id or new.return_number<>old.return_number or new.resolution<>old.resolution or new.refund_amount<>old.refund_amount or new.exchange_sale_id is distinct from old.exchange_sale_id or new.requested_by<>old.requested_by or new.created_at<>old.created_at then raise exception 'Customer return facts are immutable'; end if;
 if old.status='requested' and new.status not in ('requested','approved_pending_payout','rejected') then raise exception 'Invalid return status transition'; end if;
 if old.status='approved_pending_payout' and new.status not in ('approved_pending_payout','refunded','exchanged') then raise exception 'Invalid refund status transition'; end if;
 if old.status in ('refunded','exchanged','rejected') and new.status<>old.status then raise exception 'Final return status is immutable'; end if;
 return new;
end; $$;
drop trigger if exists customer_returns_guard on public.customer_returns;
create trigger customer_returns_guard before update or delete on public.customer_returns for each row execute function public.guard_customer_return_mutation();
create or replace function public.prevent_settlement_fee_adjustment_mutation()
returns trigger language plpgsql set search_path=public,pg_temp as $$ begin raise exception 'Settlement fee adjustment lines are immutable'; end; $$;
drop trigger if exists settlement_fee_adjustment_lines_immutable on public.brand_settlement_fee_adjustment_lines;
create trigger settlement_fee_adjustment_lines_immutable before update or delete on public.brand_settlement_fee_adjustment_lines for each row execute function public.prevent_settlement_fee_adjustment_mutation();
drop trigger if exists settlement_return_adjustment_lines_immutable on public.brand_settlement_return_adjustment_lines;
create trigger settlement_return_adjustment_lines_immutable before update or delete on public.brand_settlement_return_adjustment_lines for each row execute function public.prevent_settlement_fee_adjustment_mutation();

-- Audit trails for all new financial and operational records.
create trigger customer_returns_audit after insert or update on public.customer_returns for each row execute function public.audit_row_change();
create trigger customer_return_lines_audit after insert or update on public.customer_return_lines for each row execute function public.audit_row_change();
create trigger customer_return_stock_allocations_audit after insert on public.customer_return_stock_allocations for each row execute function public.audit_row_change();
create trigger customer_refund_payouts_audit after insert or update on public.customer_refund_payouts for each row execute function public.audit_row_change();
create trigger provider_fee_adjustments_audit after insert or update on public.provider_fee_adjustments for each row execute function public.audit_row_change();
create trigger brand_return_adjustments_audit after insert or update on public.brand_return_adjustments for each row execute function public.audit_row_change();
create trigger brand_settlement_return_adjustment_lines_audit after insert on public.brand_settlement_return_adjustment_lines for each row execute function public.audit_row_change();
create trigger operational_notifications_audit after insert or update on public.operational_notifications for each row execute function public.audit_row_change();
create trigger settlement_fee_adjustment_lines_audit after insert on public.brand_settlement_fee_adjustment_lines for each row execute function public.audit_row_change();

-- Owner-managed role assignment for already authenticated organization members.
create or replace function public.set_organization_user_access(p_user_id uuid,p_role text,p_is_active boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required' using errcode='42501'; end if;
 if p_user_id is null or p_user_id=auth.uid() then raise exception 'Owner cannot modify their own access from this screen'; end if;
 if p_role not in ('admin','supervisor','cashier','staff') then raise exception 'Role must be admin, supervisor, cashier or staff'; end if;
 if p_is_active is null then raise exception 'Active state is required'; end if;
 update public.user_profiles set role=p_role,is_active=p_is_active where user_id=p_user_id and organization_id=v_org;
 if not found then raise exception 'Organization user not found'; end if;
end; $$;
revoke all on function public.set_organization_user_access(uuid,text,boolean) from public,anon;
grant execute on function public.set_organization_user_access(uuid,text,boolean) to authenticated;
