-- BCM Phase 2.2: goods receiving, inspection-gated inventory ledger and monthly stocktake.
-- Apply only after migrations 001-005 on a disposable Supabase project.
-- No direct stock-balance edits are exposed to browser clients.

insert into public.permission_catalog(permission_key, description) values
 ('inventory.stocktake.count','Record physical counts during the monthly stocktake'),
 ('inventory.stocktake.approve','Approve monthly stocktake discrepancies and post corrections'),
 ('inventory.receipt.read','Read goods receiving and inspection records')
on conflict (permission_key) do update set description = excluded.description;

insert into public.role_permissions(role, permission_key) values
 ('owner','inventory.stocktake.count'),('owner','inventory.stocktake.approve'),('owner','inventory.receipt.read'),
 ('admin','inventory.stocktake.count'),('admin','inventory.receipt.read'),
 ('supervisor','inventory.stocktake.count'),('supervisor','inventory.receipt.read'),
 ('staff','inventory.stocktake.count'),('staff','inventory.receipt.read')
on conflict do nothing;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='outlets_org_id_unique') then
    alter table public.outlets add constraint outlets_org_id_unique unique (organization_id, id);
  end if;
end $$;

-- Private evidence bucket. Objects are organization-prefixed and append-only from the client.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('inventory-evidence','inventory-evidence',false,10485760,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false, file_size_limit=10485760,
  allowed_mime_types=array['image/jpeg','image/png','image/webp'];

drop policy if exists inventory_evidence_upload on storage.objects;
create policy inventory_evidence_upload on storage.objects
for insert to authenticated
with check (
  bucket_id='inventory-evidence'
  and (storage.foldername(name))[1]=public.current_user_org_id()::text
  and (public.has_permission('inventory.receive') or public.has_permission('inventory.stocktake.count'))
);
drop policy if exists inventory_evidence_read on storage.objects;
create policy inventory_evidence_read on storage.objects
for select to authenticated
using (
  bucket_id='inventory-evidence'
  and (storage.foldername(name))[1]=public.current_user_org_id()::text
  and (public.has_permission('inventory.receipt.read') or public.has_permission('inventory.read'))
);
-- No browser update/delete policy: evidence is retained as part of the audit record.

create table if not exists public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  brand_id uuid not null,
  receipt_number text not null,
  delivery_date date not null,
  delivery_document_ref text,
  received_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending_inspection'
    check (status in ('pending_inspection','partially_accepted','accepted','rejected')),
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id, id),
  unique (organization_id, outlet_id, receipt_number),
  foreign key (organization_id, outlet_id) references public.outlets(organization_id, id) on delete restrict,
  foreign key (organization_id, brand_id) references public.brands(organization_id, id) on delete restrict
);

create table if not exists public.goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  receipt_id uuid not null,
  variant_id uuid not null,
  expected_qty integer check (expected_qty is null or expected_qty >= 0),
  received_qty integer not null check (received_qty > 0),
  accepted_qty integer not null default 0 check (accepted_qty >= 0),
  rejected_qty integer not null default 0 check (rejected_qty >= 0),
  inspection_status text not null default 'pending'
    check (inspection_status in ('pending','accepted','partially_rejected','rejected')),
  inspected_at timestamptz,
  inspected_by uuid references auth.users(id) on delete restrict,
  condition_code text,
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  inspection_notes text,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, receipt_id, variant_id),
  foreign key (organization_id, receipt_id) references public.goods_receipts(organization_id, id) on delete restrict,
  foreign key (organization_id, variant_id) references public.product_variants(organization_id, id) on delete restrict,
  check (accepted_qty + rejected_qty <= received_qty)
);

create table if not exists public.inventory_lots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  variant_id uuid not null,
  receipt_line_id uuid not null,
  accepted_qty integer not null check (accepted_qty > 0),
  accepted_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, receipt_line_id),
  foreign key (organization_id, outlet_id) references public.outlets(organization_id, id) on delete restrict,
  foreign key (organization_id, variant_id) references public.product_variants(organization_id, id) on delete restrict,
  foreign key (organization_id, receipt_line_id) references public.goods_receipt_lines(organization_id, id) on delete restrict,
  check (expires_at = accepted_at + interval '30 days')
);

