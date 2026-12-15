-- BCM Phase 2.1 catalog hardening.
-- Apply only after migrations 001-003 have been reviewed and tested on a disposable database.

-- A barcode identifies a trade item independently of the organization. Keep NULL optional,
-- but never allow two issued variants to claim the same non-empty barcode.
create unique index if not exists product_variants_barcode_global_uidx
  on public.product_variants (upper(btrim(barcode)))
  where barcode is not null and btrim(barcode) <> '';

-- Global prefixes prevent predictable cross-organization SKU collisions.
-- This intentionally fails rather than silently rewriting existing brand identifiers.
create unique index if not exists brands_sku_prefix_global_uidx
  on public.brands (sku_prefix);

-- Prefixes are historical identifiers: once issued to a brand they remain reserved,
-- even after that brand changes its current prefix. This prevents old SKU strings
-- from colliding with future article counters belonging to another brand.
create table if not exists public.brand_sku_prefix_registry (
  sku_prefix text primary key check (sku_prefix ~ '^[A-Z0-9]{1,8}$'),
  brand_id uuid not null references public.brands(id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  first_issued_at timestamptz not null default now()
);

insert into public.brand_sku_prefix_registry (sku_prefix, brand_id, organization_id)
select sku_prefix, id, organization_id from public.brands
on conflict (sku_prefix) do nothing;

alter table public.brand_sku_prefix_registry enable row level security;
revoke all on public.brand_sku_prefix_registry from public, anon, authenticated;

create or replace function public.reserve_brand_sku_prefix()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.sku_prefix is not distinct from old.sku_prefix then
    return new;
  end if;
  insert into public.brand_sku_prefix_registry (sku_prefix, brand_id, organization_id)
  values (new.sku_prefix, new.id, new.organization_id)
  on conflict (sku_prefix) do nothing;
  if exists (
    select 1 from public.brand_sku_prefix_registry r
     where r.sku_prefix = new.sku_prefix and r.brand_id <> new.id
  ) then
    raise exception 'SKU prefix % has already been issued and cannot be reused', new.sku_prefix;
  end if;
  return new;
end;
$$;

revoke all on function public.reserve_brand_sku_prefix() from public, anon, authenticated;
drop trigger if exists brands_reserve_sku_prefix on public.brands;
create trigger brands_reserve_sku_prefix
after insert or update of sku_prefix on public.brands
for each row execute function public.reserve_brand_sku_prefix();

-- Read-only effective-price service for Management and future POS consumers.
-- Future-dated prices are excluded until their effective timestamp.
create or replace view public.variant_active_prices
with (security_invoker = true)
as
select distinct on (pp.organization_id, pp.variant_id)
  pp.organization_id,
  pp.variant_id,
  pp.id as price_id,
  pp.selling_price,
  pp.effective_from,
  pp.change_reason
from public.product_prices pp
join public.product_variants pv
  on pv.id = pp.variant_id and pv.organization_id = pp.organization_id and pv.is_active = true
join public.products p
  on p.id = pv.product_id and p.organization_id = pv.organization_id and p.is_active = true
join public.brands b
  on b.id = p.brand_id and b.organization_id = p.organization_id and b.is_active = true
where pp.effective_from <= now()
  and exists (
    select 1 from public.brand_contracts bc
     where bc.organization_id = b.organization_id
       and bc.brand_id = b.id
       and bc.status = 'active'
       and bc.starts_on <= (now() at time zone 'Asia/Jakarta')::date
       and (bc.ends_on is null or bc.ends_on >= (now() at time zone 'Asia/Jakarta')::date)
  )
order by pp.organization_id, pp.variant_id, pp.effective_from desc, pp.created_at desc;

grant select on public.variant_active_prices to authenticated;
revoke all on public.variant_active_prices from anon;

-- Controlled product metadata/status update. Published SKU identity is not touched.
create or replace function public.update_product_master(
  p_product_id uuid,
  p_product_name text,
  p_category text default null,
  p_description text default null,
  p_is_active boolean default null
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
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_product_name is null or btrim(p_product_name) = '' or length(btrim(p_product_name)) > 160 then
    raise exception 'Product name is required (max 160 characters)';
  end if;
  if p_category is not null and length(btrim(p_category)) > 100 then
    raise exception 'Category exceeds 100 characters';
  end if;
  if p_description is not null and length(btrim(p_description)) > 1000 then
    raise exception 'Description exceeds 1000 characters';
  end if;

  update public.products
     set product_name = btrim(p_product_name),
         category = nullif(btrim(coalesce(p_category, '')), ''),
         description = nullif(btrim(coalesce(p_description, '')), ''),
         is_active = coalesce(p_is_active, is_active)
   where id = p_product_id and organization_id = v_org;
  if not found then raise exception 'Product not found in active organization'; end if;
end;
$$;

revoke all on function public.update_product_master(uuid,text,text,text,boolean) from public, anon;
grant execute on function public.update_product_master(uuid,text,text,text,boolean) to authenticated;

-- Update only descriptive variant attributes and active state. SKU, article number,
-- variant number, brand, product, and organization are deliberately immutable.
create or replace function public.update_product_variant_details(
  p_variant_id uuid,
  p_variant_name text,
  p_size text default null,
  p_color text default null,
  p_barcode text default null,
  p_is_active boolean default null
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
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_variant_name is null or btrim(p_variant_name) = '' or length(btrim(p_variant_name)) > 120 then
    raise exception 'Variant name is required (max 120 characters)';
  end if;
  if p_size is not null and length(btrim(p_size)) > 40 then raise exception 'Size exceeds 40 characters'; end if;
  if p_color is not null and length(btrim(p_color)) > 60 then raise exception 'Color exceeds 60 characters'; end if;
  if p_barcode is not null and length(btrim(p_barcode)) > 64 then raise exception 'Barcode exceeds 64 characters'; end if;

  update public.product_variants
     set variant_name = btrim(p_variant_name),
         size = nullif(btrim(coalesce(p_size, '')), ''),
         color = nullif(btrim(coalesce(p_color, '')), ''),
         barcode = nullif(btrim(coalesce(p_barcode, '')), ''),
         is_active = coalesce(p_is_active, is_active)
   where id = p_variant_id and organization_id = v_org;
  if not found then raise exception 'Product variant not found in active organization'; end if;
end;
$$;

revoke all on function public.update_product_variant_details(uuid,text,text,text,text,boolean) from public, anon;
grant execute on function public.update_product_variant_details(uuid,text,text,text,text,boolean) to authenticated;

-- Append new variants to an existing article. Variant numbers are monotonically allocated
-- under a product row lock; existing numbers and SKUs are never changed or reused.
create or replace function public.append_product_variants(
  p_product_id uuid,
  p_variants jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_product public.products%rowtype;
  v_brand public.brands%rowtype;
  v_next bigint;
  v_item jsonb;
  v_count integer := 0;
  v_variant_no bigint;
  v_article bigint;
  v_prefix text;
  v_variant_name text;
  v_barcode text;
  v_sku text;
  v_price numeric(18,2);
  v_variant_id uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if coalesce(jsonb_typeof(p_variants), '') <> 'array' then
    raise exception 'Variants must be an array';
  end if;
  if jsonb_array_length(p_variants) < 1 or jsonb_array_length(p_variants) > 999 then
    raise exception 'Provide between 1 and 999 variants';
  end if;

  select * into v_product
    from public.products
   where id = p_product_id and organization_id = v_org
   for update;
  if not found then raise exception 'Product not found in active organization'; end if;
  if not v_product.is_active then raise exception 'Cannot append variants to an inactive product'; end if;

  select * into v_brand
    from public.brands
   where id = v_product.brand_id and organization_id = v_org and is_active = true
   for update;
  if not found then raise exception 'Active brand not found'; end if;

  select coalesce(max(variant_number)::bigint, 0) + 1 into v_next
    from public.product_variants
   where organization_id = v_org and product_id = p_product_id;
  select article_number, split_part(sku, '-', 1)
    into v_article, v_prefix
    from public.product_variants
   where organization_id = v_org and product_id = p_product_id
   order by variant_number
   limit 1;
  if v_article is null or v_prefix is null or v_prefix = '' then
    raise exception 'Cannot append variants because the product has no valid issued SKU identity';
  end if;

  for v_item in select value from jsonb_array_elements(p_variants)
  loop
    v_count := v_count + 1;
    v_variant_no := v_next + v_count - 1;
    if v_variant_no > 2147483647 then raise exception 'Variant number limit reached'; end if;
    v_variant_name := nullif(btrim(v_item->>'variant_name'), '');
    if v_variant_name is null or length(v_variant_name) > 120 then
      raise exception 'Variant name is required (max 120 characters)';
    end if;
    if coalesce(v_item->>'selling_price','') !~ '^([0-9]+)(\.[0-9]{1,2})?$' then
      raise exception 'Invalid selling price';
    end if;
    v_price := (v_item->>'selling_price')::numeric(18,2);
    if v_price <= 0 then raise exception 'Selling price must be greater than zero'; end if;
    v_barcode := nullif(btrim(v_item->>'barcode'), '');
    if v_barcode is not null and length(v_barcode) > 64 then raise exception 'Barcode exceeds 64 characters'; end if;
    if length(coalesce(btrim(v_item->>'size'),'')) > 40 then raise exception 'Size exceeds 40 characters'; end if;
    if length(coalesce(btrim(v_item->>'color'),'')) > 60 then raise exception 'Color exceeds 60 characters'; end if;
    v_sku := v_prefix || '-' || lpad(v_article::text,3,'0') || '-' || lpad(v_variant_no::text,3,'0');

    insert into public.product_variants(
      organization_id, product_id, brand_id, article_number, variant_number,
      sku, barcode, variant_name, size, color
    ) values (
      v_org, p_product_id, v_brand.id, v_article, v_variant_no,
      v_sku, v_barcode, v_variant_name,
      nullif(btrim(v_item->>'size'), ''), nullif(btrim(v_item->>'color'), '')
    ) returning id into v_variant_id;

    insert into public.product_prices(organization_id, variant_id, selling_price, effective_from, change_reason, created_by)
    values(v_org, v_variant_id, v_price, now(), 'Harga awal varian tambahan', auth.uid());
  end loop;
  return v_count;
end;
$$;

revoke all on function public.append_product_variants(uuid,jsonb) from public, anon;
grant execute on function public.append_product_variants(uuid,jsonb) to authenticated;

-- Explicitly restrict callable SECURITY DEFINER helpers to authenticated sessions.
-- Trigger functions remain executable by PostgreSQL as trigger handlers.
revoke all on function public.current_user_org_id() from public, anon;
revoke all on function public.current_user_role() from public, anon;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.current_user_org_id() to authenticated;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.is_owner() to authenticated;
