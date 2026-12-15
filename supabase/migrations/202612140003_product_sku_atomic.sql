-- BCM Phase 2 hardening: globally unique immutable SKU + atomic product/variant/price creation.
-- Apply after 001_foundation.sql and 002_brand_product.sql on a disposable project first.

-- SKU is a global identifier, not merely unique within an organization.
create unique index if not exists product_variants_sku_global_uidx
  on public.product_variants (sku);

-- Complete organization-scoped referential integrity using composite keys.
do $$ begin
  if not exists (select 1 from pg_constraint where conname='products_org_brand_fk') then
    alter table public.products add constraint products_org_brand_fk
      foreign key (organization_id, brand_id)
      references public.brands (organization_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='variants_org_product_fk') then
    alter table public.product_variants add constraint variants_org_product_fk
      foreign key (organization_id, product_id)
      references public.products (organization_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='variants_org_brand_fk') then
    alter table public.product_variants add constraint variants_org_brand_fk
      foreign key (organization_id, brand_id)
      references public.brands (organization_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='prices_org_variant_fk') then
    alter table public.product_prices add constraint prices_org_variant_fk
      foreign key (organization_id, variant_id)
      references public.product_variants (organization_id, id) on delete restrict;
  end if;
end $$;

-- A published SKU is immutable. Retire/deactivate it; never rename or reuse it.
create or replace function public.prevent_variant_sku_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.sku is distinct from old.sku
     or new.article_number is distinct from old.article_number
     or new.variant_number is distinct from old.variant_number
     or new.brand_id is distinct from old.brand_id
     or new.organization_id is distinct from old.organization_id then
    raise exception 'Published SKU identity is immutable';
  end if;
  return new;
end; $$;
drop trigger if exists product_variant_identity_immutable on public.product_variants;
create trigger product_variant_identity_immutable
before update on public.product_variants
for each row execute function public.prevent_variant_sku_mutation();

create or replace function public.prevent_variant_sku_delete()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Published SKU records cannot be deleted; deactivate the variant instead';
end; $$;
drop trigger if exists product_variant_no_delete on public.product_variants;
create trigger product_variant_no_delete
before delete on public.product_variants
for each row execute function public.prevent_variant_sku_delete();