create table if not exists public.stock_ledger (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  variant_id uuid not null,
  lot_id uuid,
  movement_type text not null check (movement_type in (
    'accepted_receipt','sale','return_from_customer','damage','loss','brand_return','stocktake_adjustment'
  )),
  quantity_delta bigint not null check (quantity_delta <> 0),
  source_type text not null,
  source_id text not null,
  idempotency_key text not null,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  unique (organization_id, idempotency_key),
  foreign key (organization_id, outlet_id) references public.outlets(organization_id, id) on delete restrict,
  foreign key (organization_id, variant_id) references public.product_variants(organization_id, id) on delete restrict,
  foreign key (organization_id, lot_id) references public.inventory_lots(organization_id, id) on delete restrict
);
create index if not exists stock_ledger_variant_outlet_created_idx
  on public.stock_ledger(organization_id, outlet_id, variant_id, created_at desc);
create index if not exists inventory_lots_expiry_idx
  on public.inventory_lots(organization_id, outlet_id, expires_at);

create or replace view public.inventory_balances
with (security_invoker = true)
as
select organization_id, outlet_id, variant_id, sum(quantity_delta)::bigint as available_qty
from public.stock_ledger
group by organization_id, outlet_id, variant_id;

create or replace view public.consignment_expiry_alerts
with (security_invoker = true)
as
select l.organization_id, l.outlet_id, l.id as lot_id, l.variant_id,
       l.receipt_line_id, l.accepted_at, l.expires_at,
       coalesce(sum(s.quantity_delta), 0)::bigint as remaining_qty,
       case
         when l.expires_at <= now() then 'expired'
         when l.expires_at <= now() + interval '3 days' then 'H-3'
         when l.expires_at <= now() + interval '7 days' then 'H-7'
         else 'upcoming'
       end as alert_level
from public.inventory_lots l
left join public.stock_ledger s on s.organization_id = l.organization_id and s.lot_id = l.id
group by l.organization_id, l.outlet_id, l.id, l.variant_id, l.receipt_line_id, l.accepted_at, l.expires_at
having coalesce(sum(s.quantity_delta), 0) > 0;

grant select on public.inventory_balances, public.consignment_expiry_alerts to authenticated;

grant select on public.goods_receipts, public.goods_receipt_lines, public.inventory_lots,
  public.stock_ledger, public.inventory_balances, public.consignment_expiry_alerts to authenticated;
revoke insert, update, delete on public.goods_receipts, public.goods_receipt_lines,
  public.inventory_lots, public.stock_ledger from anon, authenticated;
revoke all on public.goods_receipts, public.goods_receipt_lines, public.inventory_lots,
  public.stock_ledger from anon;

alter table public.goods_receipts enable row level security;
alter table public.goods_receipt_lines enable row level security;
alter table public.inventory_lots enable row level security;
alter table public.stock_ledger enable row level security;

create policy goods_receipts_read_permission on public.goods_receipts
for select to authenticated using (
  organization_id = public.current_user_org_id() and public.has_permission('inventory.receipt.read')
);
create policy goods_receipt_lines_read_permission on public.goods_receipt_lines
for select to authenticated using (
  organization_id = public.current_user_org_id() and public.has_permission('inventory.receipt.read')
);
create policy inventory_lots_read_permission on public.inventory_lots
for select to authenticated using (
  organization_id = public.current_user_org_id() and public.has_permission('inventory.read')
);
create policy stock_ledger_read_permission on public.stock_ledger
for select to authenticated using (
  organization_id = public.current_user_org_id() and public.has_permission('inventory.read')
);

