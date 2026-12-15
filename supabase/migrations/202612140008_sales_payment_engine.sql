-- BCM Phase 3: server-authoritative sales, brand-funded discounts and payment lifecycle.
-- Additive only. Review and apply to a disposable Supabase project before any production use.

create table if not exists public.brand_discount_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null,
  variant_id uuid not null,
  approved_discount numeric(18,2) not null check (approved_discount >= 0),
  valid_from timestamptz not null,
  valid_until timestamptz,
  approval_reference text not null,
  evidence_path text not null,
  approved_by_brand_name text not null,
  status text not null default 'approved' check (status in ('approved','revoked','expired')),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id,id),
  foreign key (organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
  foreign key (organization_id,variant_id) references public.product_variants(organization_id,id) on delete restrict,
  check (valid_until is null or valid_until > valid_from)
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  transaction_number text not null,
  client_transaction_id text not null,
  idempotency_key text not null,
  status text not null default 'pending_payment' check (status in ('pending_payment','paid','cancelled','reversal_pending','reversed')),
  payment_state text not null default 'pending' check (payment_state in ('pending','authorized','paid','failed','expired','unknown','reversed','refund_pending','refunded')),
  subtotal numeric(18,2) not null check (subtotal > 0),
  discount_total numeric(18,2) not null default 0 check (discount_total >= 0),
  amount_due numeric(18,2) not null check (amount_due > 0),
  brand_payable numeric(18,4) not null check (brand_payable >= 0),
  store_share numeric(18,4) not null check (store_share >= 0),
  currency text not null default 'IDR' check (currency = 'IDR'),
  rule_snapshot jsonb not null,
  cashier_user_id uuid references auth.users(id) on delete restrict,
  cashier_session_id uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id,id),
  unique (organization_id,transaction_number),
  unique (organization_id,client_transaction_id),
  unique (organization_id,idempotency_key),
  foreign key (organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict
);

create table if not exists public.sale_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sale_id uuid not null,
  variant_id uuid not null,
  brand_id uuid not null,
  sku_snapshot text not null,
  product_snapshot text not null,
  quantity integer not null check (quantity > 0),
  original_unit_price numeric(18,2) not null check (original_unit_price > 0),
  discount_amount numeric(18,2) not null default 0 check (discount_amount >= 0),
  customer_line_amount numeric(18,2) not null check (customer_line_amount > 0),
  brand_entitlement numeric(18,4) not null check (brand_entitlement >= 0),
  store_share numeric(18,4) not null check (store_share >= 0),
  discount_approval_id uuid,
  created_at timestamptz not null default now(),
  unique (organization_id,id),
  foreign key (organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
  foreign key (organization_id,variant_id) references public.product_variants(organization_id,id) on delete restrict,
  foreign key (organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
  foreign key (organization_id,discount_approval_id) references public.brand_discount_approvals(organization_id,id) on delete restrict
);

create table if not exists public.sale_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sale_id uuid not null,
  tender_type text not null check (tender_type in ('cash','edc','qris','bank_transfer','e_wallet','virtual_account')),
  status text not null check (status in ('pending','authorized','paid','failed','expired','unknown','reversed','refund_pending','refunded')),
  amount numeric(18,2) not null check (amount > 0),
  provider_name text,
  provider_reference text,
  evidence_path text,
  idempotency_key text not null,
  verified_at timestamptz,
  verification_source text,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id,id),
  unique (organization_id,idempotency_key),
  foreign key (organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
  check (status <> 'paid' or (verified_at is not null and verification_source is not null))
);

create table if not exists public.sale_payment_reconciliations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sale_id uuid not null,
  payment_id uuid not null,
  resolution_status text not null check (resolution_status in ('paid','failed','expired','reversed')) ,
  provider_reference text,
  verification_source text not null,
  evidence_path text not null,
  resolution_note text not null,
  idempotency_key text not null,
  resolved_by uuid not null references auth.users(id) on delete restrict,
  resolved_at timestamptz not null default now(),
  unique (organization_id,id),
  unique (organization_id,payment_id),
  unique (organization_id,idempotency_key),
  foreign key (organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
  foreign key (organization_id,payment_id) references public.sale_payments(organization_id,id) on delete restrict
);

