-- Enforce BCM's one-active-physical-store rule in the database.
-- The preflight deliberately fails without changing rows if legacy data contains
-- multiple active outlets for an organization; resolve those records with owner
-- approval before retrying this migration.

do $$
begin
  if exists (
    select 1
      from public.outlets
     where is_active
     group by organization_id
    having count(*) > 1
  ) then
    raise exception
      'BCM single-store invariant blocked: more than one active outlet exists for an organization. Review and deactivate duplicates only after business-owner approval; no outlet rows were changed.';
  end if;
end;
$$;

create unique index if not exists outlets_one_active_per_organization
  on public.outlets (organization_id)
  where is_active = true;

-- Publish the new invariant as a mandatory backend capability. The POS clients
-- must fail closed until this migration is present. Financial and schema data
-- contracts from revision 24 are otherwise unchanged.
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
    'server_release','0.7.18',
    'schema_revision',25,
    'minimum_schema_revision',25,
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
