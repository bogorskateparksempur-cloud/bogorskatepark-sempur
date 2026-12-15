-- Bind POS draft idempotency keys to the immutable line payload.
-- A retry with the same key may replay only the exact same outlet, cashier session,
-- client transaction ID and normalized SKU/quantity/discount payload.
-- Existing sales and financial history are never modified.

create or replace function public.create_sale_draft_pos(
  p_outlet_id uuid,
  p_client_transaction_id text,
  p_idempotency_key text,
  p_lines jsonb,
  p_cashier_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_session public.cashier_sessions%rowtype;
  v_existing public.sales%rowtype;
  v_requested_lines jsonb;
  v_existing_lines jsonb;
  v_line_count integer;
  v_distinct_variant_count integer;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  if v_org is null or p_outlet_id is null or p_cashier_session_id is null then
    raise exception 'Organization, outlet and cashier session are required' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_client_transaction_id)),0) not between 8 and 120
     or coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then
    raise exception 'Invalid client transaction or idempotency key' using errcode='22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' then
    raise exception 'Sale lines must be a JSON array' using errcode='22023';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 50 then
    raise exception 'Sale lines must contain 1 to 50 items' using errcode='22023';
  end if;

  -- Normalize only business-significant fields. Server-calculated prices and
  -- entitlements are intentionally excluded and remain authoritative.
  select count(*),count(distinct (x.value->>'variant_id')::uuid),
         jsonb_agg(jsonb_build_object(
           'variant_id',(x.value->>'variant_id')::uuid,
           'quantity',(x.value->>'quantity')::integer,
           'discount_amount',round(coalesce(nullif(x.value->>'discount_amount','')::numeric,0),2),
           'discount_approval_id',nullif(x.value->>'discount_approval_id','')::uuid
         ) order by (x.value->>'variant_id')::uuid)
    into v_line_count,v_distinct_variant_count,v_requested_lines
    from jsonb_array_elements(p_lines) as x(value);

  if v_line_count not between 1 and 50 or v_distinct_variant_count<>v_line_count then
    raise exception 'Invalid or duplicate SKU lines in POS request' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) as x(value)
     where nullif(x.value->>'variant_id','') is null
        or coalesce((x.value->>'quantity')::integer,0)<=0
        or coalesce((x.value->>'quantity')::integer,0)>100
        or coalesce(nullif(x.value->>'discount_amount','')::numeric,0)<0
  ) then
    raise exception 'Invalid quantity or discount in POS request' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':pos:'||p_idempotency_key,0));
  select * into v_existing
    from public.sales
   where organization_id=v_org and idempotency_key=p_idempotency_key
   for update;

  if found then
    if v_existing.client_transaction_id is distinct from p_client_transaction_id
       or v_existing.cashier_user_id is distinct from auth.uid()
       or v_existing.cashier_session_id is distinct from p_cashier_session_id
       or v_existing.outlet_id is distinct from p_outlet_id then
      raise exception 'POS idempotency key belongs to another transaction, cashier session or outlet' using errcode='42501';
    end if;

    select jsonb_agg(jsonb_build_object(
      'variant_id',sl.variant_id,
      'quantity',sl.quantity,
      'discount_amount',sl.discount_amount,
      'discount_approval_id',sl.discount_approval_id
    ) order by sl.variant_id)
      into v_existing_lines
      from public.sale_lines sl
     where sl.organization_id=v_org and sl.sale_id=v_existing.id;

    if v_existing_lines is distinct from v_requested_lines then
      raise exception 'POS idempotency key is already bound to a different sale-line payload' using errcode='22023';
    end if;

    return jsonb_build_object(
      'sale_id',v_existing.id,
      'transaction_number',v_existing.transaction_number,
      'status',v_existing.status,
      'payment_state',v_existing.payment_state,
      'replayed',true
    );
  end if;

  if exists(
    select 1 from public.sales
     where organization_id=v_org and client_transaction_id=p_client_transaction_id
  ) then
    raise exception 'Client transaction ID is already bound to another request' using errcode='23505';
  end if;

  -- Only a genuinely new sale requires an open cashier session. A matching
  -- replay above is safe after a lost response or subsequent session closure.
  select * into v_session
    from public.cashier_sessions
   where id=p_cashier_session_id
     and organization_id=v_org
     and outlet_id=p_outlet_id
     and cashier_user_id=auth.uid()
     and status='open'
   for update;
  if not found then
    raise exception 'An open cashier session owned by the current user is required' using errcode='42501';
  end if;

  return public.create_sale_draft(
    p_outlet_id,
    p_client_transaction_id,
    p_idempotency_key,
    p_lines,
    p_cashier_session_id
  );
end;
$$;

revoke all on function public.create_sale_draft_pos(uuid,text,text,jsonb,uuid) from public,anon;
grant execute on function public.create_sale_draft_pos(uuid,text,text,jsonb,uuid) to authenticated;
comment on function public.create_sale_draft_pos(uuid,text,text,jsonb,uuid) is
  'Creates a server-priced POS draft and permits idempotent replay only when cashier, session, outlet, client ID and normalized line payload all match.';


