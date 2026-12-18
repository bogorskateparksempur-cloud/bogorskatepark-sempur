-- BCM POS contract revision 26: server-computed operational sales summary (additive).
--
-- Why this exists
--   The cashier terminal used to rebuild its daily summary from table reads. An electronic payment (QRIS, transfer, ...)
--   that the owner reconciled as paid keeps its sale_payments row at status 'unknown'; the verdict lives in the
--   owner-only sale_payment_reconciliations table, which a cashier cannot read. The terminal therefore could not tell
--   a reconciled payment from a failed one, counted it as not verified and raised a false
--   "payment totals do not match" alert for a sale that CORE (and the journal) treat as correctly paid.
--
-- What it does
--   get_pos_operational_sales_summary(outlet, business_date) computes the day's figures on the server with the
--   canonical rule used for journal posting (sale_verified_tender_totals: verified cash/electronic payments plus
--   unknown payments resolved as paid by an immutable reconciliation). Visibility is exactly the sales_scoped_read
--   policy: owner/admin/supervisor see every sale of the outlet, a cashier only their own.
--   The business day is the Asia/Jakarta calendar day (UTC+7, no DST).
--
-- Compatibility
--   Purely additive: no table, column, grant or existing function behaviour changes. Revision-25 clients keep working.
--   The contract publishes the new capability and RPC; POS clients that need the summary must require revision 26.
--   server_release is informational and names the CORE release that last changed this contract.

create or replace function public.get_pos_operational_sales_summary(
  p_outlet_id uuid,
  p_business_date date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_date date;
  v_start timestamptz;
  v_end timestamptz;
  v_count integer;
  v_gross numeric;
  v_units numeric;
  v_verified numeric;
  v_breakdown jsonb;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.operate') then
    raise exception 'POS summary requires an authenticated sales operator'
      using errcode = '42501';
  end if;
  if p_outlet_id is null
     or not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;

  v_date := coalesce(p_business_date, v_today);
  if v_date < date '2020-01-01' or v_date > v_today + 1 then
    raise exception 'Business date is out of range' using errcode = '22023';
  end if;
  v_start := v_date::timestamp at time zone 'Asia/Jakarta';
  v_end := (v_date + 1)::timestamp at time zone 'Asia/Jakarta';

  with visible as (
    select s.id, s.amount_due
      from public.sales s
     where s.organization_id = v_org
       and s.outlet_id = p_outlet_id
       and s.status = 'paid'
       and s.payment_state = 'paid'
       and s.paid_at >= v_start
       and s.paid_at < v_end
       and (
         public.is_owner()
         or public.current_user_role() in ('admin', 'supervisor')
         or s.cashier_user_id = auth.uid()
       )
  ),
  units as (
    select coalesce(sum(sl.quantity), 0) as total
      from public.sale_lines sl
      join visible v on v.id = sl.sale_id
     where sl.organization_id = v_org
  ),
  tenders as (
    select t.tender_type, sum(t.verified_amount) as amount
      from visible v
     cross join lateral public.sale_verified_tender_totals(v.id) t
     group by t.tender_type
  )
  select (select count(*) from visible),
         (select coalesce(sum(amount_due), 0) from visible),
         (select total from units),
         (select coalesce(sum(amount), 0) from tenders),
         (select coalesce(jsonb_agg(jsonb_build_object('tender', tender_type, 'amount', round(amount, 2)) order by tender_type), '[]'::jsonb) from tenders)
    into v_count, v_gross, v_units, v_verified, v_breakdown;

  return jsonb_build_object(
    'business_date', v_date,
    'range_start', v_start,
    'range_end', v_end,
    'outlet_id', p_outlet_id,
    'transaction_count', v_count,
    'gross_sales', round(v_gross, 2),
    'units_sold', v_units,
    'verified_tender_total', round(v_verified, 2),
    'payment_totals_reconciled', abs(v_verified - v_gross) < 0.01,
    'payment_breakdown', v_breakdown,
    'generated_at', now()
  );
end;
$$;

revoke all on function public.get_pos_operational_sales_summary(uuid, date) from public, anon;
grant execute on function public.get_pos_operational_sales_summary(uuid, date) to authenticated;
comment on function public.get_pos_operational_sales_summary(uuid, date) is
  'BCM POS contract revision 26. Server-computed daily sales summary for the caller''s visible sales (Asia/Jakarta business day) using the canonical verified-tender rule.';

-- Publish revision 26. Everything except the revision numbers, server_release, the new capability and the new
-- required RPC is identical to revision 25.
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
    'server_release','0.7.23',
    'schema_revision',26,
    'minimum_schema_revision',26,
    'minimum_client_contract_version',1,
    'business_rules',jsonb_build_object(
      'brand_share_percent',85,
      'store_share_percent',15,
      'allocation_basis','original_price',
      'offline_payment_allowed',false,
      'offline_stock_mutation_allowed',false
    ),
    'capabilities',jsonb_build_array(
      'single_active_store_per_organization',
      'cashier_session_scoping',
      'sale_draft_idempotency_payload_binding',
      'payment_idempotency_payload_binding',
      'cross_table_provider_reference_guard',
      'provider_reference_update_guard',
      'finalization_replay_after_session_close',
      'atomic_stock_and_journal_finalization',
      'server_authoritative_price_and_stock',
      'offline_draft_only',
      'operational_sales_summary_rpc'
    ),
    'read_models',jsonb_build_object(
      'outlets',jsonb_build_array('id','is_active'),
      'brands',jsonb_build_array('id','name','brand_code','is_active'),
      'brand_contracts',jsonb_build_array('id','brand_id','status','starts_on','ends_on'),
      'products',jsonb_build_array('id','product_name','is_active'),
      'product_variants',jsonb_build_array('id','sku','barcode','variant_name','is_active','product_id','brand_id'),
      'product_prices',jsonb_build_array('variant_id','selling_price','effective_from','effective_until'),
      'variant_active_prices',jsonb_build_array('variant_id','selling_price','effective_from'),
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
      'record_sale_receipt_print',
      'get_pos_operational_sales_summary'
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

comment on function public.get_pos_integration_contract() is
  'Read-only BCM POS protocol handshake (schema revision 26). Cashier clients must validate contract_version and required capabilities before POS writes.';
