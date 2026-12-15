-- BCM Phase 4: double-entry accounting, expenses and full monthly brand settlement.
-- Additive only; replay on disposable Supabase before any production use.

create table if not exists public.finance_accounts (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 account_code text not null, account_name text not null,
 account_type text not null check(account_type in ('asset','liability','equity','revenue','expense')),
 normal_balance text not null check(normal_balance in ('debit','credit')),
 is_system boolean not null default true, is_active boolean not null default true, created_at timestamptz not null default now(),
 unique(organization_id,id), unique(organization_id,account_code)
);
insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance)
select o.id,a.code,a.name,a.type,a.balance from public.organizations o cross join (values
 ('1010','Kas Toko','asset','debit'),('1020','Kliring EDC','asset','debit'),('1030','Kliring QRIS','asset','debit'),
 ('1040','Bank Transfer','asset','debit'),('1050','Kliring E-Wallet / VA','asset','debit'),
 ('2010','Utang Brand Konsinyasi','liability','credit'),
 ('3010','Ekuitas / Saldo Awal','equity','credit'),('4010','Pendapatan Bagi Hasil Toko','revenue','credit'),
 ('5010','Beban Operasional','expense','debit'),('5020','Beban Bank dan Administrasi','expense','debit')
) a(code,name,type,balance) on conflict(organization_id,account_code) do nothing;

