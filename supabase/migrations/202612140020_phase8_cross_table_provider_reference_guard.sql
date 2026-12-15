-- BCM Phase 8: provider references must be unique across both initial payment
-- attempts and later unknown-payment reconciliation records.
-- The per-table unique index from migration 019 is retained. This trigger closes
-- the cross-table gap and serializes concurrent claims using a transaction lock.
-- A reference may appear in both tables for the SAME payment (initial observation
-- followed by trusted reconciliation), but never for two different payments.

do $$
declare
  v_duplicate record;
begin
  with all_claims as (
    select sp.organization_id, sp.tender_type,
           lower(btrim(sp.provider_reference)) as normalized_reference,
           sp.id as payment_id
      from public.sale_payments sp
     where sp.provider_reference is not null and btrim(sp.provider_reference) <> ''
    union all
    select r.organization_id, sp.tender_type,
           lower(btrim(r.provider_reference)) as normalized_reference,
           r.payment_id
      from public.sale_payment_reconciliations r
      join public.sale_payments sp
        on sp.organization_id=r.organization_id and sp.id=r.payment_id
     where r.provider_reference is not null and btrim(r.provider_reference) <> ''
  )
  select organization_id, tender_type, normalized_reference,
         array_agg(distinct payment_id) as payment_ids,
         count(distinct payment_id) as payment_count
    into v_duplicate
    from all_claims
   group by organization_id, tender_type, normalized_reference
  having count(distinct payment_id) > 1
   limit 1;

  if found then
    raise exception 'Cannot enforce cross-table provider reference uniqueness: organization %, tender %, reference %, payment rows %. Reconcile these records explicitly before retrying migration.',
      v_duplicate.organization_id, v_duplicate.tender_type,
      v_duplicate.normalized_reference, v_duplicate.payment_ids
      using errcode='23505';
  end if;
end;
$$;

create or replace function public.guard_cross_table_provider_reference()
returns trigger
language plpgsql
set search_path=public,pg_temp
as $$
declare
  v_tender text;
  v_reference text;
  v_payment_id uuid;
  v_org uuid;
begin
  if tg_table_name='sale_payments' then
    v_org := new.organization_id;
    v_tender := new.tender_type;
    v_reference := nullif(lower(btrim(new.provider_reference)), '');
    v_payment_id := new.id;
  elsif tg_table_name='sale_payment_reconciliations' then
    v_org := new.organization_id;
    v_payment_id := new.payment_id;
    v_reference := nullif(lower(btrim(new.provider_reference)), '');
    select sp.tender_type into v_tender
      from public.sale_payments sp
     where sp.organization_id=v_org and sp.id=v_payment_id;
    if not found then
      raise exception 'Cannot claim provider reference for missing payment %', v_payment_id
        using errcode='23503';
    end if;
  else
    raise exception 'Unsupported provider-reference guard table %', tg_table_name;
  end if;

  if v_reference is null then
    return new;
  end if;

  -- Same lock key in both triggers prevents a payment insert and a reconciliation
  -- insert from racing past each other's cross-table existence check.
  perform pg_advisory_xact_lock(
    hashtextextended(v_org::text || ':' || v_tender || ':' || v_reference, 0)
  );

  if tg_table_name='sale_payments' then
    if exists (
      select 1
        from public.sale_payment_reconciliations r
        join public.sale_payments sp
          on sp.organization_id=r.organization_id and sp.id=r.payment_id
       where r.organization_id=v_org
         and sp.tender_type=v_tender
         and r.payment_id<>v_payment_id
         and r.provider_reference is not null
         and lower(btrim(r.provider_reference))=v_reference
    ) then
      raise exception 'Provider reference is already claimed by another reconciled payment'
        using errcode='23505';
    end if;
  else
    if exists (
      select 1 from public.sale_payments sp
       where sp.organization_id=v_org and sp.tender_type=v_tender
         and sp.id<>v_payment_id
         and sp.provider_reference is not null
         and lower(btrim(sp.provider_reference))=v_reference
    ) or exists (
      select 1
        from public.sale_payment_reconciliations r
        join public.sale_payments sp
          on sp.organization_id=r.organization_id and sp.id=r.payment_id
       where r.organization_id=v_org and sp.tender_type=v_tender
         and r.payment_id<>v_payment_id
         and r.provider_reference is not null
         and lower(btrim(r.provider_reference))=v_reference
    ) then
      raise exception 'Provider reference is already claimed by another payment or reconciliation'
        using errcode='23505';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_cross_table_provider_reference() from public,anon,authenticated;

drop trigger if exists sale_payments_cross_table_provider_reference_guard on public.sale_payments;
create trigger sale_payments_cross_table_provider_reference_guard
before insert on public.sale_payments
for each row execute function public.guard_cross_table_provider_reference();

drop trigger if exists sale_payment_reconciliations_cross_table_provider_reference_guard on public.sale_payment_reconciliations;
create trigger sale_payment_reconciliations_cross_table_provider_reference_guard
before insert on public.sale_payment_reconciliations
for each row execute function public.guard_cross_table_provider_reference();

comment on function public.guard_cross_table_provider_reference() is
  'Serializes provider reference claims across sale_payments and sale_payment_reconciliations; the same reference is allowed only for the same payment.';
