-- Run after migrations 001-019 on a disposable PostgreSQL/Supabase database.
-- Structural check only; real concurrent duplicate insertion requires the staging test.
do $$
declare
  v_index_def text;
begin
  if to_regclass('public.sale_payments_provider_reference_uidx') is null then
    raise exception 'Missing provider transaction reference unique index';
  end if;

  select pg_get_indexdef('public.sale_payments_provider_reference_uidx'::regclass)
    into v_index_def;

  if position('UNIQUE INDEX' in upper(v_index_def)) = 0
     or position('organization_id' in v_index_def) = 0
     or position('tender_type' in v_index_def) = 0
     or position('lower(btrim(provider_reference))' in v_index_def) = 0
     or position('WHERE' in upper(v_index_def)) = 0 then
    raise exception 'Provider reference index does not enforce the expected normalized scoped uniqueness: %', v_index_def;
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname='public'
       and indexname='sale_payments_provider_reference_uidx'
       and indexdef ilike '%UNIQUE%'
  ) then
    raise exception 'Provider reference index is not unique';
  end if;
end;
$$;