create table if not exists public.journal_entries (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 outlet_id uuid references public.outlets(id) on delete restrict, journal_number text not null, journal_date date not null,
 source_type text not null check(source_type in ('sale','brand_fee','brand_settlement','expense','manual_adjustment')), source_id uuid not null,
 description text not null, status text not null default 'posted' check(status in ('posted','reversed')),
 total_debit numeric(20,4) not null check(total_debit>0), total_credit numeric(20,4) not null check(total_credit>0),
 rule_snapshot jsonb not null default '{}'::jsonb, created_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default now(), unique(organization_id,id), unique(organization_id,journal_number),
 unique(organization_id,source_type,source_id), check(total_debit=total_credit)
);
create table if not exists public.journal_lines (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 journal_id uuid not null, line_number integer not null check(line_number>0), account_id uuid not null, description text not null,
 debit numeric(20,4) not null default 0 check(debit>=0), credit numeric(20,4) not null default 0 check(credit>=0), created_at timestamptz not null default now(),
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict,
 foreign key(organization_id,account_id) references public.finance_accounts(organization_id,id) on delete restrict,
 unique(organization_id,journal_id,line_number), check((debit>0 and credit=0) or (credit>0 and debit=0))
);
create table if not exists public.expense_requests (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 outlet_id uuid not null, expense_number text not null, expense_date date not null, category text not null, description text not null,
 amount numeric(18,2) not null check(amount>0), payment_account_code text not null check(payment_account_code in ('1010','1040')),
 expense_account_code text not null check(expense_account_code in ('5010','5020')), evidence_path text, idempotency_key text not null,
 status text not null default 'requested' check(status in ('requested','approved','rejected','paid')),
 approval_reason text, approved_by uuid references auth.users(id) on delete restrict, paid_reference text, paid_at timestamptz,
 journal_id uuid, created_by uuid not null references auth.users(id) on delete restrict, created_at timestamptz not null default now(),
 unique(organization_id,id), unique(organization_id,expense_number), unique(organization_id,idempotency_key),
 foreign key(organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict
);
create table if not exists public.brand_settlements (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 brand_id uuid not null, period_start date not null, period_end date not null, due_date date not null,
 gross_sales numeric(20,4) not null default 0, brand_payable numeric(20,4) not null default 0,
 discount_borne numeric(20,4) not null default 0, transaction_fees numeric(20,4) not null default 0,
 other_adjustments numeric(20,4) not null default 0, total_due numeric(20,4) not null,
 status text not null default 'prepared' check(status in ('prepared','approved','paid','void')),
 payment_reference text, payment_evidence_path text, paid_at timestamptz, journal_id uuid,
 created_by uuid not null references auth.users(id) on delete restrict, created_at timestamptz not null default now(),
 unique(organization_id,id), unique(organization_id,brand_id,period_start,period_end),
 foreign key(organization_id,brand_id) references public.brands(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.journal_entries(organization_id,id) on delete restrict,
 check(period_end>=period_start), check(total_due=brand_payable+other_adjustments-transaction_fees), check(transaction_fees>=0)
);
alter table public.brand_settlements add column if not exists approval_reason text;
alter table public.brand_settlements add column if not exists approved_by uuid references auth.users(id) on delete restrict;
alter table public.brand_settlements add column if not exists approved_at timestamptz;

create table if not exists public.brand_settlement_lines (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 settlement_id uuid not null, sale_id uuid not null, sale_line_id uuid not null,
 gross_amount numeric(20,4) not null, discount_amount numeric(20,4) not null, brand_entitlement numeric(20,4) not null,
 created_at timestamptz not null default now(),
 foreign key(organization_id,settlement_id) references public.brand_settlements(organization_id,id) on delete restrict,
 foreign key(organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
 foreign key(organization_id,sale_line_id) references public.sale_lines(organization_id,id) on delete restrict,
 unique(organization_id,settlement_id,sale_line_id)
);

create table if not exists public.brand_transaction_fees (
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 sale_id uuid not null, brand_id uuid not null, tender_type text not null check(tender_type in ('edc','qris','bank_transfer','e_wallet','virtual_account')),
 fee_type text not null, amount numeric(18,4) not null check(amount>0), provider_reference text not null,
 evidence_path text not null, idempotency_key text not null, charged_at timestamptz not null default now(),
 created_by uuid not null references auth.users(id) on delete restrict,
 unique(organization_id,id), unique(organization_id,idempotency_key),
 foreign key(organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
 foreign key(organization_id,brand_id) references public.brands(organization_id,id) on delete restrict
);

create index if not exists journal_entries_org_date_idx on public.journal_entries(organization_id,journal_date desc);
create index if not exists journal_lines_account_idx on public.journal_lines(organization_id,account_id);
create index if not exists brand_settlements_period_idx on public.brand_settlements(organization_id,period_start,status);

alter table public.finance_accounts enable row level security; alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security; alter table public.expense_requests enable row level security;
alter table public.brand_settlements enable row level security; alter table public.brand_settlement_lines enable row level security; alter table public.brand_transaction_fees enable row level security;
drop policy if exists finance_accounts_owner_read on public.finance_accounts;
create policy finance_accounts_owner_read on public.finance_accounts for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists journal_entries_owner_read on public.journal_entries;
create policy journal_entries_owner_read on public.journal_entries for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists journal_lines_owner_read on public.journal_lines;
create policy journal_lines_owner_read on public.journal_lines for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists expense_requests_owner_read on public.expense_requests;
create policy expense_requests_owner_read on public.expense_requests for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists brand_settlements_owner_read on public.brand_settlements;
create policy brand_settlements_owner_read on public.brand_settlements for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists brand_settlement_lines_owner_read on public.brand_settlement_lines;
create policy brand_settlement_lines_owner_read on public.brand_settlement_lines for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
drop policy if exists brand_transaction_fees_owner_read on public.brand_transaction_fees;
create policy brand_transaction_fees_owner_read on public.brand_transaction_fees for select to authenticated using(organization_id=public.current_user_org_id() and public.is_owner());
revoke all on public.finance_accounts,public.journal_entries,public.journal_lines,public.expense_requests,public.brand_settlements,public.brand_settlement_lines,public.brand_transaction_fees from anon,authenticated;
grant select on public.finance_accounts,public.journal_entries,public.journal_lines,public.expense_requests,public.brand_settlements,public.brand_settlement_lines,public.brand_transaction_fees to authenticated;

create or replace function public.finance_account_id(p_code text) returns uuid language sql stable security definer set search_path=public,pg_temp as $$
 select id from public.finance_accounts where organization_id=public.current_user_org_id() and account_code=p_code and is_active limit 1;
$$;

create or replace function public.post_paid_sale_journal(p_sale_id uuid) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_journal uuid; v_existing uuid;
 v_debit numeric(20,4); v_brand numeric(20,4); v_store numeric(20,4); v_code text; v_amount numeric(20,4); v_line integer:=0;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
 if not found or v_sale.status<>'paid' then raise exception 'Only finalized paid sales can be posted'; end if;
 select id into v_existing from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=p_sale_id;
 if v_existing is not null then return v_existing; end if;
 select coalesce(sum(brand_entitlement),0),coalesce(sum(store_share),0) into v_brand,v_store from public.sale_lines where organization_id=v_org and sale_id=p_sale_id;
 select coalesce(sum(amount),0) into v_debit from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and status='paid';
 if v_brand+v_store<>v_sale.amount_due or v_debit<>v_sale.amount_due then raise exception 'Sale allocation or verified tender total does not balance'; end if;
 insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,v_sale.outlet_id,'JRN-SALE-'||replace(p_sale_id::text,'-',''),(v_sale.paid_at at time zone 'Asia/Jakarta')::date,'sale',p_sale_id,'Penjualan '||v_sale.transaction_number,v_debit,v_debit,
 jsonb_build_object('brand_share_percent',85,'store_share_percent',15,'discount_bearer','brand','store_share_basis','original_price','store_internal_allocation',jsonb_build_object('operations_pool_percent',8,'social_campaign_percent',3.5,'zakat_percent',2.5,'bank_collective_percent',1,'automatic_expense',false)),auth.uid()) returning id into v_journal;
 for v_code,v_amount in select case tender_type when 'cash' then '1010' when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end,sum(amount)
 from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and status='paid' group by 1 order by 1 loop
  v_line:=v_line+1; insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
  values(v_org,v_journal,v_line,public.finance_account_id(v_code),'Penerimaan tender '||v_code,v_amount,0);
 end loop;
 if v_brand>0 then v_line:=v_line+1; insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
 values(v_org,v_journal,v_line,public.finance_account_id('2010'),'Kewajiban brand konsinyasi',0,v_brand); end if;
 if v_store>0 then v_line:=v_line+1; insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
 values(v_org,v_journal,v_line,public.finance_account_id('4010'),'Pendapatan bagi hasil toko',0,v_store); end if;
 if (select sum(debit) from public.journal_lines where organization_id=v_org and journal_id=v_journal)<>
    (select sum(credit) from public.journal_lines where organization_id=v_org and journal_id=v_journal) then raise exception 'Journal lines are unbalanced'; end if;
 return v_journal;
end; $$;

create or replace function public.record_brand_transaction_fee(p_sale_id uuid,p_brand_id uuid,p_tender_type text,p_fee_type text,p_amount numeric,p_provider_reference text,p_evidence_path text,p_idempotency_key text) returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_fee_id uuid; v_journal uuid; v_brand_balance numeric(20,4); v_tender_balance numeric(20,4); v_code text;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,4) or coalesce(length(btrim(p_fee_type)),0)<2 or coalesce(length(btrim(p_provider_reference)),0)<4 or coalesce(length(btrim(p_evidence_path)),0)<3 or coalesce(length(btrim(p_idempotency_key)),0)<16 then raise exception 'Verified provider fee details are required'; end if;
 if p_tender_type not in ('edc','qris','bank_transfer','e_wallet','virtual_account') then raise exception 'Unsupported fee tender'; end if;
 select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org and status='paid' for update;
 if not found then raise exception 'Fee can only be recorded against a paid sale'; end if;
 if not exists(select 1 from public.sale_lines where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id) then raise exception 'Brand is not part of this sale'; end if;
 if not exists(select 1 from public.journal_entries where organization_id=v_org and source_type='sale' and source_id=p_sale_id) then raise exception 'Post the sale journal before recording provider fees'; end if;
 if not exists(select 1 from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and tender_type=p_tender_type and status='paid') then raise exception 'Fee tender does not match a verified paid tender on this sale'; end if;
 select id into v_fee_id from public.brand_transaction_fees where organization_id=v_org and idempotency_key=p_idempotency_key;
 if v_fee_id is not null then
  if not exists(select 1 from public.brand_transaction_fees where organization_id=v_org and id=v_fee_id and sale_id=p_sale_id and brand_id=p_brand_id and tender_type=p_tender_type and fee_type=btrim(p_fee_type) and amount=p_amount and provider_reference=btrim(p_provider_reference) and evidence_path=btrim(p_evidence_path)) then raise exception 'Idempotency key is already bound to a different provider fee'; end if;
  return v_fee_id;
 end if;
 if exists(select 1 from public.brand_settlements bs where bs.organization_id=v_org and bs.brand_id=p_brand_id and bs.period_start=date_trunc('month',(v_sale.paid_at at time zone 'Asia/Jakarta')::date)::date) then raise exception 'Settlement already exists for this period; use an approved adjustment workflow'; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_org::text||':brand-fee:'||p_idempotency_key,0));
 select id into v_fee_id from public.brand_transaction_fees where organization_id=v_org and idempotency_key=p_idempotency_key; if v_fee_id is not null then if not exists(select 1 from public.brand_transaction_fees where organization_id=v_org and id=v_fee_id and sale_id=p_sale_id and brand_id=p_brand_id and tender_type=p_tender_type and fee_type=btrim(p_fee_type) and amount=p_amount and provider_reference=btrim(p_provider_reference) and evidence_path=btrim(p_evidence_path)) then raise exception 'Idempotency key is already bound to a different provider fee'; end if; return v_fee_id; end if;
 select coalesce(sum(brand_entitlement),0)-coalesce((select sum(amount) from public.brand_transaction_fees where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id),0)
 into v_brand_balance from public.sale_lines where organization_id=v_org and sale_id=p_sale_id and brand_id=p_brand_id;
 if p_amount>v_brand_balance then raise exception 'Provider fee exceeds remaining brand entitlement'; end if;
 select coalesce((select sum(amount) from public.sale_payments where organization_id=v_org and sale_id=p_sale_id and tender_type=p_tender_type and status='paid'),0)-coalesce((select sum(amount) from public.brand_transaction_fees where organization_id=v_org and sale_id=p_sale_id and tender_type=p_tender_type),0) into v_tender_balance;
 if p_amount>v_tender_balance then raise exception 'Provider fee exceeds remaining amount for the selected tender'; end if;
 insert into public.brand_transaction_fees(organization_id,sale_id,brand_id,tender_type,fee_type,amount,provider_reference,evidence_path,idempotency_key,created_by)
 values(v_org,p_sale_id,p_brand_id,p_tender_type,btrim(p_fee_type),p_amount,btrim(p_provider_reference),btrim(p_evidence_path),p_idempotency_key,auth.uid()) returning id into v_fee_id;
 v_code:=case p_tender_type when 'edc' then '1020' when 'qris' then '1030' when 'bank_transfer' then '1040' else '1050' end;
 insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,v_sale.outlet_id,'JRN-FEE-'||replace(v_fee_id::text,'-',''),(now() at time zone 'Asia/Jakarta')::date,'brand_fee',v_fee_id,'Biaya provider ditanggung brand',p_amount,p_amount,
 jsonb_build_object('sale_id',p_sale_id,'brand_id',p_brand_id,'fee_type',p_fee_type,'contractual_bearer','brand','provider_reference',p_provider_reference),auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
 values(v_org,v_journal,1,public.finance_account_id('2010'),'Pengurang kewajiban brand - biaya provider',p_amount,0),
 (v_org,v_journal,2,public.finance_account_id(v_code),'Biaya dipotong provider dari dana transaksi',0,p_amount);
 return v_fee_id;