create table if not exists public.sale_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sale_id uuid not null,
  event_type text not null check (event_type in ('created','payment_recorded','payment_unknown','paid','cancelled','reversal_requested','reversed')),
  event_data jsonb not null default '{}'::jsonb,
  actor_user_id uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (organization_id,sale_id) references public.sales(organization_id,id) on delete restrict
);

create or replace view public.sellable_inventory_balances
with (security_invoker = true)
as
select l.organization_id,l.outlet_id,l.variant_id,sum(x.remaining_qty)::bigint as available_qty
from public.inventory_lots l
join lateral (
  select coalesce(sum(sl.quantity_delta),0)::bigint as remaining_qty
  from public.stock_ledger sl
  where sl.organization_id=l.organization_id and sl.lot_id=l.id
) x on x.remaining_qty>0
where l.expires_at>now()
group by l.organization_id,l.outlet_id,l.variant_id;

grant select on public.sellable_inventory_balances to authenticated;
revoke all on public.sellable_inventory_balances from anon;

drop trigger if exists discount_approvals_audit on public.brand_discount_approvals;
create trigger discount_approvals_audit after insert or update on public.brand_discount_approvals for each row execute function public.audit_row_change();

create or replace function public.serialize_stock_ledger_variant_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text || ':' || new.outlet_id::text || ':' || new.variant_id::text,0));
  return new;
end;
$$;
drop trigger if exists stock_ledger_serialize_variant on public.stock_ledger;
create trigger stock_ledger_serialize_variant before insert on public.stock_ledger for each row execute function public.serialize_stock_ledger_variant_mutation();

create index if not exists sales_org_created_idx on public.sales(organization_id,created_at desc);
create index if not exists sales_outlet_status_idx on public.sales(organization_id,outlet_id,status,created_at desc);
create index if not exists sale_lines_sale_idx on public.sale_lines(organization_id,sale_id);
create index if not exists sale_payments_sale_idx on public.sale_payments(organization_id,sale_id,created_at);

alter table public.brand_discount_approvals enable row level security;
alter table public.sales enable row level security;
alter table public.sale_lines enable row level security;
alter table public.sale_payments enable row level security;
alter table public.sale_payment_reconciliations enable row level security;
alter table public.sale_events enable row level security;

drop policy if exists brand_discount_approval_owner_read on public.brand_discount_approvals;
create policy brand_discount_approval_owner_read on public.brand_discount_approvals for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists sales_owner_read on public.sales;
create policy sales_owner_read on public.sales for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists sale_lines_owner_read on public.sale_lines;
create policy sale_lines_owner_read on public.sale_lines for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists sale_payments_owner_read on public.sale_payments;
create policy sale_payments_owner_read on public.sale_payments for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists sale_payment_reconciliations_owner_read on public.sale_payment_reconciliations;
create policy sale_payment_reconciliations_owner_read on public.sale_payment_reconciliations for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());
drop policy if exists sale_events_owner_read on public.sale_events;
create policy sale_events_owner_read on public.sale_events for select to authenticated
using (organization_id = public.current_user_org_id() and public.is_owner());

create or replace function public.prevent_sale_fact_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin raise exception 'Sales facts are append-only; use an authorized compensating workflow'; end;
$$;
drop trigger if exists sale_lines_no_mutation on public.sale_lines;
create trigger sale_lines_no_mutation before update or delete on public.sale_lines for each row execute function public.prevent_sale_fact_mutation();
drop trigger if exists sale_payments_no_mutation on public.sale_payments;
create trigger sale_payments_no_mutation before update or delete on public.sale_payments for each row execute function public.prevent_sale_fact_mutation();
drop trigger if exists sale_payment_reconciliations_no_mutation on public.sale_payment_reconciliations;
create trigger sale_payment_reconciliations_no_mutation before update or delete on public.sale_payment_reconciliations for each row execute function public.prevent_sale_fact_mutation();
drop trigger if exists sale_events_no_mutation on public.sale_events;
create trigger sale_events_no_mutation before update or delete on public.sale_events for each row execute function public.prevent_sale_fact_mutation();
drop trigger if exists sales_no_delete on public.sales;
create trigger sales_no_delete before delete on public.sales for each row execute function public.prevent_sale_fact_mutation();

