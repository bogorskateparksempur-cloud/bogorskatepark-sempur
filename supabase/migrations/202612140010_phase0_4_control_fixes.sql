-- BCM Phase 0-4 corrective hardening.
-- Fixes two verified defects: non-cash payment status escalation and settlement due-date arithmetic.
-- Apply only to a disposable Supabase project until independently reviewed.

create or replace function public.guard_sale_payment_verification()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.tender_type <> 'cash' and new.status = 'paid' then
    raise exception 'Non-cash tenders must remain pending/unknown until owner reconciliation against an official provider or bank record';
  end if;
  if new.tender_type = 'cash' and new.status = 'paid' then
    if new.verified_at is null or coalesce(new.verification_source,'') <> 'cashier_recorded' then
      raise exception 'Cash payment requires cashier-recorded verification';
    end if;
  end if;
  if new.status = 'unknown' and new.tender_type = 'cash' then
    raise exception 'Cash tender cannot use electronic unknown-payment reconciliation';
  end if;
  return new;
end;
$$;

drop trigger if exists sale_payment_verification_guard on public.sale_payments;
create trigger sale_payment_verification_guard
before insert on public.sale_payments
for each row execute function public.guard_sale_payment_verification();

create or replace function public.guard_payment_reconciliation_source()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.verification_source not in ('merchant_dashboard','bank_statement','edc_terminal_batch','bank_confirmation') then
    raise exception 'Reconciliation source must be an approved official verification channel';
  end if;
  if new.resolution_status = 'paid' and coalesce(length(btrim(new.provider_reference)),0) < 4 then
    raise exception 'Paid reconciliation requires an official provider/bank reference';
  end if;
  if coalesce(length(btrim(new.evidence_path)),0) < 3 then
    raise exception 'Private evidence path is required';
  end if;
  return new;
end;
$$;

drop trigger if exists payment_reconciliation_source_guard on public.sale_payment_reconciliations;
create trigger payment_reconciliation_source_guard
before insert on public.sale_payment_reconciliations
for each row execute function public.guard_payment_reconciliation_source();

-- Preserve the locked 1-5 following-month settlement rule. Weekends move forward;
-- official Indonesian bank holidays still require a verified calendar/owner check.
create or replace function public.create_monthly_brand_settlements(p_period_start date)
returns integer
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := public.current_user_org_id();
  v_start date;
  v_end date;
  v_due date;
  v_count integer := 0;
  r record;
  v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_period_start is null or p_period_start > current_date then raise exception 'Settlement period must not be in the future'; end if;
  v_start := date_trunc('month',p_period_start)::date;
  v_end := (v_start + interval '1 month - 1 day')::date;
  if v_end >= (now() at time zone 'Asia/Jakarta')::date then raise exception 'Only closed calendar months can be settled'; end if;
  if exists (
    select 1 from public.sales s
    where s.organization_id=v_org and s.status='paid'
      and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
      and not exists (select 1 from public.journal_entries je where je.organization_id=v_org and je.source_type='sale' and je.source_id=s.id)
  ) then raise exception 'Every paid sale must have a posted sales journal before settlement'; end if;

  -- Day 5 of the month immediately following the settlement period.
  v_due := (v_start + interval '1 month')::date + 4;
  while extract(isodow from v_due) in (6,7) loop v_due := v_due + 1; end loop;

  for r in
    select sl.brand_id,
      sum(sl.original_unit_price*sl.quantity)::numeric(20,4) as gross,
      sum(sl.discount_amount)::numeric(20,4) as discount,
      sum(sl.brand_entitlement)::numeric(20,4) as payable,
      coalesce((
        select sum(f.amount)
        from public.brand_transaction_fees f
        join public.sales fs on fs.organization_id=f.organization_id and fs.id=f.sale_id
        where f.organization_id=v_org and f.brand_id=sl.brand_id
          and (fs.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
      ),0)::numeric(20,4) as fees
    from public.sale_lines sl
    join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
    where sl.organization_id=v_org and s.status='paid'
      and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    group by sl.brand_id
    having sum(sl.brand_entitlement)>0
  loop
    if r.payable-r.fees <= 0 then raise exception 'Brand provider fees equal or exceed settlement payable; manual review required'; end if;
    v_id := null;
    insert into public.brand_settlements(
      organization_id,brand_id,period_start,period_end,due_date,gross_sales,
      brand_payable,discount_borne,transaction_fees,other_adjustments,total_due,created_by
    ) values (
      v_org,r.brand_id,v_start,v_end,v_due,r.gross,r.payable,r.discount,r.fees,0,r.payable-r.fees,auth.uid()
    ) on conflict(organization_id,brand_id,period_start,period_end) do nothing returning id into v_id;
    if v_id is not null then
      insert into public.brand_settlement_lines(organization_id,settlement_id,sale_id,sale_line_id,gross_amount,discount_amount,brand_entitlement)
      select v_org,v_id,s.id,sl.id,sl.original_unit_price*sl.quantity,sl.discount_amount,sl.brand_entitlement
      from public.sale_lines sl
      join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
      where sl.organization_id=v_org and sl.brand_id=r.brand_id and s.status='paid'
        and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.guard_sale_payment_verification() from public, anon, authenticated;
revoke all on function public.guard_payment_reconciliation_source() from public, anon, authenticated;
revoke all on function public.create_monthly_brand_settlements(date) from public, anon;
grant execute on function public.create_monthly_brand_settlements(date) to authenticated;
