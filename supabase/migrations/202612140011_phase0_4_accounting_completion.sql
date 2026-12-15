-- BCM Phase 0-4 completion hardening.
-- Fixes reconciled non-cash accounting, adds bank-holiday-aware due dates,
-- accounting period locks and read-only ledger reports.
-- Apply only to a disposable Supabase project until runtime acceptance.


-- Private evidence bucket for sales approvals, payment reconciliation and finance.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('financial-evidence','financial-evidence',false,15728640,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=15728640,
  allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf'];
drop policy if exists financial_evidence_upload on storage.objects;
create policy financial_evidence_upload on storage.objects for insert to authenticated
with check(bucket_id='financial-evidence' and (storage.foldername(name))[1]=public.current_user_org_id()::text and public.is_owner());
drop policy if exists financial_evidence_read on storage.objects;
create policy financial_evidence_read on storage.objects for select to authenticated
using(bucket_id='financial-evidence' and (storage.foldername(name))[1]=public.current_user_org_id()::text and public.is_owner());
-- Client update/delete are intentionally not granted; evidence is append-only.

-- One canonical source for effective paid tenders: direct verified cash or
-- electronic payments resolved as paid through an immutable reconciliation.
create or replace function public.sale_verified_tender_totals(p_sale_id uuid)
returns table(tender_type text, verified_amount numeric(20,4))
language sql stable security definer
set search_path = public, pg_temp
as $$
  select sp.tender_type, sum(sp.amount)::numeric(20,4)
  from public.sale_payments sp
  left join public.sale_payment_reconciliations r
    on r.organization_id=sp.organization_id and r.payment_id=sp.id
  where sp.organization_id=public.current_user_org_id()
    and sp.sale_id=p_sale_id
    and ((sp.status='paid' and sp.verified_at is not null)
      or (sp.status='unknown' and r.resolution_status='paid'))
  group by sp.tender_type;
$$;
revoke all on function public.sale_verified_tender_totals(uuid) from public, anon, authenticated;

create or replace function public.post_paid_sale_journal(p_sale_id uuid)
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_sale public.sales%rowtype;
  v_journal uuid;
  v_existing uuid;
  v_debit numeric(20,4);
  v_brand numeric(20,4);
  v_store numeric(20,4);
  v_code text;
  v_amount numeric(20,4);
  v_line integer:=0;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found or v_sale.status<>'paid' then raise exception 'Only finalized paid sales can be posted'; end if;
  select id into v_existing from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=p_sale_id;
  if v_existing is not null then return v_existing; end if;
  select coalesce(sum(brand_entitlement),0),coalesce(sum(store_share),0)
    into v_brand,v_store from public.sale_lines where organization_id=v_org and sale_id=p_sale_id;
  select coalesce(sum(verified_amount),0) into v_debit from public.sale_verified_tender_totals(p_sale_id);
  if v_brand+v_store<>v_sale.amount_due or v_debit<>v_sale.amount_due then
    raise exception 'Sale allocation or verified tender total does not balance';
  end if;
  insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(v_org,v_sale.outlet_id,'JRN-SALE-'||replace(p_sale_id::text,'-',''),(v_sale.paid_at at time zone 'Asia/Jakarta')::date,
    'sale',p_sale_id,'Penjualan '||v_sale.transaction_number,v_debit,v_debit,
    jsonb_build_object('brand_share_percent',85,'store_share_percent',15,'discount_bearer','brand','store_share_basis','original_price',
      'store_internal_allocation',jsonb_build_object('operations_pool_percent',8,'social_campaign_percent',3.5,'zakat_percent',2.5,'bank_collective_percent',1,'automatic_expense',false),
      'verified_tenders_include_owner_reconciled_non_cash',true),auth.uid()) returning id into v_journal;
  for v_code,v_amount in
    select case tender_type when 'cash' then '1010' when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end,
      verified_amount from public.sale_verified_tender_totals(p_sale_id) order by 1
  loop
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id(v_code),'Penerimaan tender terverifikasi '||v_code,v_amount,0);
  end loop;
  if v_brand>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('2010'),'Kewajiban brand konsinyasi',0,v_brand);
  end if;
  if v_store>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('4010'),'Pendapatan bagi hasil toko',0,v_store);
  end if;
  if (select coalesce(sum(debit),0) from public.journal_lines where organization_id=v_org and journal_id=v_journal)<>
     (select coalesce(sum(credit),0) from public.journal_lines where organization_id=v_org and journal_id=v_journal) then
    raise exception 'Journal lines are unbalanced';
  end if;
  return v_journal;