create or replace function public.create_goods_receipt(
  p_outlet_id uuid,
  p_brand_id uuid,
  p_receipt_number text,
  p_delivery_date date,
  p_delivery_document_ref text,
  p_notes text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_receipt_id uuid;
  v_line jsonb;
  v_variant uuid;
  v_qty integer;
  v_expected integer;
  v_count integer := 0;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.receive') then
    raise exception 'Inventory receiving permission required' using errcode='42501';
  end if;
  if p_receipt_number is null or length(btrim(p_receipt_number)) < 3 or length(p_receipt_number) > 60 then
    raise exception 'Receipt number is required (3-60 characters)';
  end if;
  if p_delivery_date is null or p_delivery_date > (now() at time zone 'Asia/Jakarta')::date then raise exception 'Invalid delivery date'; end if;
  if length(coalesce(p_delivery_document_ref,'')) > 160 or length(coalesce(p_notes,'')) > 1000 then raise exception 'Receipt document reference or notes exceed the allowed length'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then raise exception 'Receipt lines must be a JSON array'; end if;
  if jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 500 then
    raise exception 'Provide between 1 and 500 receipt lines';
  end if;
  if not exists (select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then
    raise exception 'Active outlet not found';
  end if;
  if not exists (select 1 from public.brands where id=p_brand_id and organization_id=v_org and is_active) then
    raise exception 'Active brand not found';
  end if;

  insert into public.goods_receipts(
    organization_id,outlet_id,brand_id,receipt_number,delivery_date,delivery_document_ref,
    received_by,status,notes,created_by
  ) values (
    v_org,p_outlet_id,p_brand_id,btrim(p_receipt_number),p_delivery_date,
    nullif(btrim(coalesce(p_delivery_document_ref,'')),''),auth.uid(),'pending_inspection',
    nullif(btrim(coalesce(p_notes,'')),''),auth.uid()
  ) returning id into v_receipt_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_count := v_count + 1;
    if coalesce(v_line->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid variant ID on receipt line %', v_count;
    end if;
    v_variant := (v_line->>'variant_id')::uuid;
    if coalesce(v_line->>'received_qty','') !~ '^[1-9][0-9]{0,8}$' then
      raise exception 'Invalid received quantity on receipt line %', v_count;
    end if;
    v_qty := (v_line->>'received_qty')::integer;
    if nullif(v_line->>'expected_qty','') is null then v_expected := null;
    elsif (v_line->>'expected_qty') !~ '^(0|[1-9][0-9]{0,8})$' then raise exception 'Invalid expected quantity on receipt line %', v_count;
    else v_expected := (v_line->>'expected_qty')::integer; end if;
    if not exists (
      select 1 from public.product_variants pv
      where pv.id=v_variant and pv.organization_id=v_org and pv.brand_id=p_brand_id and pv.is_active
    ) then raise exception 'Variant on receipt line % does not belong to the selected active brand', v_count; end if;
    insert into public.goods_receipt_lines(organization_id,receipt_id,variant_id,expected_qty,received_qty)
    values(v_org,v_receipt_id,v_variant,v_expected,v_qty);
  end loop;
  return v_receipt_id;
end;
$$;
revoke all on function public.create_goods_receipt(uuid,uuid,text,date,text,text,jsonb) from public, anon;
grant execute on function public.create_goods_receipt(uuid,uuid,text,date,text,text,jsonb) to authenticated;

create or replace function public.inspect_goods_receipt_line(
  p_line_id uuid,
  p_accepted_qty integer,
  p_rejected_qty integer,
  p_condition_code text,
  p_evidence jsonb default '[]'::jsonb,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_line public.goods_receipt_lines%rowtype;
  v_receipt public.goods_receipts%rowtype;
  v_lot_id uuid;
  v_now timestamptz := now();
  v_status text;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.receive') then
    raise exception 'Inventory inspection permission required' using errcode='42501';
  end if;
  if p_accepted_qty is null or p_rejected_qty is null or p_accepted_qty < 0 or p_rejected_qty < 0 then
    raise exception 'Accepted and rejected quantities must be zero or greater';
  end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'array' then raise exception 'Evidence must be a JSON array'; end if;
  if jsonb_array_length(p_evidence) < 1 or jsonb_array_length(p_evidence) > 20 then
    raise exception 'At least one and at most 20 photo evidence storage references are required';
  end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where jsonb_typeof(x.value) <> 'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then
    raise exception 'Each evidence reference must be a non-empty storage path of at most 500 characters';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_evidence) as x(value)
     where not exists (
       select 1 from storage.objects o
        where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}'
          and (storage.foldername(o.name))[1]=v_org::text
     )
  ) then raise exception 'Inspection evidence object is missing or belongs to another organization'; end if;
  if p_condition_code is null or p_condition_code not in ('good','partial_damage','damaged','wrong_item','other') then
    raise exception 'Invalid inspection condition';
  end if;
  if length(coalesce(p_notes,'')) > 1000 then raise exception 'Inspection notes exceed 1000 characters'; end if;

  select * into v_line from public.goods_receipt_lines
   where id=p_line_id and organization_id=v_org for update;
  if not found then raise exception 'Receipt line not found'; end if;
  if v_line.inspection_status <> 'pending' then raise exception 'Receipt line has already been inspected'; end if;
  if p_accepted_qty::bigint + p_rejected_qty::bigint <> v_line.received_qty then
    raise exception 'Accepted plus rejected quantity must equal received quantity';
  end if;
  if p_rejected_qty > 0 and p_condition_code = 'good' then
    raise exception 'Rejected quantity requires a non-good condition code';
  end if;
  select * into v_receipt from public.goods_receipts
   where id=v_line.receipt_id and organization_id=v_org for update;
  if not found or v_receipt.status <> 'pending_inspection' then raise exception 'Receipt is not open for inspection'; end if;

  v_status := case when p_accepted_qty = 0 then 'rejected'
                   when p_rejected_qty = 0 then 'accepted'
                   else 'partially_rejected' end;
  update public.goods_receipt_lines
     set accepted_qty=p_accepted_qty, rejected_qty=p_rejected_qty,
         inspection_status=v_status, inspected_at=v_now, inspected_by=auth.uid(),
         condition_code=p_condition_code, evidence=p_evidence,
         inspection_notes=nullif(btrim(coalesce(p_notes,'')),'')
   where id=p_line_id and organization_id=v_org;

  if p_accepted_qty > 0 then
    insert into public.inventory_lots(organization_id,outlet_id,variant_id,receipt_line_id,accepted_qty,accepted_at,expires_at)
    values(v_org,v_receipt.outlet_id,v_line.variant_id,p_line_id,p_accepted_qty,v_now,v_now + interval '30 days')
    returning id into v_lot_id;
    insert into public.stock_ledger(
      organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,
      source_type,source_id,idempotency_key,note,created_by
    ) values (
      v_org,v_receipt.outlet_id,v_line.variant_id,v_lot_id,'accepted_receipt',p_accepted_qty,
      'goods_receipt_line',p_line_id::text,'receipt-accepted:'||p_line_id::text,
      'Accepted after goods inspection',auth.uid()
    );
  end if;

  if not exists (select 1 from public.goods_receipt_lines where organization_id=v_org and receipt_id=v_receipt.id and inspection_status='pending') then
    update public.goods_receipts
       set status = case
         when exists (select 1 from public.goods_receipt_lines where organization_id=v_org and receipt_id=v_receipt.id and accepted_qty > 0)
          and exists (select 1 from public.goods_receipt_lines where organization_id=v_org and receipt_id=v_receipt.id and rejected_qty > 0) then 'partially_accepted'
         when exists (select 1 from public.goods_receipt_lines where organization_id=v_org and receipt_id=v_receipt.id and accepted_qty > 0) then 'accepted'
         else 'rejected' end
     where id=v_receipt.id and organization_id=v_org;
  end if;
end;
$$;
revoke all on function public.inspect_goods_receipt_line(uuid,integer,integer,text,jsonb,text) from public, anon;
grant execute on function public.inspect_goods_receipt_line(uuid,integer,integer,text,jsonb,text) to authenticated;

-- Monthly stocktake: one header per outlet and calendar month. Counts and approvals are RPC-only.
create table if not exists public.monthly_stocktakes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  period_start date not null,
  status text not null default 'in_progress'
    check (status in ('not_started','in_progress','awaiting_approval','completed')),
  started_at timestamptz not null default now(),
  started_by uuid not null references auth.users(id) on delete restrict,
  submitted_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete restrict,
  approval_note text,
  unique (organization_id, id),
  unique (organization_id, outlet_id, period_start),
  foreign key (organization_id, outlet_id) references public.outlets(organization_id, id) on delete restrict,
  check (extract(day from period_start) = 1)
);