create or replace function public.create_brand_discount_approval(
  p_variant_id uuid,
  p_approved_discount numeric,
  p_valid_from timestamptz,
  p_valid_until timestamptz,
  p_approval_reference text,
  p_evidence_path text,
  p_approved_by_brand_name text
)
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_brand uuid; v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_approved_discount<=0 or p_approved_discount>9999999999999999 then raise exception 'Invalid approved discount'; end if;
  if p_valid_from is null or (p_valid_until is not null and p_valid_until<=p_valid_from) then raise exception 'Invalid approval validity'; end if;
  if coalesce(length(btrim(p_approval_reference)),0)<3 or coalesce(length(btrim(p_evidence_path)),0)<3 or coalesce(length(btrim(p_approved_by_brand_name)),0)<2 then
    raise exception 'Brand approval reference, evidence and approver are required';
  end if;
  select brand_id into v_brand from public.product_variants where id=p_variant_id and organization_id=v_org and is_active;
  if v_brand is null then raise exception 'Active variant not found'; end if;
  insert into public.brand_discount_approvals(organization_id,brand_id,variant_id,approved_discount,valid_from,valid_until,approval_reference,evidence_path,approved_by_brand_name,created_by)
  values(v_org,v_brand,p_variant_id,p_approved_discount,p_valid_from,p_valid_until,btrim(p_approval_reference),btrim(p_evidence_path),btrim(p_approved_by_brand_name),auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.revoke_brand_discount_approval(p_approval_id uuid,p_reason text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if coalesce(length(btrim(p_reason)),0)<8 then raise exception 'Revocation reason is required'; end if;
  update public.brand_discount_approvals set status='revoked'
  where id=p_approval_id and organization_id=public.current_user_org_id() and status='approved';
  if not found then raise exception 'Active approval not found'; end if;
end;
$$;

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
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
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
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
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

create or replace function public.reconcile_unknown_sale_payment(
  p_payment_id uuid,
  p_resolution_status text,
  p_provider_reference text,
  p_verification_source text,
  p_evidence_path text,
  p_resolution_note text,
  p_idempotency_key text
)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_payment public.sale_payments%rowtype; v_sale public.sales%rowtype; v_verified numeric(18,2); v_reconciliation_id uuid; v_existing_payment_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_resolution_status not in ('paid','failed','expired','reversed') then raise exception 'Invalid reconciliation result'; end if;
  if coalesce(length(btrim(p_verification_source)),0)<3 or coalesce(length(btrim(p_evidence_path)),0)<3 or coalesce(length(btrim(p_resolution_note)),0)<8 then raise exception 'Trusted source, evidence and resolution note are required'; end if;
  if coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then raise exception 'Invalid reconciliation idempotency key'; end if;
  select * into v_payment from public.sale_payments where id=p_payment_id and organization_id=v_org for update;
  if not found or v_payment.status<>'unknown' then raise exception 'Unknown payment attempt not found'; end if;
  select id,payment_id into v_reconciliation_id,v_existing_payment_id from public.sale_payment_reconciliations where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing_payment_id<>p_payment_id then raise exception 'Reconciliation idempotency key is already bound to another payment'; end if;
    return jsonb_build_object('reconciliation_id',v_reconciliation_id,'replayed',true);
  end if;
  select * into v_sale from public.sales where id=v_payment.sale_id and organization_id=v_org for update;
  if not found or v_sale.status<>'pending_payment' then raise exception 'Sale is not awaiting payment reconciliation'; end if;
  if exists(select 1 from public.sale_payment_reconciliations where organization_id=v_org and payment_id=p_payment_id) then raise exception 'Payment attempt already reconciled'; end if;
  if p_resolution_status='paid' and nullif(btrim(p_provider_reference),'') is null then raise exception 'Verified payment requires provider/bank reference'; end if;
  insert into public.sale_payment_reconciliations(organization_id,sale_id,payment_id,resolution_status,provider_reference,verification_source,evidence_path,resolution_note,idempotency_key,resolved_by)
  values(v_org,v_sale.id,p_payment_id,p_resolution_status,nullif(btrim(p_provider_reference),''),btrim(p_verification_source),btrim(p_evidence_path),btrim(p_resolution_note),p_idempotency_key,auth.uid()) returning id into v_reconciliation_id;
  select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0)
    into v_verified from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id
    where sp.organization_id=v_org and sp.sale_id=v_sale.id;
  if v_verified>v_sale.amount_due then raise exception 'Reconciled paid total exceeds sale amount'; end if;
  update public.sales set payment_state=case when v_verified=v_sale.amount_due then 'paid' when exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=v_sale.id and sp.status='unknown' and r.id is null) then 'unknown' when exists(select 1 from public.sale_payments where organization_id=v_org and sale_id=v_sale.id and status='authorized') then 'authorized' else 'pending' end where id=v_sale.id;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,v_sale.id,'payment_recorded',jsonb_build_object('reconciliation_id',v_reconciliation_id,'payment_id',p_payment_id,'resolution_status',p_resolution_status,'provider_reference',p_provider_reference),auth.uid());
  return jsonb_build_object('reconciliation_id',v_reconciliation_id,'verified_total',v_verified,'amount_due',v_sale.amount_due,'replayed',false);