end;
$$;

-- Record provider fees against the actual effective tender, including reconciled
-- non-cash payment attempts whose immutable payment row remains UNKNOWN.
create or replace function public.record_brand_transaction_fee(
  p_sale_id uuid,p_brand_id uuid,p_tender_type text,p_fee_type text,p_amount numeric,
  p_provider_reference text,p_evidence_path text,p_idempotency_key text
) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype;
  v_fee_id uuid; v_journal uuid; v_brand_balance numeric(20,4); v_tender_balance numeric(20,4); v_code text;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,4)
    or coalesce(length(btrim(p_fee_type)),0)<2
    or coalesce(length(btrim(p_provider_reference)),0)<4
    or coalesce(length(btrim(p_evidence_path)),0)<3
    or coalesce(length(btrim(p_idempotency_key)),0)<16 then
    raise exception 'Verified provider fee details are required';
  end if;
  if p_tender_type not in ('edc','qris','bank_transfer','e_wallet','virtual_account') then raise exception 'Unsupported fee tender'; end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org and status='paid' for update;
  if not found then raise exception 'Fee can only be recorded against a paid sale'; end if;
  if not exists(select 1 from public.sale_lines where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id) then
    raise exception 'Brand is not part of this sale';
  end if;
  if not exists(select 1 from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=p_sale_id) then
    raise exception 'Post the sale journal before recording provider fees';
  end if;
  if not exists(select 1 from public.sale_verified_tender_totals(p_sale_id) where tender_type=p_tender_type) then
    raise exception 'Fee tender does not match an effectively paid tender on this sale';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-fee:'||p_idempotency_key,0));
  select id into v_fee_id from public.brand_transaction_fees where organization_id=v_org and idempotency_key=p_idempotency_key;
  if v_fee_id is not null then
    if not exists(select 1 from public.brand_transaction_fees where organization_id=v_org and id=v_fee_id
      and sale_id=p_sale_id and brand_id=p_brand_id and tender_type=p_tender_type and fee_type=btrim(p_fee_type)
      and amount=p_amount and provider_reference=btrim(p_provider_reference) and evidence_path=btrim(p_evidence_path)) then
      raise exception 'Idempotency key is already bound to a different provider fee';
    end if;
    return v_fee_id;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-settlement:'||p_brand_id::text||':'||date_trunc('month',(v_sale.paid_at at time zone 'Asia/Jakarta')::date)::date::text,0));
  if exists(select 1 from public.brand_settlements bs where bs.organization_id=v_org and bs.brand_id=p_brand_id
    and bs.period_start=date_trunc('month',(v_sale.paid_at at time zone 'Asia/Jakarta')::date)::date) then
    raise exception 'Settlement already exists for this period; use an approved adjustment workflow';
  end if;
  select coalesce(sum(brand_entitlement),0)-coalesce((select sum(amount) from public.brand_transaction_fees
    where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id),0)
    into v_brand_balance from public.sale_lines where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id;
  select coalesce(sum(verified_amount),0)-coalesce((select sum(amount) from public.brand_transaction_fees
    where organization_id=v_org and sale_id=p_sale_id and tender_type=p_tender_type),0)
    into v_tender_balance from public.sale_verified_tender_totals(p_sale_id) where tender_type=p_tender_type;
  if p_amount>v_brand_balance or p_amount>v_tender_balance then
    raise exception 'Provider fee exceeds remaining brand entitlement or verified tender amount';
  end if;
  insert into public.brand_transaction_fees(organization_id,sale_id,brand_id,tender_type,fee_type,amount,provider_reference,evidence_path,idempotency_key,created_by)
  values(v_org,p_sale_id,p_brand_id,p_tender_type,btrim(p_fee_type),p_amount,btrim(p_provider_reference),btrim(p_evidence_path),p_idempotency_key,auth.uid()) returning id into v_fee_id;
  v_code:=case p_tender_type when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end;
  insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(v_org,v_sale.outlet_id,'JRN-FEE-'||replace(v_fee_id::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,
    'brand_fee',v_fee_id,'Biaya provider ditanggung brand',p_amount,p_amount,
    jsonb_build_object('sale_id',p_sale_id,'brand_id',p_brand_id,'fee_type',p_fee_type,'contractual_bearer','brand','provider_reference',p_provider_reference),auth.uid()) returning id into v_journal;
  insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
  values(v_org,v_journal,1,public.finance_account_id('2010'),'Pengurang kewajiban brand - biaya provider',p_amount,0),
    (v_org,v_journal,2,public.finance_account_id(v_code),'Biaya dipotong provider dari dana transaksi',0,p_amount);
  return v_fee_id;
end;
$$;

-- Owner-maintained Indonesian bank holiday calendar. Holidays are effective only
-- after an owner records the official source/reference.
create table if not exists public.bank_holidays (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
  holiday_date date not null, holiday_name text not null, source_reference text not null,
  created_by uuid not null references auth.users(id) on delete restrict, created_at timestamptz not null default now(),
  unique(organization_id,id), unique(organization_id,holiday_date),
  check(length(btrim(holiday_name))>=3), check(length(btrim(source_reference))>=5)
);
alter table public.bank_holidays enable row level security;
revoke all on public.bank_holidays from public,anon,authenticated;
create policy bank_holidays_owner_read on public.bank_holidays for select to authenticated
  using(organization_id=public.current_user_org_id() and public.is_owner());
grant select on public.bank_holidays to authenticated;
create or replace function public.add_bank_holiday(p_date date,p_name text,p_source_reference text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid; v_org uuid:=public.current_user_org_id();
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_date is null or length(btrim(coalesce(p_name,'')))<3 or length(btrim(coalesce(p_source_reference,'')))<5 then
    raise exception 'Official holiday date, name and source reference are required';
  end if;
  insert into public.bank_holidays(organization_id,holiday_date,holiday_name,source_reference,created_by)
  values(v_org,p_date,btrim(p_name),btrim(p_source_reference),auth.uid()) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.add_bank_holiday(date,text,text) from public,anon;
grant execute on function public.add_bank_holiday(date,text,text) to authenticated;

-- Replace the due-date logic to roll the fifth day forward over weekends and
-- explicitly recorded bank holidays. Never guess an Indonesian holiday calendar.
create or replace function public.create_monthly_brand_settlements(p_period_start date)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id(); v_start date; v_end date; v_due date;
  v_count integer:=0; r record; v_id uuid; v_brand_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_period_start is null or p_period_start>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Settlement period must not be in the future'; end if;
  v_start:=date_trunc('month',p_period_start)::date; v_end:=(v_start+interval '1 month - 1 day')::date;
  if v_end >= (now() at time zone 'Asia/Jakarta')::date then raise exception 'Only closed calendar months can be settled'; end if;
  if exists(select 1 from public.sales s where s.organization_id=v_org and s.status='paid'
    and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    and not exists(select 1 from public.journal_entries je where je.organization_id=v_org and je.source_type='sale' and je.source_id=s.id)) then
    raise exception 'Every paid sale must have a posted sales journal before settlement';
  end if;
  v_due:=(v_start+interval '1 month')::date+4;
  while extract(isodow from v_due) in (6,7) or exists(select 1 from public.bank_holidays h where h.organization_id=v_org and h.holiday_date=v_due) loop
    v_due:=v_due+1;
  end loop;
  -- Serialize settlement preparation against late provider-fee recording.
  for v_brand_id in
    select distinct sl.brand_id from public.sale_lines sl join public.sales s
      on s.organization_id=sl.organization_id and s.id=sl.sale_id
    where sl.organization_id=v_org and s.status='paid'
      and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    order by sl.brand_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-settlement:'||v_brand_id::text||':'||v_start::text,0));
  end loop;
  for r in
    select sl.brand_id, sum(sl.original_unit_price*sl.quantity)::numeric(20,4) gross,
      sum(sl.discount_amount)::numeric(20,4) discount, sum(sl.brand_entitlement)::numeric(20,4) payable,
      coalesce((select sum(f.amount) from public.brand_transaction_fees f join public.sales fs
        on fs.organization_id=f.organization_id and fs.id=f.sale_id
        where f.organization_id=v_org and f.brand_id=sl.brand_id
          and (fs.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) fees
    from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
    where sl.organization_id=v_org and s.status='paid'
      and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    group by sl.brand_id having sum(sl.brand_entitlement)>0
  loop
    if r.payable-r.fees<=0 then raise exception 'Brand provider fees equal or exceed settlement payable; manual review required'; end if;
    v_id:=null;
    insert into public.brand_settlements(organization_id,brand_id,period_start,period_end,due_date,gross_sales,brand_payable,discount_borne,transaction_fees,other_adjustments,total_due,created_by)
    values(v_org,r.brand_id,v_start,v_end,v_due,r.gross,r.payable,r.discount,r.fees,0,r.payable-r.fees,auth.uid())
    on conflict(organization_id,brand_id,period_start,period_end) do nothing returning id into v_id;
    if v_id is not null then
      insert into public.brand_settlement_lines(organization_id,settlement_id,sale_id,sale_line_id,gross_amount,discount_amount,brand_entitlement)
      select v_org,v_id,s.id,sl.id,sl.original_unit_price*sl.quantity,sl.discount_amount,sl.brand_entitlement
      from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
      where sl.organization_id=v_org and sl.brand_id=r.brand_id and s.status='paid'
        and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end;
    v_count:=v_count+1;
    end if;
  end loop;
  return v_count;
end; $$;

-- Accounting periods are locked only after the owner closes a completed month.
create table if not exists public.accounting_period_locks (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
  period_start date not null, period_end date not null, close_reason text not null,
  closed_by uuid not null references auth.users(id) on delete restrict, closed_at timestamptz not null default now(),
  unique(organization_id,id), unique(organization_id,period_start), check(period_end>=period_start),
  check(period_start=date_trunc('month',period_start)::date), check(period_end=(period_start+interval '1 month - 1 day')::date),
  check(length(btrim(close_reason))>=8)
);
alter table public.accounting_period_locks enable row level security;
revoke all on public.accounting_period_locks from public,anon,authenticated;
create policy accounting_period_locks_owner_read on public.accounting_period_locks for select to authenticated
  using(organization_id=public.current_user_org_id() and public.is_owner());
grant select on public.accounting_period_locks to authenticated;

create or replace function public.guard_journal_period_lock()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text||':accounting-period:'||date_trunc('month',new.journal_date)::date::text,0));
  if exists(select 1 from public.accounting_period_locks p where p.organization_id=new.organization_id
    and new.journal_date between p.period_start and p.period_end) then
    raise exception 'Accounting period is closed; post a controlled adjustment in an open period';
  end if;
  return new;
end; $$;
revoke all on function public.guard_journal_period_lock() from public,anon,authenticated;
drop trigger if exists journal_period_lock_guard on public.journal_entries;
create trigger journal_period_lock_guard before insert on public.journal_entries
for each row execute function public.guard_journal_period_lock();

create or replace function public.close_accounting_period(p_period_start date,p_reason text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_start date; v_end date; v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_period_start is null or length(btrim(coalesce(p_reason,'')))<8 then raise exception 'Period and close reason are required'; end if;
  v_start:=date_trunc('month',p_period_start)::date; v_end:=(v_start+interval '1 month - 1 day')::date;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':accounting-period:'||v_start::text,0));
  if v_end >= (now() at time zone 'Asia/Jakarta')::date then raise exception 'Only a completed accounting month can be closed'; end if;
  if exists(select 1 from public.sales s where s.organization_id=v_org and s.status='paid'
    and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    and not exists(select 1 from public.journal_entries j where j.organization_id=v_org and j.source_type='sale' and j.source_id=s.id)) then
    raise exception 'Cannot close period while paid sales are missing journals';
  end if;
  if exists(select 1 from public.accounting_period_locks where organization_id=v_org and period_start=v_start) then
    raise exception 'Accounting period is already closed';
  end if;
  insert into public.accounting_period_locks(organization_id,period_start,period_end,close_reason,closed_by)
  values(v_org,v_start,v_end,btrim(p_reason),auth.uid()) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.close_accounting_period(date,text) from public,anon;
grant execute on function public.close_accounting_period(date,text) to authenticated;

create or replace function public.prevent_accounting_period_lock_mutation()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin raise exception 'Accounting period close records are immutable'; end; $$;
create trigger accounting_period_locks_immutable before update or delete on public.accounting_period_locks
for each row execute function public.prevent_accounting_period_lock_mutation();
revoke all on function public.prevent_accounting_period_lock_mutation() from public,anon,authenticated;
drop trigger if exists accounting_period_locks_audit on public.accounting_period_locks;
create trigger accounting_period_locks_audit after insert on public.accounting_period_locks
for each row execute function public.audit_row_change();
drop trigger if exists bank_holidays_audit on public.bank_holidays;
create trigger bank_holidays_audit after insert on public.bank_holidays
for each row execute function public.audit_row_change();

-- Deferred integrity check: a journal cannot commit with missing or unbalanced lines.
create or replace function public.assert_journal_lines_balanced()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare
  v_org uuid;
  v_journal uuid;
  v_header_debit numeric(20,4);
  v_header_credit numeric(20,4);
  v_line_debit numeric(20,4);
  v_line_credit numeric(20,4);
  v_line_count bigint;
begin
  if tg_table_name='journal_entries' then
    v_org:=new.organization_id; v_journal:=new.id;
  else
    v_org:=new.organization_id; v_journal:=new.journal_id;
  end if;
  select total_debit,total_credit into v_header_debit,v_header_credit
    from public.journal_entries where organization_id=v_org and id=v_journal;
  if not found then return null; end if;
  select count(*),coalesce(sum(debit),0),coalesce(sum(credit),0)
    into v_line_count,v_line_debit,v_line_credit
    from public.journal_lines where organization_id=v_org and journal_id=v_journal;
  if v_line_count<2 or v_line_debit<>v_header_debit or v_line_credit<>v_header_credit or v_line_debit<>v_line_credit then
    raise exception 'Journal % cannot commit: journal lines are missing or unbalanced',v_journal;
  end if;
  return null;
end; $$;
revoke all on function public.assert_journal_lines_balanced() from public,anon,authenticated;
drop trigger if exists journal_header_balance_check on public.journal_entries;
create constraint trigger journal_header_balance_check after insert on public.journal_entries
  deferrable initially deferred for each row execute function public.assert_journal_lines_balanced();
drop trigger if exists journal_line_balance_check on public.journal_lines;
create constraint trigger journal_line_balance_check after insert on public.journal_lines
  deferrable initially deferred for each row execute function public.assert_journal_lines_balanced();

do $$
begin
  if exists(
    select 1 from public.journal_entries j
    left join lateral (select count(*) line_count,coalesce(sum(debit),0) line_debit,coalesce(sum(credit),0) line_credit
      from public.journal_lines l where l.organization_id=j.organization_id and l.journal_id=j.id) x on true
    where x.line_count<2 or x.line_debit<>j.total_debit or x.line_credit<>j.total_credit or x.line_debit<>x.line_credit
  ) then raise exception 'Existing journal history contains unbalanced or incomplete entries; repair/review before applying this migration'; end if;
end $$;

-- Keep the in-app aging queue focused on actionable lots only (due within 7 days or overdue).
create or replace view public.consignment_expiry_alerts with (security_invoker=true) as
select l.organization_id,l.outlet_id,l.id as lot_id,l.variant_id,l.receipt_line_id,l.accepted_at,l.expires_at,
  coalesce(sum(s.quantity_delta),0)::bigint remaining_qty,
  case when l.expires_at<=now() then 'expired'
       when l.expires_at<=now()+interval '3 days' then 'H-3'
       else 'H-7' end alert_level
from public.inventory_lots l
left join public.stock_ledger s on s.organization_id=l.organization_id and s.lot_id=l.id
group by l.organization_id,l.outlet_id,l.id,l.variant_id,l.receipt_line_id,l.accepted_at,l.expires_at
having coalesce(sum(s.quantity_delta),0)>0 and l.expires_at<=now()+interval '7 days';
grant select on public.consignment_expiry_alerts to authenticated;

-- Read-only reporting views. These are ledger-derived, not spreadsheet estimates.
create or replace view public.accounting_trial_balance with (security_invoker=true) as
select a.organization_id,a.account_code,a.account_name,a.account_type,a.normal_balance,
  coalesce(sum(l.debit),0)::numeric(20,4) total_debit,
  coalesce(sum(l.credit),0)::numeric(20,4) total_credit,
  (coalesce(sum(l.debit),0)-coalesce(sum(l.credit),0))::numeric(20,4) debit_balance
from public.finance_accounts a left join public.journal_lines l on l.organization_id=a.organization_id and l.account_id=a.id
left join public.journal_entries j on j.organization_id=l.organization_id and j.id=l.journal_id
where a.is_active and (j.id is null or j.status='posted')
group by a.organization_id,a.account_code,a.account_name,a.account_type,a.normal_balance;

create or replace view public.accounting_profit_loss with (security_invoker=true) as
select j.organization_id,a.account_code,a.account_name,a.account_type,
  sum(case when a.account_type='revenue' then l.credit-l.debit when a.account_type='expense' then l.debit-l.credit else 0 end)::numeric(20,4) amount
from public.journal_entries j join public.journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
join public.finance_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
where j.status='posted' and a.account_type in ('revenue','expense')
group by j.organization_id,a.account_code,a.account_name,a.account_type;

create or replace view public.accounting_balance_sheet with (security_invoker=true) as
with daily as (
  select j.organization_id,j.journal_date,a.account_code,a.account_name,a.account_type,a.normal_balance,
    sum(case when a.normal_balance='debit' then l.debit-l.credit else l.credit-l.debit end)::numeric(20,4) daily_balance
  from public.journal_entries j join public.journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
  join public.finance_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
  where j.status='posted' and a.account_type in ('asset','liability','equity')
  group by j.organization_id,j.journal_date,a.account_code,a.account_name,a.account_type,a.normal_balance
), running as (
  select organization_id,journal_date,account_code,account_name,account_type,
    sum(daily_balance) over(partition by organization_id,account_code order by journal_date rows between unbounded preceding and current row)::numeric(20,4) balance
  from daily
), pl_daily as (
  select j.organization_id,j.journal_date,
    sum(case when a.account_type='revenue' then l.credit-l.debit when a.account_type='expense' then l.debit-l.credit else 0 end)::numeric(20,4) net_income
  from public.journal_entries j join public.journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
  join public.finance_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
  where j.status='posted' and a.account_type in ('revenue','expense')
  group by j.organization_id,j.journal_date
), pl_running as (
  select organization_id,journal_date,
    sum(net_income) over(partition by organization_id order by journal_date rows between unbounded preceding and current row)::numeric(20,4) net_income
  from pl_daily
)
select organization_id,journal_date,account_code,account_name,account_type,balance from running
union all
select organization_id,journal_date,'3999','Laba berjalan','equity',net_income from pl_running;

create or replace view public.accounting_cash_movements with (security_invoker=true) as
select j.organization_id,j.journal_date,j.journal_number,j.description,a.account_code,a.account_name,
  (l.debit-l.credit)::numeric(20,4) net_movement
from public.journal_entries j join public.journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
join public.finance_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
where j.status='posted' and a.account_code in ('1010','1020','1030','1040','1050');

grant select on public.accounting_trial_balance,public.accounting_profit_loss,public.accounting_balance_sheet,public.accounting_cash_movements to authenticated;
revoke all on public.accounting_trial_balance,public.accounting_profit_loss,public.accounting_balance_sheet,public.accounting_cash_movements from anon;

revoke all on function public.post_paid_sale_journal(uuid) from public,anon;
grant execute on function public.post_paid_sale_journal(uuid) to authenticated;
revoke all on function public.record_brand_transaction_fee(uuid,uuid,text,text,numeric,text,text,text) from public,anon;
grant execute on function public.record_brand_transaction_fee(uuid,uuid,text,text,numeric,text,text,text) to authenticated;
revoke all on function public.create_monthly_brand_settlements(date) from public,anon;
grant execute on function public.create_monthly_brand_settlements(date) to authenticated;