-- Prefix changes only affect future products. Existing SKU strings remain unchanged.
create or replace function public.create_product_with_variants(p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_brand public.brands%rowtype;
  v_product_id uuid;
  v_article bigint;
  v_item jsonb;
  v_variant_no integer := 0;
  v_variant_id uuid;
  v_name text;
  v_category text;
  v_description text;
  v_variant_name text;
  v_sku text;
  v_barcode text;
  v_price numeric(18,2);
  v_variants jsonb;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid product payload';
  end if;

  v_name := nullif(btrim(p_payload->>'product_name'), '');
  v_category := nullif(btrim(p_payload->>'category'), '');
  v_description := nullif(btrim(p_payload->>'description'), '');
  v_variants := p_payload->'variants';
  if v_name is null or length(v_name) > 160 then raise exception 'Product name is required (max 160 characters)'; end if;
  if v_category is not null and length(v_category) > 100 then raise exception 'Category exceeds 100 characters'; end if;
  if v_description is not null and length(v_description) > 1000 then raise exception 'Description exceeds 1000 characters'; end if;
  if coalesce(jsonb_typeof(v_variants), '') <> 'array' then
    raise exception 'Variants must be an array';
  end if;
  if jsonb_array_length(v_variants) < 1 or jsonb_array_length(v_variants) > 999 then
    raise exception 'Provide between 1 and 999 variants';
  end if;

  select * into v_brand from public.brands
    where id = (p_payload->>'brand_id')::uuid and organization_id = v_org and is_active = true
    for update;
  if not found then raise exception 'Active brand not found'; end if;

  -- Locking the brand row serializes article allocation for this brand.
  insert into public.sku_sequences(organization_id, brand_id, next_article_number)
  values(v_org, v_brand.id, 2)
  on conflict (organization_id, brand_id)
  do update set next_article_number = public.sku_sequences.next_article_number + 1,
                updated_at = now()
  returning next_article_number - 1 into v_article;

  insert into public.products(organization_id, brand_id, product_name, category, description, created_by)
  values(v_org, v_brand.id, v_name, v_category, v_description, auth.uid())
  returning id into v_product_id;

  for v_item in select value from jsonb_array_elements(v_variants)
  loop
    v_variant_no := v_variant_no + 1;
    v_variant_name := nullif(btrim(v_item->>'variant_name'), '');
    if v_variant_name is null or length(v_variant_name) > 120 then raise exception 'Variant name is required (max 120 characters)'; end if;
    if coalesce(v_item->>'selling_price','') !~ '^([0-9]+)(\.[0-9]{1,2})?$' then raise exception 'Invalid selling price'; end if;
    v_price := (v_item->>'selling_price')::numeric(18,2);
    if v_price <= 0 then raise exception 'Selling price must be greater than zero'; end if;
    v_barcode := nullif(btrim(v_item->>'barcode'), '');
    if v_barcode is not null and length(v_barcode) > 64 then raise exception 'Barcode exceeds 64 characters'; end if;
    if length(coalesce(btrim(v_item->>'size'),'')) > 40 then raise exception 'Size exceeds 40 characters'; end if;
    if length(coalesce(btrim(v_item->>'color'),'')) > 60 then raise exception 'Color exceeds 60 characters'; end if;
    v_sku := v_brand.sku_prefix || '-' || lpad(v_article::text,3,'0') || '-' || lpad(v_variant_no::text,3,'0');

    insert into public.product_variants(
      organization_id, product_id, brand_id, article_number, variant_number,
      sku, barcode, variant_name, size, color
    ) values (
      v_org, v_product_id, v_brand.id, v_article, v_variant_no,
      v_sku, v_barcode, v_variant_name,
      nullif(btrim(v_item->>'size'), ''), nullif(btrim(v_item->>'color'), '')
    ) returning id into v_variant_id;

    insert into public.product_prices(organization_id, variant_id, selling_price, effective_from, change_reason, created_by)
    values(v_org, v_variant_id, v_price, now(), 'Harga awal saat pembuatan produk', auth.uid());
  end loop;

  return v_product_id;
end; $$;

revoke all on function public.create_product_with_variants(jsonb) from public, anon;
grant execute on function public.create_product_with_variants(jsonb) to authenticated;

-- Prevent direct table writes from bypassing the atomic server-side product workflow.
revoke insert, update, delete on public.products from anon, authenticated;
revoke insert, update, delete on public.product_variants from anon, authenticated;
revoke insert, update, delete on public.product_prices from anon, authenticated;
grant select on public.products, public.product_variants, public.product_prices to authenticated;

-- Keep article counters completely inaccessible to browser clients. The RPC is the only allocator path.
revoke all on public.sku_sequences from anon, authenticated;
revoke all on function public.allocate_brand_article_number(uuid) from public, anon, authenticated;

-- Consistent updated_at values for mutable catalog records.
drop trigger if exists products_touch_updated_at on public.products;
create trigger products_touch_updated_at before update on public.products
for each row execute function public.touch_updated_at();
drop trigger if exists variants_touch_updated_at on public.product_variants;
create trigger variants_touch_updated_at before update on public.product_variants
for each row execute function public.touch_updated_at();


-- Price changes are append-only and effective-dated. The previous price row is never edited.
create unique index if not exists product_prices_variant_effective_uidx
  on public.product_prices (variant_id, effective_from);

create or replace function public.add_variant_price(
  p_variant_id uuid,
  p_selling_price numeric,
  p_effective_from timestamptz default now(),
  p_change_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_latest timestamptz;
  v_price_id uuid;
begin
  v_org := public.current_user_org_id();
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  if p_selling_price is null or p_selling_price <= 0 then
    raise exception 'Selling price must be greater than zero';
  end if;
  if p_effective_from is null then raise exception 'Effective date is required'; end if;
  if p_selling_price <> round(p_selling_price, 2) then raise exception 'Selling price supports at most two decimal places'; end if;
  if length(coalesce(p_change_reason,'')) > 300 then raise exception 'Change reason exceeds 300 characters'; end if;
  perform 1 from public.product_variants
    where id=p_variant_id and organization_id=v_org and is_active=true
    for update;
  if not found then raise exception 'Active product variant not found'; end if;
  select max(effective_from) into v_latest from public.product_prices
    where organization_id=v_org and variant_id=p_variant_id;
  if v_latest is not null and p_effective_from <= v_latest then
    raise exception 'New price effective date must be later than the latest recorded price';
  end if;
  insert into public.product_prices(organization_id,variant_id,selling_price,effective_from,change_reason,created_by)
  values(v_org,p_variant_id,p_selling_price,p_effective_from,nullif(btrim(p_change_reason),''),auth.uid())
  returning id into v_price_id;
  return v_price_id;
end; $$;

revoke all on function public.add_variant_price(uuid,numeric,timestamptz,text) from public, anon;
grant execute on function public.add_variant_price(uuid,numeric,timestamptz,text) to authenticated;
