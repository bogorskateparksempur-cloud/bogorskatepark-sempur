-- BCM Phase 8: prevent one provider transaction reference from being applied twice.
-- Scope is organization + tender + normalized provider reference. The unique index
-- is the final concurrency guard; an application pre-check alone is not sufficient.
-- Existing duplicate references are reported and must be reconciled explicitly;
-- this migration never deletes, merges, or rewrites historical payment rows.

do $$
declare
  v_duplicate record;
begin
  select organization_id, tender_type, lower(btrim(provider_reference)) as normalized_reference,
         count(*) as duplicate_count, array_agg(id order by created_at, id) as payment_ids
    into v_duplicate
    from public.sale_payments
   where provider_reference is not null
     and btrim(provider_reference) <> ''
   group by organization_id, tender_type, lower(btrim(provider_reference))
  having count(*) > 1
   limit 1;

  if found then
    raise exception 'Cannot enforce provider reference uniqueness: organization %, tender %, reference %, payment rows %, duplicate count %. Reconcile these existing records with traceable adjustment entries, then retry migration.',
      v_duplicate.organization_id, v_duplicate.tender_type,
      v_duplicate.normalized_reference, v_duplicate.payment_ids,
      v_duplicate.duplicate_count
      using errcode = '23505';
  end if;
end;
$$;

create unique index if not exists sale_payments_provider_reference_uidx
  on public.sale_payments (
    organization_id,
    tender_type,
    lower(btrim(provider_reference))
  )
  where provider_reference is not null
    and btrim(provider_reference) <> '';

comment on index public.sale_payments_provider_reference_uidx is
  'Prevents duplicate provider transaction references within an organization and tender type; retries must reuse the original payment idempotency key.';