create table if not exists public.monthly_stocktake_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  stocktake_id uuid not null,
  variant_id uuid not null,
  system_qty bigint not null,
  counted_qty bigint,
  variance bigint generated always as (counted_qty - system_qty) stored,
  counted_at timestamptz,
  counted_by uuid references auth.users(id) on delete restrict,
  investigation_note text,
  investigation_evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(investigation_evidence) = 'array'),
  unique (organization_id, id),
  unique (organization_id, stocktake_id, variant_id),
  foreign key (organization_id, stocktake_id) references public.monthly_stocktakes(organization_id, id) on delete restrict,
  foreign key (organization_id, variant_id) references public.product_variants(organization_id, id) on delete restrict,
  check (system_qty >= 0),
  check (counted_qty is null or counted_qty >= 0)
);

alter table public.monthly_stocktakes enable row level security;
alter table public.monthly_stocktake_lines enable row level security;
grant select on public.monthly_stocktakes, public.monthly_stocktake_lines to authenticated;
revoke insert, update, delete on public.monthly_stocktakes, public.monthly_stocktake_lines from anon, authenticated;
revoke all on public.monthly_stocktakes, public.monthly_stocktake_lines from anon;
create policy monthly_stocktakes_read_permission on public.monthly_stocktakes
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('inventory.read'));
create policy monthly_stocktake_lines_read_permission on public.monthly_stocktake_lines
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('inventory.read'));

