-- BCM Phase 2.3: brand returns, damage/loss investigation and store-negligence compensation.
-- Apply only after migrations 001-006 on a disposable Supabase project.

-- Allow evidence upload for a staff member who is authorized to open an inventory exception.
drop policy if exists inventory_evidence_upload on storage.objects;
create policy inventory_evidence_upload on storage.objects
for insert to authenticated
with check (
  bucket_id='inventory-evidence'
  and (storage.foldername(name))[1]=public.current_user_org_id()::text
  and (
    public.has_permission('inventory.receive')
    or public.has_permission('inventory.stocktake.count')
    or public.has_permission('inventory.adjust.request')
  )
);

alter table public.stock_ledger drop constraint if exists stock_ledger_movement_type_check;
alter table public.stock_ledger add constraint stock_ledger_movement_type_check
  check (movement_type in (
    'accepted_receipt','sale','return_from_customer','damage','loss','brand_return',
    'stocktake_adjustment','investigation_hold','investigation_release'
  ));

create table if not exists public.inventory_exceptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  lot_id uuid not null,
  variant_id uuid not null,
  brand_id uuid not null,
  case_type text not null check (case_type in ('damage','loss')),
  quantity integer not null check (quantity > 0),
  status text not null default 'investigating' check (status in ('investigating','resolved')),
  report_notes text not null,
  report_evidence jsonb not null check (jsonb_typeof(report_evidence)='array'),
  reported_by uuid not null references auth.users(id) on delete restrict,
  reported_at timestamptz not null default now(),
  resolution_code text check (resolution_code in ('store_negligence','external_damage','brand_responsibility','no_issue')),
  resolution_notes text,
  resolution_evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(resolution_evidence)='array'),
  resolved_by uuid references auth.users(id) on delete restrict,
  resolved_at timestamptz,
  agreed_unit_price numeric(18,2),
  compensation_amount numeric(18,2),
  unique (organization_id,id),
  foreign key (organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict,
  foreign key (organization_id,lot_id) references public.inventory_lots(organization_id,id) on delete restrict,
  foreign key (organization_id,variant_id) references public.product_variants(organization_id,id) on delete restrict,
  foreign key (organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
  check ((status='investigating' and resolved_at is null and resolved_by is null) or (status='resolved' and resolved_at is not null and resolved_by is not null)),
  check (compensation_amount is null or compensation_amount >= 0)
);

create table if not exists public.brand_compensation_liabilities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null,
  exception_case_id uuid not null,
  quantity integer not null check (quantity > 0),
  agreed_unit_price numeric(18,2) not null check (agreed_unit_price > 0),
  compensation_percent numeric(5,2) not null default 85.00 check (compensation_percent=85.00),
  amount numeric(18,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','settled')),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id,id),
  unique (organization_id,exception_case_id),
  foreign key (organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
  foreign key (organization_id,exception_case_id) references public.inventory_exceptions(organization_id,id) on delete restrict
);

create table if not exists public.brand_returns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  brand_id uuid not null,
  return_number text not null,
  return_date date not null default ((now() at time zone 'Asia/Jakarta')::date),
  reason text not null,
  evidence jsonb not null check (jsonb_typeof(evidence)='array'),
  status text not null default 'issued' check (status in ('issued','handed_over')),
  handed_over_at timestamptz,
  handed_over_by uuid references auth.users(id) on delete restrict,
  handover_evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(handover_evidence)='array'),
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  unique (organization_id,id),
  unique (organization_id,outlet_id,return_number),
  foreign key (organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict,
  foreign key (organization_id,brand_id) references public.brands(organization_id,id) on delete restrict
);

create table if not exists public.brand_return_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  return_id uuid not null,
  return_kind text not null check (return_kind in ('unsold_inventory','rejected_at_receipt','investigated_exception')),
  lot_id uuid,
  exception_case_id uuid,
  receipt_line_id uuid not null,
  variant_id uuid not null,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  unique (organization_id,id),
  foreign key (organization_id,return_id) references public.brand_returns(organization_id,id) on delete restrict,
  foreign key (organization_id,lot_id) references public.inventory_lots(organization_id,id) on delete restrict,
  foreign key (organization_id,exception_case_id) references public.inventory_exceptions(organization_id,id) on delete restrict,
  foreign key (organization_id,receipt_line_id) references public.goods_receipt_lines(organization_id,id) on delete restrict,
  foreign key (organization_id,variant_id) references public.product_variants(organization_id,id) on delete restrict,
  unique (organization_id,return_id,return_kind,receipt_line_id),
  check ((return_kind='unsold_inventory' and lot_id is not null and exception_case_id is null) or (return_kind='rejected_at_receipt' and lot_id is null and exception_case_id is null) or (return_kind='investigated_exception' and lot_id is null and exception_case_id is not null))
);

