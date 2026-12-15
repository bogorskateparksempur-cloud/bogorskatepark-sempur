-- Run after migrations 001-004 on a disposable Supabase project.
-- Structural smoke checks only; these do not replace authenticated RLS/concurrency tests.
do $$
begin
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='product_variants_sku_global_uidx') then
    raise exception 'Missing global SKU unique index';
  end if;
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='product_variants_barcode_global_uidx') then
    raise exception 'Missing global barcode unique index';
  end if;
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='brands_sku_prefix_global_uidx') then
    raise exception 'Missing global brand prefix unique index';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.products'::regclass) then
    raise exception 'RLS is not enabled on products';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.product_variants'::regclass) then
    raise exception 'RLS is not enabled on product_variants';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='create_product_with_variants') then
    raise exception 'Missing atomic product creation RPC';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='append_product_variants') then
    raise exception 'Missing atomic append variants RPC';
  end if;
  if has_function_privilege('anon', 'public.create_product_with_variants(jsonb)', 'EXECUTE') then
    raise exception 'Anonymous role can execute product creation RPC';
  end if;
end;
$$;