end; $$;

create or replace function public.create_monthly_brand_settlements(p_period_start date) returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_start date; v_end date; v_due date; v_count integer:=0; r record; v_id uuid;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if p_period_start is null or p_period_start>(now() at time zone 'Asia/Jakarta')::date then raise exception 'Settlement period must not be in the future'; end if;
 v_start:=date_trunc('month',p_period_start)::date; v_end:=(v_start+interval '1 month-1 day')::date;
 if v_end >= (now() at time zone 'Asia/Jakarta')::date then raise exception 'Only closed calendar months can be settled'; end if;
 if exists(select 1 from public.sales s where s.organization_id=v_org and s.status='paid' and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end and not exists(select 1 from public.journal_entries je where je.organization_id=v_org and je.source_type='sale' and je.source_id=s.id)) then raise exception 'Every paid sale must have a posted sales journal before settlement'; end if;
 v_due:=v_end+5;
 -- Weekends shifted to next weekday; official bank holidays require calendar integration/owner verification.
 while extract(isodow from v_due) in (6,7) loop v_due:=v_due+1; end loop;
 for r in select sl.brand_id,sum(sl.original_unit_price*sl.quantity)::numeric(20,4) gross,
 sum(sl.discount_amount)::numeric(20,4) discount,sum(sl.brand_entitlement)::numeric(20,4) payable,
 coalesce((select sum(f.amount) from public.brand_transaction_fees f join public.sales fs on fs.organization_id=f.organization_id and fs.id=f.sale_id where f.organization_id=v_org and f.brand_id=sl.brand_id and (fs.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end),0)::numeric(20,4) fees
 from public.sale_lines sl join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id
 where sl.organization_id=v_org and s.status='paid' and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end
 group by sl.brand_id having sum(sl.brand_entitlement)>0 loop
  if r.payable-r.fees<=0 then raise exception 'Brand provider fees equal or exceed settlement payable; manual review required'; end if;
  v_id:=null;
  insert into public.brand_settlements(organization_id,brand_id,period_start,period_end,due_date,gross_sales,brand_payable,discount_borne,transaction_fees,other_adjustments,total_due,created_by)
  values(v_org,r.brand_id,v_start,v_end,v_due,r.gross,r.payable,r.discount,r.fees,0,r.payable-r.fees,auth.uid())
  on conflict(organization_id,brand_id,period_start,period_end) do nothing returning id into v_id;
  if v_id is not null then
   insert into public.brand_settlement_lines(organization_id,settlement_id,sale_id,sale_line_id,gross_amount,discount_amount,brand_entitlement)
   select v_org,v_id,s.id,sl.id,sl.original_unit_price*sl.quantity,sl.discount_amount,sl.brand_entitlement from public.sale_lines sl
   join public.sales s on s.organization_id=sl.organization_id and s.id=sl.sale_id where sl.organization_id=v_org and sl.brand_id=r.brand_id
   and s.status='paid' and (s.paid_at at time zone 'Asia/Jakarta')::date between v_start and v_end;
   v_count:=v_count+1;
  end if;
 end loop;
 return v_count;
end; $$;

create or replace function public.approve_brand_settlement(p_settlement_id uuid,p_reason text) returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_status text;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if coalesce(length(btrim(p_reason)),0)<5 then raise exception 'Approval reason is required'; end if;
 update public.brand_settlements set status='approved',approval_reason=btrim(p_reason),approved_by=auth.uid(),approved_at=now() where id=p_settlement_id and organization_id=v_org and status='prepared' returning status into v_status;
 if v_status is null then raise exception 'Settlement not found or not in prepared state'; end if; return v_status;
end; $$;

create or replace function public.mark_brand_settlement_paid(p_settlement_id uuid,p_payment_reference text,p_evidence_path text,p_paid_date date default ((now() at time zone 'Asia/Jakarta')::date))
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_set public.brand_settlements%rowtype; v_journal uuid;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if length(btrim(coalesce(p_payment_reference,'')))<4 or length(btrim(coalesce(p_evidence_path,'')))<3 then raise exception 'Verified payment reference and evidence are required'; end if;
 select * into v_set from public.brand_settlements where id=p_settlement_id and organization_id=v_org for update;
 if not found then raise exception 'Settlement not found'; end if;
 if v_set.status='paid' then return v_set.journal_id; end if;
 if v_set.status<>'approved' or p_paid_date is null then raise exception 'Settlement must be approved before payment'; end if;
 insert into public.journal_entries(organization_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,rule_snapshot,created_by)
 values(v_org,'JRN-SETTLE-'||replace(v_set.id::text,'-',''),p_paid_date,'brand_settlement',v_set.id,'Pelunasan settlement brand',v_set.total_due,v_set.total_due,
 jsonb_build_object('period_start',v_set.period_start,'period_end',v_set.period_end,'full_payment_only',true,'verified_reference',p_payment_reference),auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
 values(v_org,v_journal,1,public.finance_account_id('2010'),'Pelunasan utang brand',v_set.total_due,0),
 (v_org,v_journal,2,public.finance_account_id('1040'),'Pembayaran melalui bank',0,v_set.total_due);
 update public.brand_settlements set status='paid',payment_reference=btrim(p_payment_reference),payment_evidence_path=btrim(p_evidence_path),paid_at=now(),journal_id=v_journal where id=v_set.id;
 return v_journal;
end; $$;

create or replace function public.create_expense_request(p_outlet_id uuid,p_expense_date date,p_category text,p_description text,p_amount numeric,p_payment_account_code text,p_expense_account_code text,p_idempotency_key text,p_evidence_path text default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_id uuid; v_existing public.expense_requests%rowtype;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if coalesce(length(btrim(p_idempotency_key)),0)<16 then raise exception 'Valid expense idempotency key is required'; end if;
 if p_amount is null or p_amount<=0 or p_amount>9999999999999999 or p_amount<>round(p_amount,2) then raise exception 'Invalid expense amount or precision'; end if;
 if p_payment_account_code not in ('1010','1040') or p_expense_account_code not in ('5010','5020') then raise exception 'Unsupported expense account'; end if;
 if coalesce(length(btrim(p_category)),0)<2 or coalesce(length(btrim(p_description)),0)<4 or p_expense_date is null then raise exception 'Expense date, category and description are required'; end if;
 select * into v_existing from public.expense_requests where organization_id=v_org and idempotency_key=p_idempotency_key;
 if found then if v_existing.outlet_id<>p_outlet_id or v_existing.expense_date<>p_expense_date or v_existing.category<>btrim(p_category) or v_existing.description<>btrim(p_description) or v_existing.amount<>p_amount or v_existing.payment_account_code<>p_payment_account_code or v_existing.expense_account_code<>p_expense_account_code or coalesce(v_existing.evidence_path,'')<>coalesce(nullif(btrim(p_evidence_path),''),'') then raise exception 'Idempotency key is already bound to a different expense'; end if; return v_existing.id; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_org::text||':expense:'||p_idempotency_key,0));
 select * into v_existing from public.expense_requests where organization_id=v_org and idempotency_key=p_idempotency_key;
 if found then if v_existing.outlet_id<>p_outlet_id or v_existing.expense_date<>p_expense_date or v_existing.category<>btrim(p_category) or v_existing.description<>btrim(p_description) or v_existing.amount<>p_amount or v_existing.payment_account_code<>p_payment_account_code or v_existing.expense_account_code<>p_expense_account_code or coalesce(v_existing.evidence_path,'')<>coalesce(nullif(btrim(p_evidence_path),''),'') then raise exception 'Idempotency key is already bound to a different expense'; end if; return v_existing.id; end if;
 if not exists(select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
 insert into public.expense_requests(organization_id,outlet_id,expense_number,expense_date,category,description,amount,payment_account_code,expense_account_code,evidence_path,idempotency_key,created_by)
 values(v_org,p_outlet_id,'EXP-'||to_char(now() at time zone 'Asia/Jakarta','YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),p_expense_date,btrim(p_category),btrim(p_description),p_amount,p_payment_account_code,p_expense_account_code,nullif(btrim(p_evidence_path),''),p_idempotency_key,auth.uid()) returning id into v_id;
 return v_id;
end; $$;
create or replace function public.decide_expense_request(p_expense_id uuid,p_approve boolean,p_reason text) returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_status text;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if coalesce(length(btrim(p_reason)),0)<5 then raise exception 'Decision reason is required'; end if;
 update public.expense_requests set status=case when p_approve then 'approved' else 'rejected' end,approval_reason=btrim(p_reason),approved_by=auth.uid()
 where id=p_expense_id and organization_id=v_org and status='requested' returning status into v_status;
 if v_status is null then raise exception 'Expense request not found or already decided'; end if; return v_status;
end; $$;
create or replace function public.mark_expense_paid(p_expense_id uuid,p_payment_reference text,p_paid_date date default ((now() at time zone 'Asia/Jakarta')::date))
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_exp public.expense_requests%rowtype; v_journal uuid;
begin
 if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required'; end if;
 if coalesce(length(btrim(p_payment_reference)),0)<4 or p_paid_date is null then raise exception 'Payment reference/date required'; end if;
 select * into v_exp from public.expense_requests where id=p_expense_id and organization_id=v_org for update;
 if not found then raise exception 'Expense request not found'; end if;
 if v_exp.status='paid' then return v_exp.journal_id; end if;
 if v_exp.status<>'approved' then raise exception 'Only approved expenses can be marked paid'; end if;
 insert into public.journal_entries(organization_id,outlet_id,journal_number,journal_date,source_type,source_id,description,total_debit,total_credit,created_by)
 values(v_org,v_exp.outlet_id,'JRN-EXP-'||replace(v_exp.id::text,'-',''),p_paid_date,'expense',v_exp.id,v_exp.description,v_exp.amount,v_exp.amount,auth.uid()) returning id into v_journal;
 insert into public.journal_lines(organization_id,journal_id,line_number,account_id,description,debit,credit)
 values(v_org,v_journal,1,public.finance_account_id(v_exp.expense_account_code),v_exp.description,v_exp.amount,0),
 (v_org,v_journal,2,public.finance_account_id(v_exp.payment_account_code),'Pembayaran biaya: '||btrim(p_payment_reference),0,v_exp.amount);
 update public.expense_requests set status='paid',paid_reference=btrim(p_payment_reference),paid_at=now(),journal_id=v_journal where id=v_exp.id;
 return v_journal;
end; $$;

revoke all on function public.finance_account_id(text) from public,anon;
revoke all on function public.post_paid_sale_journal(uuid) from public,anon;
revoke all on function public.record_brand_transaction_fee(uuid,uuid,text,text,numeric,text,text,text) from public,anon;
revoke all on function public.create_monthly_brand_settlements(date) from public,anon;
revoke all on function public.approve_brand_settlement(uuid,text) from public,anon;
revoke all on function public.mark_brand_settlement_paid(uuid,text,text,date) from public,anon;
revoke all on function public.create_expense_request(uuid,date,text,text,numeric,text,text,text,text) from public,anon;
revoke all on function public.decide_expense_request(uuid,boolean,text) from public,anon;
revoke all on function public.mark_expense_paid(uuid,text,date) from public,anon;
grant execute on function public.post_paid_sale_journal(uuid) to authenticated;
grant execute on function public.record_brand_transaction_fee(uuid,uuid,text,text,numeric,text,text,text) to authenticated;
grant execute on function public.create_monthly_brand_settlements(date) to authenticated;
grant execute on function public.approve_brand_settlement(uuid,text) to authenticated;
grant execute on function public.mark_brand_settlement_paid(uuid,text,text,date) to authenticated;
grant execute on function public.create_expense_request(uuid,date,text,text,numeric,text,text,text,text) to authenticated;
grant execute on function public.decide_expense_request(uuid,boolean,text) to authenticated;
grant execute on function public.mark_expense_paid(uuid,text,date) to authenticated;

create or replace function public.prevent_posted_journal_mutation() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin raise exception 'Posted journals are immutable; use a separately approved reversal workflow'; end; $$;
drop trigger if exists journal_lines_immutable on public.journal_lines;
create trigger journal_lines_immutable before update or delete on public.journal_lines for each row execute function public.prevent_posted_journal_mutation();
drop trigger if exists journal_entries_no_delete on public.journal_entries;
create trigger journal_entries_no_delete before delete on public.journal_entries for each row execute function public.prevent_posted_journal_mutation();

drop trigger if exists brand_settlements_audit on public.brand_settlements;
create trigger brand_settlements_audit after insert or update on public.brand_settlements for each row execute function public.audit_row_change();
drop trigger if exists expense_requests_audit on public.expense_requests;
create trigger expense_requests_audit after insert or update on public.expense_requests for each row execute function public.audit_row_change();

drop trigger if exists brand_transaction_fees_audit on public.brand_transaction_fees;
create trigger brand_transaction_fees_audit after insert on public.brand_transaction_fees for each row execute function public.audit_row_change();

create or replace function public.seed_default_finance_accounts() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into public.finance_accounts(organization_id,account_code,account_name,account_type,normal_balance) values
 (new.id,'1010','Kas Toko','asset','debit'),(new.id,'1020','Kliring EDC','asset','debit'),(new.id,'1030','Kliring QRIS','asset','debit'),
 (new.id,'1040','Bank Transfer','asset','debit'),(new.id,'1050','Kliring E-Wallet / VA','asset','debit'),
 (new.id,'2010','Utang Brand Konsinyasi','liability','credit'),
 (new.id,'3010','Ekuitas / Saldo Awal','equity','credit'),(new.id,'4010','Pendapatan Bagi Hasil Toko','revenue','credit'),
 (new.id,'5010','Beban Operasional','expense','debit'),(new.id,'5020','Beban Bank dan Administrasi','expense','debit')
 on conflict(organization_id,account_code) do nothing;
 return new;
end; $$;
drop trigger if exists organizations_seed_finance_accounts on public.organizations;
create trigger organizations_seed_finance_accounts after insert on public.organizations for each row execute function public.seed_default_finance_accounts();

revoke all on function public.seed_default_finance_accounts() from public,anon,authenticated;

drop trigger if exists journal_entries_immutable on public.journal_entries;
create trigger journal_entries_immutable before update or delete on public.journal_entries for each row execute function public.prevent_posted_journal_mutation();
drop trigger if exists brand_settlement_lines_immutable on public.brand_settlement_lines;
create trigger brand_settlement_lines_immutable before update or delete on public.brand_settlement_lines for each row execute function public.prevent_posted_journal_mutation();
drop trigger if exists brand_transaction_fees_immutable on public.brand_transaction_fees;
create trigger brand_transaction_fees_immutable before update or delete on public.brand_transaction_fees for each row execute function public.prevent_posted_journal_mutation();
