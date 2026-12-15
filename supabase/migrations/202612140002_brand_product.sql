-- BCM Phase 2: Brand, owner, consignment agreement, product, variants and SKU.
-- Apply only after Phase 1 foundation migration has been reviewed and applied
-- to a disposable Supabase project. This migration has NOT been executed here.

create table if not exists public.brand_owners (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  full_name text not null,
  phone text,
  email text,
  identity_note text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  owner_id uuid not null references public.brand_owners(id) on delete restrict,
  brand_code text not null,
  name text not null,
  sku_prefix text not null,
  description text,
  contact_phone text,
  contact_email text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, brand_code),
  unique (organization_id, name),
  unique (organization_id, sku_prefix),
  unique (organization_id, id),
  check (brand_code ~ '^[A-Z0-9_-]{2,20}$'),
  check (sku_prefix ~ '^[A-Z0-9]{1,8}$')
);

create table if not exists public.brand_contracts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null references public.brands(id) on delete restrict,
  contract_number text not null,
  starts_on date not null,
  ends_on date,
  settlement_frequency text not null default 'monthly' check (settlement_frequency = 'monthly'),
  brand_share_percent numeric(5,2) not null default 85.00 check (brand_share_percent = 85.00),
  store_share_percent numeric(5,2) not null default 15.00 check (store_share_percent = 15.00),
  max_consignment_days integer not null default 30 check (max_consignment_days = 30),
  signed_document_path text,
  status text not null default 'draft' check (status in ('draft','active','expired','terminated')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  unique (organization_id, contract_number),
  unique (organization_id, brand_id, id),
  check (ends_on is null or ends_on >= starts_on),
  check (brand_share_percent + store_share_percent = 100.00)
);

create table if not exists public.brand_settlement_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null references public.brands(id) on delete restrict,
  bank_name text not null,
  account_holder text not null,
  account_number_encrypted text,
  account_number_masked text not null,
  is_primary boolean not null default false,
  is_active boolean not null default true,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict
);

create unique index if not exists brand_one_primary_settlement_account
on public.brand_settlement_accounts(organization_id, brand_id)
where is_primary = true and is_active = true;

create table if not exists public.sku_sequences (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null references public.brands(id) on delete restrict,
  next_article_number bigint not null default 1 check (next_article_number > 0),
  updated_at timestamptz not null default now(),
  primary key (organization_id, brand_id)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  brand_id uuid not null references public.brands(id) on delete restrict,
  product_name text not null,
  category text,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  unique (organization_id, id)
);

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  brand_id uuid not null references public.brands(id) on delete restrict,
  article_number bigint not null check (article_number > 0),
  variant_number integer not null check (variant_number > 0),
  sku text not null,
  barcode text,
  variant_name text not null,
  size text,
  color text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku),
  unique (organization_id, barcode),
  unique (organization_id, product_id, variant_number),
  unique (organization_id, brand_id, article_number, variant_number),
  unique (organization_id, id)
);

create table if not exists public.product_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  variant_id uuid not null references public.product_variants(id) on delete restrict,
  selling_price numeric(18,2) not null check (selling_price > 0),
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  change_reason text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete restrict,
  check (effective_until is null or effective_until > effective_from)
);

create index if not exists brands_org_active_idx on public.brands(organization_id,is_active);
create index if not exists products_org_brand_idx on public.products(organization_id,brand_id,is_active);
create index if not exists variants_org_product_idx on public.product_variants(organization_id,product_id,is_active);
create index if not exists prices_variant_effective_idx on public.product_prices(variant_id,effective_from desc);

-- Ensure brand and product references belong to the same organization.
create or replace function public.validate_brand_org_refs()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.brands b where b.id = new.brand_id and b.organization_id = new.organization_id) then
    raise exception 'Brand does not belong to this organization';
  end if;
  return new;
end; $$;

create or replace function public.validate_product_variant_refs()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.products p where p.id = new.product_id and p.brand_id = new.brand_id and p.organization_id = new.organization_id) then
    raise exception 'Product, brand and organization references do not match';
  end if;
  return new;
end; $$;

drop trigger if exists products_validate_brand_org on public.products;
create trigger products_validate_brand_org before insert or update on public.products
for each row execute function public.validate_brand_org_refs();

drop trigger if exists variants_validate_refs on public.product_variants;
create trigger variants_validate_refs before insert or update on public.product_variants
for each row execute function public.validate_product_variant_refs();

-- Atomic article number allocation. Call from a trusted server function; never accept a client-supplied next number.
create or replace function public.allocate_brand_article_number(p_brand_id uuid)
returns bigint language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_org uuid;
  v_next bigint;
