-- BCM Phase 0-4 completion: carry store-negligence compensation into the
-- monthly brand settlement, recognize its separate liability/expense, and
-- expose only unresolved UNKNOWN payment attempts to the reconciliation UI.
-- Additive migration. Validate on a disposable Supabase project first.

-- Evidence references must point to an existing private object owned by this organization.
create or replace function public.assert_financial_evidence_object()
returns trigger language plpgsql security definer set search_path=public,storage,pg_temp as $$
declare v_path text;
begin
  if tg_table_name='brand_settlements' then
    v_path:=new.payment_evidence_path;
  else
    v_path:=new.evidence_path;
  end if;
  if v_path is not null and not exists(
    select 1 from storage.objects o where o.bucket_id='financial-evidence' and o.name=v_path
      and (storage.foldername(o.name))[1]=new.organization_id::text
  ) then
    raise exception 'Financial evidence must exist in the private financial-evidence bucket and belong to this organization';
  end if;
  return new;
end; $$;
revoke all on function public.assert_financial_evidence_object() from public,anon,authenticated;
drop trigger if exists discount_approval_evidence_guard on public.brand_discount_approvals;
create trigger discount_approval_evidence_guard before insert or update of evidence_path on public.brand_discount_approvals
  for each row execute function public.assert_financial_evidence_object();
drop trigger if exists payment_reconciliation_evidence_guard on public.sale_payment_reconciliations;
create trigger payment_reconciliation_evidence_guard before insert or update of evidence_path on public.sale_payment_reconciliations
  for each row execute function public.assert_financial_evidence_object();
drop trigger if exists provider_fee_evidence_guard on public.brand_transaction_fees;
create trigger provider_fee_evidence_guard before insert or update of evidence_path on public.brand_transaction_fees
  for each row execute function public.assert_financial_evidence_object();
drop trigger if exists settlement_evidence_guard on public.brand_settlements;
create trigger settlement_evidence_guard before insert or update of payment_evidence_path on public.brand_settlements
  for each row execute function public.assert_financial_evidence_object();
drop trigger if exists expense_evidence_guard on public.expense_requests;
create trigger expense_evidence_guard before insert or update of evidence_path on public.expense_requests
  for each row execute function public.assert_financial_evidence_object();

-- 1) Finance accounts for the separately tracked store-negligence liability.
insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance)
select o.id,a.code,a.name,a.type,a.balance
from public.organizations o
cross join (values
  ('2020','Utang Kompensasi Brand','liability','credit'),
  ('5030','Beban Kompensasi Kerusakan/Kehilangan','expense','debit')
) a(code,name,type,balance)
on conflict(organization_id,account_code) do nothing;

create or replace function public.seed_default_finance_accounts()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance) values
    (new.id,'1010','Kas Toko','asset','debit'),(new.id,'1020','Kliring EDC','asset','debit'),
    (new.id,'1030','Kliring QRIS','asset','debit'),(new.id,'1040','Bank Transfer','asset','debit'),
    (new.id,'1050','Kliring E-Wallet / VA','asset','debit'),(new.id,'2010','Utang Brand Konsinyasi','liability','credit'),
    (new.id,'2020','Utang Kompensasi Brand','liability','credit'),(new.id,'3010','Ekuitas / Saldo Awal','equity','credit'),
    (new.id,'4010','Pendapatan Bagi Hasil Toko','revenue','credit'),(new.id,'5010','Beban Operasional','expense','debit'),
    (new.id,'5020','Beban Bank dan Administrasi','expense','debit'),
    (new.id,'5030','Beban Kompensasi Kerusakan/Kehilangan','expense','debit')
  on conflict(organization_id,account_code) do nothing;
  return new;
end; $$;
revoke all on function public.seed_default_finance_accounts() from public,anon,authenticated;

-- Add compensation as an explicit component of settlement total.
alter table public.brand_settlements
  add column if not exists compensation_payable numeric(20,4) not null default 0 check(compensation_payable>=0);
alter table public.brand_settlements drop constraint if exists brand_settlements_check1;
alter table public.brand_settlements add constraint brand_settlements_total_due_check
  check(total_due=brand_payable+other_adjustments+compensation_payable-transaction_fees);

