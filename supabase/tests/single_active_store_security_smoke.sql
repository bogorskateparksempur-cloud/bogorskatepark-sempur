-- Read-only structural acceptance for BCM's single-active-store invariant.
do $$
declare
  v_index record;
  v_contract text;
begin
  select i.indisunique, pg_get_expr(i.indpred, i.indrelid) as predicate
    into v_index
    from pg_index i
    join pg_class c on c.oid=i.indexrelid
    join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public'
     and c.relname='outlets_one_active_per_organization';

  if not found or not v_index.indisunique
     or v_index.predicate not ilike '%is_active%' then
    raise exception 'BCM single-active-store unique partial index is missing or invalid';
  end if;

  select pg_get_functiondef('public.get_pos_integration_contract()'::regprocedure)
    into v_contract;
  -- The invariant was published at revision 25; later additive revisions must keep advertising it.
  if v_contract not like '%single_active_store_per_organization%'
     or v_contract !~ '''schema_revision'',(2[5-9]|[3-9][0-9])'
     or v_contract !~ '''minimum_schema_revision'',(2[5-9]|[3-9][0-9])' then
    raise exception 'POS contract does not require the database single-store invariant (revision 25 or later)';
  end if;
end;
$$;