begin
  v_org := public.current_user_org_id();
  if v_org is null or not public.is_owner() then
    raise exception 'Owner access required';
  end if;
  if not exists (select 1 from public.brands where id=p_brand_id and organization_id=v_org and is_active=true) then
    raise exception 'Active brand not found';
  end if;
  insert into public.sku_sequences(organization_id,brand_id,next_article_number)
  values(v_org,p_brand_id,2)
  on conflict (organization_id,brand_id)
  do update set next_article_number = public.sku_sequences.next_article_number + 1,
                updated_at = now()
  returning next_article_number - 1 into v_next;
  if v_next = 1 then return 1; end if;
  return v_next;
end; $$;

-- RLS: owner-only administration. No anon access. Read access remains within organization.
alter table public.brand_owners enable row level security;
alter table public.brands enable row level security;
alter table public.brand_contracts enable row level security;
alter table public.brand_settlement_accounts enable row level security;
alter table public.sku_sequences enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.product_prices enable row level security;

do $$
declare t text;
begin
  foreach t in array array['brand_owners','brands','brand_contracts','brand_settlement_accounts','sku_sequences','products','product_variants','product_prices']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (organization_id = public.current_user_org_id() and public.is_owner()) with check (organization_id = public.current_user_org_id() and public.is_owner())', t || '_owner_all', t);
    execute format('revoke all on public.%I from anon', t);
    if t = 'sku_sequences' then
      execute format('grant select on public.%I to authenticated', t);
    else
      execute format('grant select, insert, update on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

-- Audit all mutable master data. SKU sequence is an internal allocator and is not exposed to client writes.
drop trigger if exists brand_owners_audit on public.brand_owners;
create trigger brand_owners_audit after insert or update or delete on public.brand_owners for each row execute function public.audit_row_change();
drop trigger if exists brands_audit on public.brands;
create trigger brands_audit after insert or update or delete on public.brands for each row execute function public.audit_row_change();
drop trigger if exists brand_contracts_audit on public.brand_contracts;
create trigger brand_contracts_audit after insert or update or delete on public.brand_contracts for each row execute function public.audit_row_change();
drop trigger if exists brand_settlement_accounts_audit on public.brand_settlement_accounts;
create trigger brand_settlement_accounts_audit after insert or update or delete on public.brand_settlement_accounts for each row execute function public.audit_row_change();
drop trigger if exists products_audit on public.products;
create trigger products_audit after insert or update or delete on public.products for each row execute function public.audit_row_change();
drop trigger if exists variants_audit on public.product_variants;
create trigger variants_audit after insert or update or delete on public.product_variants for each row execute function public.audit_row_change();
drop trigger if exists prices_audit on public.product_prices;
create trigger prices_audit after insert or update or delete on public.product_prices for each row execute function public.audit_row_change();


-- Validate owner and contract references are organization-consistent.
create or replace function public.validate_brand_owner_org()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.brand_owners o
    where o.id = new.owner_id and o.organization_id = new.organization_id) then
    raise exception 'Brand owner does not belong to this organization';
  end if;
  return new;
end; $$;
drop trigger if exists brands_validate_owner_org on public.brands;
create trigger brands_validate_owner_org before insert or update on public.brands
for each row execute function public.validate_brand_owner_org();

create or replace function public.validate_contract_brand_org()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.brands b
    where b.id = new.brand_id and b.organization_id = new.organization_id) then
    raise exception 'Contract brand does not belong to this organization';
  end if;
  return new;
end; $$;
drop trigger if exists contracts_validate_brand_org on public.brand_contracts;
create trigger contracts_validate_brand_org before insert or update on public.brand_contracts
for each row execute function public.validate_contract_brand_org();

-- Prevent overlapping active contracts for the same brand.
create or replace function public.prevent_overlapping_brand_contracts()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status = 'active' and exists (
    select 1 from public.brand_contracts c
    where c.organization_id = new.organization_id and c.brand_id = new.brand_id
      and c.id <> new.id and c.status = 'active'
      and daterange(c.starts_on, coalesce(c.ends_on, 'infinity'::date), '[]')
          && daterange(new.starts_on, coalesce(new.ends_on, 'infinity'::date), '[]')
  ) then raise exception 'Another active contract overlaps this contract period'; end if;
  return new;
end; $$;
drop trigger if exists contracts_no_overlap on public.brand_contracts;
create trigger contracts_no_overlap before insert or update on public.brand_contracts
for each row execute function public.prevent_overlapping_brand_contracts();

-- Price history is append-only; corrections must be represented by a new record.
create or replace function public.prevent_product_price_mutation()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Price history is append-only; create a new price record';
end; $$;
drop trigger if exists product_prices_immutable on public.product_prices;
create trigger product_prices_immutable before update or delete on public.product_prices
for each row execute function public.prevent_product_price_mutation();

-- Make the internal SKU counter read-only to authenticated clients.
revoke insert, update, delete on public.sku_sequences from anon, authenticated;

-- Explicit grants for the allocator; its body enforces owner role and organization scope.
revoke all on function public.allocate_brand_article_number(uuid) from public, anon;
grant execute on function public.allocate_brand_article_number(uuid) to authenticated;