create or replace function public.start_monthly_stocktake(p_outlet_id uuid, p_period_start date)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_stocktake_id uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.stocktake.count') then
    raise exception 'Stocktake counting permission required' using errcode='42501';
  end if;
  if p_period_start is null or extract(day from p_period_start) <> 1 then raise exception 'Stocktake period must be the first day of a month'; end if;
  if not exists (select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
  insert into public.monthly_stocktakes(organization_id,outlet_id,period_start,status,started_by)
  values(v_org,p_outlet_id,p_period_start,'in_progress',auth.uid()) returning id into v_stocktake_id;

  insert into public.monthly_stocktake_lines(organization_id,stocktake_id,variant_id,system_qty)
  select v_org,v_stocktake_id,pv.id,coalesce(b.available_qty,0)
    from public.product_variants pv
    join public.products p on p.id=pv.product_id and p.organization_id=pv.organization_id and p.is_active
    left join public.inventory_balances b on b.organization_id=pv.organization_id and b.variant_id=pv.id and b.outlet_id=p_outlet_id
   where pv.organization_id=v_org and pv.is_active;
  return v_stocktake_id;
exception when unique_violation then
  raise exception 'A monthly stocktake already exists for this outlet and period';
end;
$$;
revoke all on function public.start_monthly_stocktake(uuid,date) from public, anon;
grant execute on function public.start_monthly_stocktake(uuid,date) to authenticated;

create or replace function public.record_monthly_stocktake_count(p_line_id uuid, p_counted_qty bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_stocktake_id uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.stocktake.count') then raise exception 'Stocktake counting permission required' using errcode='42501'; end if;
  if p_counted_qty is null or p_counted_qty < 0 then raise exception 'Physical count must be zero or greater'; end if;
  select l.stocktake_id into v_stocktake_id
    from public.monthly_stocktake_lines l
    join public.monthly_stocktakes h on h.id=l.stocktake_id and h.organization_id=l.organization_id
   where l.id=p_line_id and l.organization_id=v_org and h.status='in_progress'
   for update of l,h;
  if not found then raise exception 'Open stocktake line not found'; end if;
  update public.monthly_stocktake_lines set counted_qty=p_counted_qty,counted_at=now(),counted_by=auth.uid()
   where id=p_line_id and organization_id=v_org;
  if not exists (select 1 from public.monthly_stocktake_lines where organization_id=v_org and stocktake_id=v_stocktake_id and counted_qty is null) then
    update public.monthly_stocktakes set status='awaiting_approval',submitted_at=now()
     where id=v_stocktake_id and organization_id=v_org and status='in_progress';
  end if;
end;
$$;
revoke all on function public.record_monthly_stocktake_count(uuid,bigint) from public, anon;
grant execute on function public.record_monthly_stocktake_count(uuid,bigint) to authenticated;

create or replace function public.record_monthly_stocktake_investigation(
  p_line_id uuid,
  p_investigation_note text,
  p_evidence jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_line public.monthly_stocktake_lines%rowtype;
  v_status text;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.stocktake.count') then
    raise exception 'Stocktake investigation permission required' using errcode='42501';
  end if;
  if p_investigation_note is null or length(btrim(p_investigation_note)) < 10 or length(p_investigation_note) > 1000 then
    raise exception 'Investigation note is required (10-1000 characters)';
  end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'array' then raise exception 'Evidence must be a JSON array'; end if;
  if jsonb_array_length(p_evidence) < 1 or jsonb_array_length(p_evidence) > 20 then
    raise exception 'At least one and at most 20 evidence references are required';
  end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where jsonb_typeof(x.value) <> 'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then
    raise exception 'Each evidence reference must be a non-empty storage path of at most 500 characters';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_evidence) as x(value)
     where not exists (
       select 1 from storage.objects o
        where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}'
          and (storage.foldername(o.name))[1]=v_org::text
     )
  ) then raise exception 'Investigation evidence object is missing or belongs to another organization'; end if;
  select l.* into v_line
    from public.monthly_stocktake_lines l
    join public.monthly_stocktakes h on h.id=l.stocktake_id and h.organization_id=l.organization_id
   where l.id=p_line_id and l.organization_id=v_org and h.status in ('in_progress','awaiting_approval')
   for update of l,h;
  if not found then raise exception 'Open stocktake line not found'; end if;
  if v_line.counted_qty is null or v_line.variance = 0 then raise exception 'A counted line with a discrepancy is required'; end if;
  update public.monthly_stocktake_lines
     set investigation_note=btrim(p_investigation_note), investigation_evidence=p_evidence
   where id=p_line_id and organization_id=v_org;