create unique index if not exists brand_return_exception_once_uidx on public.brand_return_lines(organization_id,exception_case_id) where exception_case_id is not null;

alter table public.inventory_exceptions enable row level security;
alter table public.brand_compensation_liabilities enable row level security;
alter table public.brand_returns enable row level security;
alter table public.brand_return_lines enable row level security;

grant select on public.inventory_exceptions, public.brand_returns, public.brand_return_lines,
  public.brand_compensation_liabilities to authenticated;
revoke insert,update,delete on public.inventory_exceptions, public.brand_returns,
  public.brand_return_lines, public.brand_compensation_liabilities from anon,authenticated;
revoke all on public.inventory_exceptions, public.brand_returns, public.brand_return_lines,
  public.brand_compensation_liabilities from anon;

create policy inventory_exceptions_read on public.inventory_exceptions
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('inventory.read'));
create policy brand_returns_read on public.brand_returns
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('inventory.read'));
create policy brand_return_lines_read on public.brand_return_lines
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('inventory.read'));
create policy brand_compensation_read on public.brand_compensation_liabilities
for select to authenticated using (organization_id=public.current_user_org_id() and public.has_permission('finance.read'));

create or replace function public.create_inventory_exception_case(
  p_lot_id uuid,
  p_case_type text,
  p_quantity integer,
  p_report_notes text,
  p_report_evidence jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_lot public.inventory_lots%rowtype;
  v_brand_id uuid;
  v_available bigint;
  v_case_id uuid;
  v_price numeric(18,2);
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.adjust.request') then raise exception 'Inventory exception reporting permission required' using errcode='42501'; end if;
  if p_case_type is null or p_case_type not in ('damage','loss') then raise exception 'Case type must be damage or loss'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  if p_report_notes is null or length(btrim(p_report_notes)) < 10 or length(p_report_notes) > 1000 then raise exception 'Investigation notes are required (10-1000 characters)'; end if;
  if p_report_evidence is null or jsonb_typeof(p_report_evidence) <> 'array' then raise exception 'Evidence must be a JSON array'; end if;
  if jsonb_array_length(p_report_evidence) < 1 or jsonb_array_length(p_report_evidence) > 20 then raise exception 'At least one and at most 20 evidence files are required'; end if;
  if exists (select 1 from jsonb_array_elements(p_report_evidence) as x(value) where jsonb_typeof(x.value)<>'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then raise exception 'Evidence paths must be non-empty strings'; end if;
  if exists (select 1 from jsonb_array_elements(p_report_evidence) as x(value) where not exists (select 1 from storage.objects o where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}' and (storage.foldername(o.name))[1]=v_org::text)) then raise exception 'Evidence object is missing or belongs to another organization'; end if;

  select * into v_lot from public.inventory_lots where id=p_lot_id and organization_id=v_org for update;
  if not found then raise exception 'Inventory lot not found'; end if;
  select b.brand_id into v_brand_id from public.goods_receipt_lines gl join public.goods_receipts b on b.id=gl.receipt_id and b.organization_id=gl.organization_id where gl.id=v_lot.receipt_line_id and gl.organization_id=v_org;
  select coalesce(sum(quantity_delta),0)::bigint into v_available from public.stock_ledger where organization_id=v_org and lot_id=p_lot_id;
  if p_quantity > v_available then raise exception 'Exception quantity exceeds available lot balance'; end if;
  select selling_price into v_price from public.variant_active_prices where organization_id=v_org and variant_id=v_lot.variant_id;
  if v_price is null then raise exception 'No active agreed selling price exists for this consignment item'; end if;

  insert into public.inventory_exceptions(organization_id,outlet_id,lot_id,variant_id,brand_id,case_type,quantity,report_notes,report_evidence,reported_by,agreed_unit_price)
  values(v_org,v_lot.outlet_id,v_lot.id,v_lot.variant_id,v_brand_id,p_case_type,p_quantity,btrim(p_report_notes),p_report_evidence,auth.uid(),v_price)
  returning id into v_case_id;
  insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
  values(v_org,v_lot.outlet_id,v_lot.variant_id,v_lot.id,'investigation_hold',-p_quantity,'inventory_exception',v_case_id::text,'exception-hold:'||v_case_id::text,'Quarantined pending damage/loss investigation',auth.uid());
  return v_case_id;
end;
$$;
revoke all on function public.create_inventory_exception_case(uuid,text,integer,text,jsonb) from public,anon;
grant execute on function public.create_inventory_exception_case(uuid,text,integer,text,jsonb) to authenticated;

create or replace function public.resolve_inventory_exception_case(
  p_case_id uuid,
  p_resolution_code text,
  p_resolution_notes text,
  p_resolution_evidence jsonb default '[]'::jsonb
)
returns numeric(18,2)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_case public.inventory_exceptions%rowtype;
  v_price numeric(18,2);
  v_compensation numeric(18,2) := 0;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.adjust.approve') then raise exception 'Owner approval permission required' using errcode='42501'; end if;
  if p_resolution_code is null or p_resolution_code not in ('store_negligence','external_damage','brand_responsibility','no_issue') then raise exception 'Invalid exception resolution'; end if;
  if p_resolution_notes is null or length(btrim(p_resolution_notes)) < 10 or length(p_resolution_notes) > 1000 then raise exception 'Resolution notes are required (10-1000 characters)'; end if;
  if p_resolution_evidence is null or jsonb_typeof(p_resolution_evidence) <> 'array' then raise exception 'Resolution evidence must be a JSON array'; end if;
  if jsonb_array_length(p_resolution_evidence) > 20 then raise exception 'At most 20 resolution evidence files are allowed'; end if;
  if exists (select 1 from jsonb_array_elements(p_resolution_evidence) as x(value) where jsonb_typeof(x.value)<>'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then raise exception 'Resolution evidence paths must be non-empty strings'; end if;
  if exists (select 1 from jsonb_array_elements(p_resolution_evidence) as x(value) where not exists (select 1 from storage.objects o where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}' and (storage.foldername(o.name))[1]=v_org::text)) then raise exception 'Resolution evidence object is missing or belongs to another organization'; end if;
  if p_resolution_code in ('external_damage','brand_responsibility') and jsonb_array_length(p_resolution_evidence)=0 then raise exception 'Brand agreement/evidence is required for non-store responsibility'; end if;

  select * into v_case from public.inventory_exceptions where id=p_case_id and organization_id=v_org for update;
  if not found or v_case.status <> 'investigating' then raise exception 'Open inventory exception case not found'; end if;
  if p_resolution_code='no_issue' then
    insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
    values(v_org,v_case.outlet_id,v_case.variant_id,v_case.lot_id,'investigation_release',v_case.quantity,'inventory_exception',v_case.id::text,'exception-release:'||v_case.id::text,'Investigation cleared; held stock released',auth.uid());
  elsif p_resolution_code='store_negligence' then
    v_price := v_case.agreed_unit_price;
    if v_price is null then raise exception 'Agreed selling price snapshot is missing; compensation cannot be calculated safely'; end if;
    v_compensation := round(v_price * 0.85 * v_case.quantity,2);
    insert into public.brand_compensation_liabilities(organization_id,brand_id,exception_case_id,quantity,agreed_unit_price,amount,created_by)
    values(v_org,v_case.brand_id,v_case.id,v_case.quantity,v_price,v_compensation,auth.uid());
  end if;

  update public.inventory_exceptions
     set status='resolved',resolution_code=p_resolution_code,resolution_notes=btrim(p_resolution_notes),
         resolution_evidence=p_resolution_evidence,resolved_by=auth.uid(),resolved_at=now(),
         compensation_amount=nullif(v_compensation,0)
   where id=v_case.id and organization_id=v_org;
  return v_compensation;
end;
$$;
revoke all on function public.resolve_inventory_exception_case(uuid,text,text,jsonb) from public,anon;
grant execute on function public.resolve_inventory_exception_case(uuid,text,text,jsonb) to authenticated;

create or replace function public.create_brand_return(
  p_outlet_id uuid,
  p_brand_id uuid,
  p_return_number text,
  p_reason text,
  p_evidence jsonb,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_return_id uuid;
  v_line jsonb;
  v_kind text;
  v_receipt_line uuid;
  v_lot_id uuid;
  v_qty integer;
  v_variant uuid;
  v_available bigint;
  v_rejected_available bigint;
  v_receipt public.goods_receipts%rowtype;
  v_return_line_id uuid;
  v_exception public.inventory_exceptions%rowtype;
  v_exception_id uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.receive') then raise exception 'Brand return permission required' using errcode='42501'; end if;
  if p_return_number is null or length(btrim(p_return_number)) < 3 or length(p_return_number)>60 then raise exception 'Return number is required'; end if;
  if p_reason is null or length(btrim(p_reason)) < 5 or length(p_reason)>500 then raise exception 'Return reason is required'; end if;
  if p_evidence is null or jsonb_typeof(p_evidence)<>'array' then raise exception 'Return evidence must be a JSON array'; end if;
  if jsonb_array_length(p_evidence)<1 or jsonb_array_length(p_evidence)>20 then raise exception 'Return evidence is required'; end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception 'Return lines must be a JSON array'; end if;
  if jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>200 then raise exception 'Provide between 1 and 200 return lines'; end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where jsonb_typeof(x.value)<>'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then raise exception 'Return evidence paths must be non-empty strings'; end if;
  if exists (select 1 from jsonb_array_elements(p_evidence) as x(value) where not exists (select 1 from storage.objects o where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}' and (storage.foldername(o.name))[1]=v_org::text)) then raise exception 'Return evidence object is missing or belongs to another organization'; end if;
  if not exists(select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
  if not exists(select 1 from public.brands where id=p_brand_id and organization_id=v_org) then raise exception 'Brand not found'; end if;

  insert into public.brand_returns(organization_id,outlet_id,brand_id,return_number,reason,evidence,created_by)
  values(v_org,p_outlet_id,p_brand_id,btrim(p_return_number),btrim(p_reason),p_evidence,auth.uid()) returning id into v_return_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_kind := v_line->>'return_kind';
    if coalesce(v_line->>'quantity','') !~ '^[1-9][0-9]{0,8}$' then raise exception 'Invalid return quantity'; end if;
    v_qty := (v_line->>'quantity')::integer;
    if v_kind='investigated_exception' then
      if coalesce(v_line->>'exception_case_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Investigated damage return requires a valid case ID'; end if;
      v_exception_id := (v_line->>'exception_case_id')::uuid;
      select * into v_exception from public.inventory_exceptions
       where id=v_exception_id and organization_id=v_org and outlet_id=p_outlet_id and brand_id=p_brand_id
         and status='resolved' and case_type='damage' and resolution_code in ('store_negligence','external_damage','brand_responsibility')
       for update;
      if not found or v_qty <> v_exception.quantity then raise exception 'Return must match a resolved physical damage case and its quantity'; end if;
      select receipt_line_id into v_receipt_line from public.inventory_lots where id=v_exception.lot_id and organization_id=v_org;
    else
      if coalesce(v_line->>'receipt_line_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Return line requires a valid receipt line ID'; end if;
      v_receipt_line := (v_line->>'receipt_line_id')::uuid;
    end if;
    select r.* into v_receipt from public.goods_receipts r join public.goods_receipt_lines gl on gl.receipt_id=r.id and gl.organization_id=r.organization_id where gl.id=v_receipt_line and gl.organization_id=v_org and r.brand_id=p_brand_id and r.outlet_id=p_outlet_id for update of gl;
    if not found then raise exception 'Receipt line does not belong to selected brand and outlet'; end if;
    select variant_id into v_variant from public.goods_receipt_lines where id=v_receipt_line and organization_id=v_org;

    if v_kind='unsold_inventory' then
      if coalesce(v_line->>'lot_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Unsold return requires a valid inventory lot'; end if;
      v_lot_id := (v_line->>'lot_id')::uuid;
      perform 1 from public.inventory_lots where id=v_lot_id and organization_id=v_org and receipt_line_id=v_receipt_line and outlet_id=p_outlet_id and variant_id=v_variant for update;
      if not found then raise exception 'Inventory lot does not match the receipt line'; end if;
      select coalesce(sum(quantity_delta),0)::bigint into v_available from public.stock_ledger where organization_id=v_org and lot_id=v_lot_id;
      if v_qty > v_available then raise exception 'Return quantity exceeds available unsold lot quantity'; end if;
      insert into public.brand_return_lines(organization_id,return_id,return_kind,lot_id,receipt_line_id,variant_id,quantity)
      values(v_org,v_return_id,'unsold_inventory',v_lot_id,v_receipt_line,v_variant,v_qty) returning id into v_return_line_id;
      insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
      values(v_org,p_outlet_id,v_variant,v_lot_id,'brand_return',-v_qty,'brand_return',v_return_id::text,'brand-return-line:'||v_return_line_id::text,'Unsold consignment goods returned to brand',auth.uid());
    elsif v_kind='investigated_exception' then
      insert into public.brand_return_lines(organization_id,return_id,return_kind,lot_id,exception_case_id,receipt_line_id,variant_id,quantity)
      values(v_org,v_return_id,'investigated_exception',null,v_exception.id,v_receipt_line,v_exception.variant_id,v_qty);
    elsif v_kind='rejected_at_receipt' then
      select rejected_qty - coalesce((select sum(quantity) from public.brand_return_lines where organization_id=v_org and receipt_line_id=v_receipt_line and return_kind='rejected_at_receipt'),0)
        into v_rejected_available from public.goods_receipt_lines where id=v_receipt_line and organization_id=v_org and inspection_status in ('rejected','partially_rejected');
      if v_rejected_available is null or v_qty > v_rejected_available then raise exception 'Return quantity exceeds rejected-at-receipt quantity not yet returned'; end if;
      insert into public.brand_return_lines(organization_id,return_id,return_kind,lot_id,receipt_line_id,variant_id,quantity)
      values(v_org,v_return_id,'rejected_at_receipt',null,v_receipt_line,v_variant,v_qty);
    else
      raise exception 'Return kind must be unsold_inventory or rejected_at_receipt';
    end if;
  end loop;
  return v_return_id;
end;
$$;
revoke all on function public.create_brand_return(uuid,uuid,text,text,jsonb,jsonb) from public,anon;
grant execute on function public.create_brand_return(uuid,uuid,text,text,jsonb,jsonb) to authenticated;

create or replace function public.confirm_brand_return_handover(
  p_return_id uuid,
  p_handover_evidence jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.receive') then raise exception 'Brand return handover permission required' using errcode='42501'; end if;
  if p_handover_evidence is null or jsonb_typeof(p_handover_evidence)<>'array' then raise exception 'Handover evidence must be a JSON array'; end if;
  if jsonb_array_length(p_handover_evidence)<1 or jsonb_array_length(p_handover_evidence)>20 then raise exception 'Handover proof is required'; end if;
  if exists (select 1 from jsonb_array_elements(p_handover_evidence) as x(value) where jsonb_typeof(x.value)<>'string' or length(btrim(x.value #>> '{}')) not between 1 and 500) then raise exception 'Handover evidence paths must be non-empty strings'; end if;
  if exists (select 1 from jsonb_array_elements(p_handover_evidence) as x(value) where not exists (select 1 from storage.objects o where o.bucket_id='inventory-evidence' and o.name=x.value #>> '{}' and (storage.foldername(o.name))[1]=v_org::text)) then raise exception 'Handover evidence object is missing or belongs to another organization'; end if;
  update public.brand_returns
     set status='handed_over',handed_over_at=now(),handed_over_by=auth.uid(),handover_evidence=p_handover_evidence
   where id=p_return_id and organization_id=v_org and status='issued';
  if not found then raise exception 'Issued brand return document not found'; end if;
end;
$$;
revoke all on function public.confirm_brand_return_handover(uuid,jsonb) from public,anon;
grant execute on function public.confirm_brand_return_handover(uuid,jsonb) to authenticated;

create trigger inventory_exceptions_audit after insert or update or delete on public.inventory_exceptions
for each row execute function public.audit_row_change();
create trigger brand_compensation_audit after insert or update or delete on public.brand_compensation_liabilities
for each row execute function public.audit_row_change();
create trigger brand_returns_audit after insert or update or delete on public.brand_returns
for each row execute function public.audit_row_change();
create trigger brand_return_lines_audit after insert or update or delete on public.brand_return_lines
for each row execute function public.audit_row_change();

create or replace function public.prevent_inventory_case_fact_delete()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin raise exception 'Inventory exception and brand return history cannot be deleted'; end; $$;
create trigger inventory_exceptions_no_delete before delete on public.inventory_exceptions for each row execute function public.prevent_inventory_case_fact_delete();
create trigger brand_returns_no_delete before delete on public.brand_returns for each row execute function public.prevent_inventory_case_fact_delete();
create trigger brand_return_lines_no_delete before delete on public.brand_return_lines for each row execute function public.prevent_inventory_case_fact_delete();
create trigger brand_compensation_no_delete before delete on public.brand_compensation_liabilities for each row execute function public.prevent_inventory_case_fact_delete();