create table if not exists public.brand_settlement_compensation_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  settlement_id uuid not null,
  liability_id uuid not null,
  amount numeric(20,4) not null check(amount>0),
  created_at timestamptz not null default now(),
  unique(organization_id,id),
  unique(organization_id,liability_id),
  foreign key(organization_id,settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
  foreign key(organization_id,liability_id) references public.brand_compensation_liabilities(organization_id,id) on delete restrict
);
alter table public.brand_settlement_compensation_lines enable row level security;
revoke all on public.brand_settlement_compensation_lines from public,anon,authenticated;
grant select on public.brand_settlement_compensation_lines to authenticated;
create policy brand_settlement_compensation_lines_owner_read on public.brand_settlement_compensation_lines
  for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
create trigger brand_settlement_compensation_lines_audit after insert on public.brand_settlement_compensation_lines
  for each row execute function public.audit_row_change();
create trigger brand_settlement_compensation_lines_no_delete before delete on public.brand_settlement_compensation_lines
  for each row execute function public.prevent_posted_journal_mutation();

-- Compensation facts are immutable; only pending -> settled is allowed, and
-- only after the linked settlement has itself been marked paid.
create or replace function public.guard_brand_compensation_liability_update()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.organization_id<>old.organization_id or new.brand_id<>old.brand_id
    or new.exception_case_id<>old.exception_case_id or new.quantity<>old.quantity
    or new.agreed_unit_price<>old.agreed_unit_price or new.compensation_percent<>old.compensation_percent
    or new.amount<>old.amount or new.created_at<>old.created_at or new.created_by<>old.created_by then
    raise exception 'Compensation liability facts are immutable';
  end if;
  if old.status<>'pending' or new.status<>'settled' then
    raise exception 'Only pending compensation liabilities may be settled';
  end if;
  if not exists(
    select 1 from public.brand_settlement_compensation_lines cl
    join public.brand_settlements bs on bs.organization_id=cl.organization_id and bs.id=cl.settlement_id
    where cl.organization_id=old.organization_id and cl.liability_id=old.id and bs.status='paid'
  ) then raise exception 'Compensation liability can only settle through a paid brand settlement'; end if;
  return new;
end; $$;
drop trigger if exists brand_compensation_update_guard on public.brand_compensation_liabilities;
create trigger brand_compensation_update_guard before update on public.brand_compensation_liabilities
  for each row execute function public.guard_brand_compensation_liability_update();
revoke all on function public.guard_brand_compensation_liability_update() from public,anon,authenticated;

-- Extend the journal source vocabulary for recognition of store-negligence compensation.
alter table public.journal_entries drop constraint if exists journal_entries_source_type_check;
alter table public.journal_entries add constraint journal_entries_source_type_check
  check(source_type in ('sale','brand_fee','brand_settlement','expense','manual_adjustment','compensation_liability'));

create or replace function public.post_compensation_liability_journal()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_outlet uuid;
  v_journal uuid;
  v_date date;
begin
  select outlet_id into v_outlet from public.inventory_exceptions
   where organization_id=new.organization_id and id=new.exception_case_id;
  if v_outlet is null then raise exception 'Compensation exception case is missing its outlet'; end if;
  v_date:=(new.created_at at time zone 'Asia/Jakarta')::date;
  insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(new.organization_id,v_outlet,'JRN-COMP-'||replace(new.id::text,'-',''),v_date,'compensation_liability',new.id,
    'Pengakuan kewajiban kompensasi brand akibat kelalaian toko',new.amount,new.amount,
    jsonb_build_object('brand_id',new.brand_id,'exception_case_id',new.exception_case_id,'quantity',new.quantity,
      'agreed_unit_price',new.agreed_unit_price,'compensation_percent',85,'separate_from_sales',true),new.created_by)
  returning id into v_journal;
  insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit) values
    (new.organization_id,v_journal,1,public.finance_account_id('5030'),'Beban kompensasi kerusakan/kehilangan',new.amount,0),
    (new.organization_id,v_journal,2,public.finance_account_id('2020'),'Kewajiban kompensasi brand',0,new.amount);
  return new;
end; $$;
drop trigger if exists brand_compensation_post_journal on public.brand_compensation_liabilities;
create trigger brand_compensation_post_journal after insert on public.brand_compensation_liabilities
  for each row execute function public.post_compensation_liability_journal();
revoke all on function public.post_compensation_liability_journal() from public,anon,authenticated;

-- Prevent silently carrying an unjournaled historical compensation liability
-- into settlement. Such records need an explicit, reviewed opening adjustment.
do $$
begin
  if exists(
    select 1 from public.brand_compensation_liabilities l
    where not exists(select 1 from public.journal_entries j where j.organization_id=l.organization_id
      and j.source_type='compensation_liability' and j.source_id=l.id)
  ) then
    raise exception 'Existing compensation liabilities lack recognition journals; reconcile them before applying migration 012';
  end if;