end;
$$;
revoke all on function public.record_monthly_stocktake_investigation(uuid,text,jsonb) from public, anon;
grant execute on function public.record_monthly_stocktake_investigation(uuid,text,jsonb) to authenticated;

-- After a verified receiving/inspection record is created for a previously unrecorded delivery,
-- an owner may refresh the frozen comparison baseline with an explicit reason and evidence.
create or replace function public.refresh_monthly_stocktake_system_qty(
  p_line_id uuid,
  p_reason text,
  p_evidence jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_line public.monthly_stocktake_lines%rowtype;
  v_header public.monthly_stocktakes%rowtype;
  v_qty bigint;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.stocktake.approve') then
    raise exception 'Owner stocktake approval permission required' using errcode='42501';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 10 or length(p_reason) > 500 then raise exception 'A reason is required'; end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'array' then raise exception 'Evidence must be a JSON array'; end if;
  if jsonb_array_length(p_evidence) < 1 then raise exception 'Evidence is required'; end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where jsonb_typeof(x.value) <> 'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then raise exception 'Evidence references must be non-empty storage paths'; end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where not exists (select 1 from storage.objects o where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}' and (storage.foldername(o.name))[1]=v_org::text)) then raise exception 'Baseline evidence object is missing or belongs to another organization'; end if;
  select l.* into v_line
    from public.monthly_stocktake_lines l
    join public.monthly_stocktakes h on h.id=l.stocktake_id and h.organization_id=l.organization_id
   where l.id=p_line_id and l.organization_id=v_org and h.status in ('in_progress','awaiting_approval')
   for update of l,h;
  if not found then raise exception 'Open stocktake line not found'; end if;
  select * into v_header from public.monthly_stocktakes where id=v_line.stocktake_id and organization_id=v_org;
  select coalesce(sum(quantity_delta),0)::bigint into v_qty
    from public.stock_ledger
   where organization_id=v_org and outlet_id=v_header.outlet_id and variant_id=v_line.variant_id;
  if v_qty < 0 then raise exception 'System stock cannot be negative'; end if;
  update public.monthly_stocktake_lines
     set system_qty=v_qty,
         investigation_note=concat_ws(E'\\n',nullif(investigation_note,''), 'Baseline refresh: '||btrim(p_reason)),
         investigation_evidence=investigation_evidence || p_evidence
   where id=p_line_id and organization_id=v_org;
end;
$$;
revoke all on function public.refresh_monthly_stocktake_system_qty(uuid,text,jsonb) from public, anon;
grant execute on function public.refresh_monthly_stocktake_system_qty(uuid,text,jsonb) to authenticated;