end;
$$;

create or replace function public.finalize_paid_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_line record; v_lot record; v_paid numeric(18,2); v_key text; v_to_consume bigint; v_take bigint;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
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

create or replace function public.cancel_unpaid_sale(p_sale_id uuid,p_reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if coalesce(length(btrim(p_reason)),0)<8 then raise exception 'Cancellation reason is required'; end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;
  if v_sale.status<>'pending_payment' then raise exception 'Only unpaid sales can be cancelled here'; end if;
  if exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id and (sp.status in ('paid','authorized') or (sp.status='unknown' and (r.id is null or r.resolution_status='paid')))) then raise exception 'Payment is paid, unresolved, or authorized; reconcile before cancellation'; end if;
  update public.sales set status='cancelled',cancelled_at=now() where id=p_sale_id;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,p_sale_id,'cancelled',jsonb_build_object('reason',btrim(p_reason)),auth.uid());
  return jsonb_build_object('sale_id',p_sale_id,'status','cancelled');
end;
$$;

revoke all on public.brand_discount_approvals,public.sales,public.sale_lines,public.sale_payments,public.sale_payment_reconciliations,public.sale_events from anon,authenticated;
grant select on public.brand_discount_approvals,public.sales,public.sale_lines,public.sale_payments,public.sale_payment_reconciliations,public.sale_events to authenticated;
revoke all on function public.create_brand_discount_approval(uuid,numeric,timestamptz,timestamptz,text,text,text) from public,anon;
revoke all on function public.revoke_brand_discount_approval(uuid,text) from public,anon;
revoke all on function public.create_sale_draft(uuid,text,text,jsonb,uuid) from public,anon;
revoke all on function public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text) from public,anon;
revoke all on function public.reconcile_unknown_sale_payment(uuid,text,text,text,text,text,text) from public,anon;
revoke all on function public.finalize_paid_sale(uuid) from public,anon;
revoke all on function public.cancel_unpaid_sale(uuid,text) from public,anon;
grant execute on function public.create_brand_discount_approval(uuid,numeric,timestamptz,timestamptz,text,text,text) to authenticated;
grant execute on function public.revoke_brand_discount_approval(uuid,text) to authenticated;
grant execute on function public.create_sale_draft(uuid,text,text,jsonb,uuid) to authenticated;
grant execute on function public.record_sale_payment(uuid,text,numeric,text,text,text,text,text,text) to authenticated;
grant execute on function public.reconcile_unknown_sale_payment(uuid,text,text,text,text,text,text) to authenticated;
grant execute on function public.finalize_paid_sale(uuid) to authenticated;
grant execute on function public.cancel_unpaid_sale(uuid,text) to authenticated;