end $$;

-- Replace settlement preparation: include every still-pending compensation
-- liability (including carried-forward liabilities) exactly once.
create or replace function public.create_monthly_brand_settlements(p_period_start date)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id(); v_start date; v_end date; v_due date;
  v_count integer:=0; v_brand_id uuid; r record; v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if p_period_start is null or p_period_start>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Settlement period must not be in the future'; end if;
  v_start:=date_trunc('month',p_period_start)::date; v_end:=(v_start+interval '1 month - 1 day')::date;
  if v_end >= (now() at time zone 'Asia/Jakarta')::date then raise exception 'Only closed calendar months can be settled'; end if;
  if exists(select 1 from public.sales s where s.organization_id=v_org and s.status='paid'
    and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
    and not exists(select 1 from public.journal_entries j where j.organization_id=v_org and j.source_type='sale' and j.source_id=s.id)) then
    raise exception 'Every paid sale must have a posted sales journal before settlement';
  end if;
  if exists(select 1 from public.brand_compensation_liabilities l where l.organization_id=v_org and l.status='pending'
    and not exists(select 1 from public.journal_entries j where j.organization_id=v_org and j.source_type='compensation_liability' and j.source_id=l.id)) then
    raise exception 'Every pending brand compensation liability must have a recognition journal';
  end if;
  v_due:=(v_start+interval '1 month')::date+4;
  while extract(isodow from v_due) in (6,7) or exists(select 1 from public.bank_holidays h where h.organization_id=v_org and h.holiday_date=v_due) loop
    v_due:=v_due+1;
  end loop;
  for v_brand_id in
    select brand_id from (
      select sl.brand_id from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
       where sl.organization_id=v_org and s.status='paid' and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
       group by sl.brand_id having sum(sl.brand_entitlement)>0
      union
      select l.brand_id from public.brand_compensation_liabilities l
       where l.organization_id=v_org and l.status='pending'
         and not exists(select 1 from public.brand_settlement_compensation_lines cl where cl.organization_id=l.organization_id and cl.liability_id=l.id)
    ) brands order by brand_id
  loop
    perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-settlement:'||v_brand_id::text||':'||v_start::text,0));
  end loop;
  for r in
    select b.brand_id,
      coalesce((select sum(sl.original_unit_price*sl.quantity) from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
        where sl.organization_id=v_org and sl.brand_id=b.brand_id and s.status='paid'
          and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) gross,
      coalesce((select sum(sl.discount_amount) from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
        where sl.organization_id=v_org and sl.brand_id=b.brand_id and s.status='paid'
          and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) discount,
      coalesce((select sum(sl.brand_entitlement) from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
        where sl.organization_id=v_org and sl.brand_id=b.brand_id and s.status='paid'
          and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) payable,
      coalesce((select sum(f.amount) from public.brand_transaction_fees f join public.sales fs on fs.organization_id=f.organization_id and fs.id=f.sale_id
        where f.organization_id=v_org and f.brand_id=b.brand_id and (fs.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) fees,
      coalesce((select sum(l.amount) from public.brand_compensation_liabilities l
        where l.organization_id=v_org and l.brand_id=b.brand_id and l.status='pending'
          and not exists(select 1 from public.brand_settlement_compensation_lines cl where cl.organization_id=l.organization_id and cl.liability_id=l.id)),0)::numeric(20,4) compensation
    from (
      select sl.brand_id from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
       where sl.organization_id=v_org and s.status='paid' and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
       group by sl.brand_id having sum(sl.brand_entitlement)>0
      union
      select distinct l.brand_id from public.brand_compensation_liabilities l
       where l.organization_id=v_org and l.status='pending'
         and not exists(select 1 from public.brand_settlement_compensation_lines cl where cl.organization_id=l.organization_id and cl.liability_id=l.id)
    ) b
  loop
    if exists(select 1 from public.brand_settlements bs where bs.organization_id=v_org and bs.brand_id=r.brand_id
      and bs.period_start=v_start and bs.period_end=v_end and bs.status in ('prepared','approved')
      and r.compensation>0 and bs.compensation_payable=0) then
      raise exception 'An existing settlement predates compensation integration; do not silently underpay. Owner-reviewed adjustment is required';
    end if;
    if r.payable-r.fees<0 or r.payable+r.compensation-r.fees<=0 then
      raise exception 'Brand sales payable after provider fees or combined settlement is invalid; manual review required';
    end if;
    v_id:=null;
    insert into public.brand_settlements(organization_id,brand_id,period_start,period_end,due_date,gross_sales,brand_payable,
      discount_borne,transaction_fees,other_adjustments,compensation_payable,total_due,created_by)
    values(v_org,r.brand_id,v_start,v_end,v_due,r.gross,r.payable,r.discount,r.fees,0,r.compensation,
      r.payable+r.compensation-r.fees,auth.uid())
    on conflict(organization_id,brand_id,period_start,period_end) do nothing returning id into v_id;
    if v_id is not null then
      insert into public.brand_settlement_lines(organization_id,settlement_id,sale_id,sale_line_id,gross_amount,discount_amount,brand_entitlement)
      select v_org,v_id,s.id,sl.id,sl.original_unit_price*sl.quantity,sl.discount_amount,sl.brand_entitlement
      from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
      where sl.organization_id=v_org and sl.brand_id=r.brand_id and s.status='paid'
        and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end;
      insert into public.brand_settlement_compensation_lines(organization_id,settlement_id,liability_id,amount)
      select v_org,v_id,l.id,l.amount from public.brand_compensation_liabilities l
      where l.organization_id=v_org and l.brand_id=r.brand_id and l.status='pending'
        and not exists(select 1 from public.brand_settlement_compensation_lines cl where cl.organization_id=l.organization_id and cl.liability_id=l.id);
      v_count:=v_count+1;
    end if;
  end loop;
  return v_count;
end; $$;
revoke all on function public.create_monthly_brand_settlements(date) from public,anon;
grant execute on function public.create_monthly_brand_settlements(date) to authenticated;

-- Owner can refresh a prepared/approved settlement when a new negligence case
-- is resolved after the initial monthly settlement draft. Any prior approval is
-- invalidated and must be re-approved after the new compensation snapshot.
create or replace function public.sync_brand_settlement_compensation(p_settlement_id uuid,p_reason text)
returns numeric(20,4) language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id(); v_set public.brand_settlements%rowtype;
  v_liability record; v_added numeric(20,4):=0;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if coalesce(length(btrim(p_reason)),0)<8 then raise exception 'Reason is required to refresh a settlement'; end if;
  select * into v_set from public.brand_settlements where id=p_settlement_id and organization_id=v_org for update;
  if not found or v_set.status not in ('prepared','approved') then raise exception 'Only prepared or approved settlements can be refreshed'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-settlement:'||v_set.brand_id::text||':'||v_set.period_start::text,0));
  for v_liability in
    select l.id,l.amount from public.brand_compensation_liabilities l
    where l.organization_id=v_org and l.brand_id=v_set.brand_id and l.status='pending'
      and not exists(select 1 from public.brand_settlement_compensation_lines cl where cl.organization_id=l.organization_id and cl.liability_id=l.id)
    order by l.created_at,l.id for update
  loop
    if not exists(select 1 from public.journal_entries j where j.organization_id=v_org and j.source_type='compensation_liability' and j.source_id=v_liability.id) then
      raise exception 'Compensation liability is missing its recognition journal';
    end if;
    insert into public.brand_settlement_compensation_lines(organization_id,settlement_id,liability_id,amount)
    values(v_org,v_set.id,v_liability.id,v_liability.amount);
    v_added:=v_added+v_liability.amount;
  end loop;
  if v_added>0 then
    update public.brand_settlements set compensation_payable=compensation_payable+v_added,
      total_due=total_due+v_added,status='prepared',approval_reason=null,approved_by=null,approved_at=null
    where id=v_set.id and organization_id=v_org;
    insert into public.audit_logs(organization_id,actor_user_id,table_name,record_key,action,before_data,after_data)
    values(v_org,auth.uid(),'brand_settlement_compensation_sync',v_set.id::text,'INSERT',null,
      jsonb_build_object('compensation_added',v_added,'reason',btrim(p_reason),
        'previous_status',v_set.status,'approval_invalidated',v_set.status='approved'));
  end if;
  return v_added;
end; $$;
revoke all on function public.sync_brand_settlement_compensation(uuid,text) from public,anon;
grant execute on function public.sync_brand_settlement_compensation(uuid,text) to authenticated;

-- Settlement payment clears sales-derived brand payable and separate compensation
-- payable independently while paying one full combined amount to the brand.
create or replace function public.mark_brand_settlement_paid(
  p_settlement_id uuid,p_payment_reference text,p_evidence_path text,
  p_paid_date date default ((now() at time zone 'Asia/Jakarta')::date)
) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id(); v_set public.brand_settlements%rowtype; v_journal uuid;
  v_brand_net numeric(20,4); v_comp numeric(20,4); v_line integer:=0;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
  if coalesce(length(btrim(p_payment_reference)),0)<4 or coalesce(length(btrim(p_evidence_path)),0)<3 or p_paid_date is null then
    raise exception 'Verified payment reference, evidence and date are required'; end if;
  select * into v_set from public.brand_settlements where id=p_settlement_id and organization_id=v_org for update;
  if not found then raise exception 'Settlement not found'; end if;
  if v_set.status='paid' then return v_set.journal_id; end if;
  if v_set.status<>'approved' then raise exception 'Settlement must be approved before payment'; end if;
  v_brand_net:=v_set.brand_payable+v_set.other_adjustments-v_set.transaction_fees;
  v_comp:=v_set.compensation_payable;
  if v_brand_net<0 or v_comp<0 or v_brand_net+v_comp<>v_set.total_due or v_set.total_due<=0 then
    raise exception 'Settlement components do not reconcile to the approved total'; end if;
  if v_comp<>(select coalesce(sum(amount),0) from public.brand_settlement_compensation_lines where organization_id=v_org and settlement_id=v_set.id) then
    raise exception 'Compensation settlement lines do not reconcile'; end if;
  if exists(select 1 from public.brand_compensation_liabilities l where l.organization_id=v_org and l.brand_id=v_set.brand_id
    and l.status='pending' and not exists(select 1 from public.brand_settlement_compensation_lines cl
      where cl.organization_id=l.organization_id and cl.liability_id=l.id and cl.settlement_id=v_set.id)) then
    raise exception 'Unassigned pending compensation exists for this brand; do not pay an incomplete settlement';
  end if;
  insert into public.journal_entries(organization_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
  values(v_org,'JRN-SETTLE-'||replace(v_set.id::text,'-',''),p_paid_date,'brand_settlement',v_set.id,
    'Pelunasan settlement brand',v_set.total_due,v_set.total_due,
    jsonb_build_object('period_start',v_set.period_start,'period_end',v_set.period_end,'full_payment_only',true,
      'verified_reference',p_payment_reference,'brand_payable_net',v_brand_net,'compensation_payable',v_comp),auth.uid()) returning id into v_journal;
  if v_brand_net>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('2010'),'Pelunasan utang brand dari penjualan setelah biaya provider',v_brand_net,0);
  end if;
  if v_comp>0 then
    v_line:=v_line+1;
    insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
    values(v_org,v_journal,v_line,public.finance_account_id('2020'),'Pelunasan kewajiban kompensasi brand',v_comp,0);
  end if;
  v_line:=v_line+1;
  insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
  values(v_org,v_journal,v_line,public.finance_account_id('1040'),'Pembayaran settlement penuh melalui bank',0,v_set.total_due);
  update public.brand_settlements set status='paid',payment_reference=btrim(p_payment_reference),
    payment_evidence_path=btrim(p_evidence_path),paid_at=now(),journal_id=v_journal where id=v_set.id;
  update public.brand_compensation_liabilities l set status='settled'
  where l.organization_id=v_org and l.status='pending' and exists(
    select 1 from public.brand_settlement_compensation_lines cl
    where cl.organization_id=v_org and cl.settlement_id=v_set.id and cl.liability_id=l.id
  );
  return v_journal;
end; $$;
revoke all on function public.mark_brand_settlement_paid(uuid,text,text,date) from public,anon;
grant execute on function public.mark_brand_settlement_paid(uuid,text,text,date) to authenticated;

-- This view hides reconciled UNKNOWN rows from the action queue. Their immutable
-- original payment row remains UNKNOWN; the reconciliation record is canonical.
create or replace view public.unresolved_sale_payment_attempts with (security_invoker=true) as
select sp.id,sp.organization_id,sp.sale_id,sp.tender_type,sp.amount,sp.provider_reference,sp.created_at
from public.sale_payments sp
where sp.status='unknown'
  and not exists(select 1 from public.sale_payment_reconciliations r
    where r.organization_id=sp.organization_id and r.payment_id=sp.id);
grant select on public.unresolved_sale_payment_attempts to authenticated;
revoke all on public.unresolved_sale_payment_attempts from anon;

-- Legacy compensation liabilities created before this migration cannot be
-- silently marked settled; all new rows now receive an automatic recognition journal.