create or replace function public.approve_monthly_stocktake(p_stocktake_id uuid, p_approval_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_header public.monthly_stocktakes%rowtype;
  v_line record;
  v_to_remove bigint;
  v_lot record;
  v_lot_remaining bigint;
  v_remove bigint;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.stocktake.approve') then raise exception 'Stocktake approval permission required' using errcode='42501'; end if;
  if p_approval_note is null or length(btrim(p_approval_note)) < 5 or length(p_approval_note) > 500 then raise exception 'Approval note is required (5-500 characters)'; end if;
  select * into v_header from public.monthly_stocktakes where id=p_stocktake_id and organization_id=v_org for update;
  if not found or v_header.status <> 'awaiting_approval' then raise exception 'Stocktake is not awaiting approval'; end if;
  if exists (select 1 from public.monthly_stocktake_lines where organization_id=v_org and stocktake_id=p_stocktake_id and counted_qty is null) then raise exception 'All physical counts must be recorded before approval'; end if;

  for v_line in select * from public.monthly_stocktake_lines where organization_id=v_org and stocktake_id=p_stocktake_id and variance <> 0
  loop
    if v_line.investigation_note is null or jsonb_array_length(v_line.investigation_evidence) = 0 then
      raise exception 'Every discrepancy requires investigation notes and evidence before approval';
    end if;
    if v_line.variance > 0 then
      raise exception 'Positive discrepancy must first be reconciled through a verified goods receipt and inspection, then refresh the system baseline';
    end if;
    -- Negative variance is removed from identified consignment lots in earliest-expiry order.
    -- This keeps expiry balances consistent; a generic lotless reduction is not permitted.
    v_to_remove := abs(v_line.variance);
    for v_lot in
        select l.id, l.expires_at, l.accepted_at,
               coalesce(sum(s.quantity_delta),0)::bigint as remaining_qty
          from public.inventory_lots l
          left join public.stock_ledger s on s.organization_id=l.organization_id and s.lot_id=l.id
         where l.organization_id=v_org and l.outlet_id=v_header.outlet_id and l.variant_id=v_line.variant_id
         group by l.id,l.expires_at,l.accepted_at
        having coalesce(sum(s.quantity_delta),0) > 0
         order by l.expires_at,l.accepted_at,l.id
      loop
        exit when v_to_remove = 0;
        v_lot_remaining := v_lot.remaining_qty;
        v_remove := least(v_to_remove,v_lot_remaining);
        insert into public.stock_ledger(
          organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,
          source_type,source_id,idempotency_key,note,created_by
        ) values (
          v_org,v_header.outlet_id,v_line.variant_id,v_lot.id,'stocktake_adjustment',(-v_remove),
          'monthly_stocktake_line',v_line.id::text,'stocktake:'||v_line.id::text||':'||v_lot.id::text,
          'Owner-approved investigated stocktake discrepancy: '||btrim(p_approval_note),auth.uid()
        );
        v_to_remove := v_to_remove - v_remove;
      end loop;
    if v_to_remove > 0 then
      raise exception 'Discrepancy exceeds traceable lot stock; resolve the ledger before approval';
    end if;
  end loop;
  update public.monthly_stocktakes
     set status='completed',approved_at=now(),approved_by=auth.uid(),approval_note=btrim(p_approval_note)
   where id=p_stocktake_id and organization_id=v_org;
end;
$$;
revoke all on function public.approve_monthly_stocktake(uuid,text) from public, anon;
grant execute on function public.approve_monthly_stocktake(uuid,text) to authenticated;

-- Audit records are append-only; the shared audit trigger captures receiving, inspection,
-- stocktake state and all stock-ledger entries. Ledger facts cannot be edited or deleted.
create trigger goods_receipts_audit after insert or update or delete on public.goods_receipts
for each row execute function public.audit_row_change();
create trigger goods_receipt_lines_audit after insert or update or delete on public.goods_receipt_lines
for each row execute function public.audit_row_change();
create trigger inventory_lots_audit after insert or update or delete on public.inventory_lots
for each row execute function public.audit_row_change();
create trigger stock_ledger_audit after insert or update or delete on public.stock_ledger
for each row execute function public.audit_row_change();
create trigger monthly_stocktakes_audit after insert or update or delete on public.monthly_stocktakes
for each row execute function public.audit_row_change();
create trigger monthly_stocktake_lines_audit after insert or update or delete on public.monthly_stocktake_lines
for each row execute function public.audit_row_change();

create or replace function public.prevent_inventory_fact_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin raise exception 'Inventory ledger facts are immutable; post a compensating movement'; end; $$;
create trigger stock_ledger_immutable before update or delete on public.stock_ledger
for each row execute function public.prevent_inventory_fact_mutation();
create trigger inventory_lots_immutable before update or delete on public.inventory_lots
for each row execute function public.prevent_inventory_fact_mutation();