-- Publish the final schema floor only after the payload-binding and update-guard
-- migrations are installed. Clients fail closed until this revision is present.
create or replace function public.get_pos_integration_contract()
returns jsonb
language plpgsql
stable
security definer
set search_path=public,pg_temp
as $$
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'POS integration access requires an authenticated sales operator'
      using errcode='42501';
  end if;
  return jsonb_build_object(
    'contract_id','bcm.pos',
    'contract_version',1,
    'server_release','0.7.14',
    'schema_revision',24,
    'minimum_schema_revision',24,
    'minimum_client_contract_version',1,
    'business_rules',jsonb_build_object(
      'brand_share_percent',85,
      'store_share_percent',15,
      'allocation_basis','original_price',
      'offline_payment_allowed',false,
      'offline_stock_mutation_allowed',false
    ),
    'capabilities',jsonb_build_array(
      'cashier_session_scoping',
      'sale_draft_idempotency_payload_binding',
      'payment_idempotency_payload_binding',
      'cross_table_provider_reference_guard',
      'provider_reference_update_guard',
      'finalization_replay_after_session_close',
      'atomic_stock_and_journal_finalization',
      'server_authoritative_price_and_stock',
      'offline_draft_only'
    ),
    'read_models',jsonb_build_object(
      'outlets',jsonb_build_array('id','is_active'),
      'products',jsonb_build_array('id','product_name','is_active'),
      'product_variants',jsonb_build_array('id','sku','barcode','variant_name','is_active','product_id','brand_id'),
      'product_prices',jsonb_build_array('variant_id','selling_price','effective_from','effective_until'),
      'sellable_inventory_balances',jsonb_build_array('variant_id','outlet_id','available_qty'),
      'cashier_sessions',jsonb_build_array('id','outlet_id','cashier_user_id','opening_cash','opened_at','status'),
      'sales',jsonb_build_array('id','outlet_id','cashier_user_id','cashier_session_id','transaction_number','status','payment_state','amount_due','created_at','store_share','brand_payable'),
      'unresolved_sale_payment_attempts',jsonb_build_array('id','sale_id','tender_type','amount','provider_reference','created_at'),
      'sale_lines',jsonb_build_array('id','sale_id','variant_id','brand_id','sku_snapshot','product_snapshot','quantity','original_unit_price','discount_amount','customer_line_amount'),
      'sale_payments',jsonb_build_array('id','sale_id','tender_type','amount','provider_reference','status','created_at'),
      'sale_receipt_print_events',jsonb_build_array('id','sale_id')
    ),
    'enums',jsonb_build_object(
      'payment_tenders',jsonb_build_array('cash','edc','qris','bank_transfer','e_wallet','virtual_account'),
      'payment_statuses',jsonb_build_array('pending','authorized','paid','failed','expired','unknown','reversed','refund_pending','refunded'),
      'sale_statuses',jsonb_build_array('pending_payment','paid','cancelled','reversal_pending','reversed'),
      'payment_states',jsonb_build_array('pending','authorized','paid','unknown','failed','expired','reversed','refund_pending','refunded'),
      'cashier_session_statuses',jsonb_build_array('open','closed')
    ),
    'required_rpcs',jsonb_build_array(
      'get_pos_integration_contract',
      'open_cashier_session',
      'close_cashier_session',
      'create_sale_draft_pos',
      'record_sale_payment',
      'finalize_paid_sale',
      'reconcile_unknown_sale_payment',
      'record_sale_receipt_print'
    ),
    'retry_policy',jsonb_build_object(
      'reuse_idempotency_key_after_timeout',true,
      'never_generate_new_key_for_ambiguous_request',true,
      'payload_mismatch_is_terminal',true,
      'payment_must_not_be_replayed_with_modified_payload',true
    )
  );
end;
$$;


-- A finalization response can be lost after the database transaction commits.
-- Let the originating cashier safely confirm the already-paid result even if
-- the session has since closed; new finalizations still require an open session.
create or replace function public.finalize_paid_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_line record; v_lot record; v_paid numeric(18,2); v_key text; v_to_consume bigint; v_take bigint;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;

  if v_sale.status='paid' then
    if public.current_user_role()='cashier' and
       (v_sale.cashier_user_id is distinct from auth.uid() or v_sale.cashier_session_id is null) then
      raise exception 'Cashier can replay only their own finalized sale' using errcode='42501';
    end if;
    return jsonb_build_object('sale_id',p_sale_id,'status','paid','replayed',true);
  end if;

  perform public.assert_cashier_sale_access(p_sale_id);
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
  perform public.post_paid_sale_journal(p_sale_id);
  return jsonb_build_object('sale_id',p_sale_id,'status','paid','paid_at',now(),'replayed',false);
end;
$$;
