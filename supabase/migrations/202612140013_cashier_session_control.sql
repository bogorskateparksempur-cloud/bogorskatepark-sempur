-- BCM Phase 3 continuation: auditable cashier cash-drawer sessions.
-- Additive migration. Apply after 202612140012 on a disposable Supabase project first.

create table if not exists public.cashier_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  outlet_id uuid not null,
  cashier_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'open' check (status in ('open','closed')),
  opening_cash numeric(18,2) not null check (opening_cash >= 0),
  expected_cash numeric(18,2),
  closing_cash numeric(18,2),
  cash_variance numeric(18,2),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  opening_note text,
  closing_note text,
  created_at timestamptz not null default now(),
  unique (organization_id,id),
  foreign key (organization_id,outlet_id) references public.outlets(organization_id,id) on delete restrict,
  check ((status='open' and closed_at is null and closing_cash is null and cash_variance is null)
      or (status='closed' and closed_at is not null and closing_cash is not null and expected_cash is not null and cash_variance is not null))
);

create unique index if not exists cashier_one_open_session_per_user_outlet
  on public.cashier_sessions(organization_id,outlet_id,cashier_user_id) where status='open';
create index if not exists cashier_sessions_org_opened_idx
  on public.cashier_sessions(organization_id,opened_at desc);

alter table public.sales
  add constraint sales_cashier_session_fk
  foreign key (organization_id,cashier_session_id)
  references public.cashier_sessions(organization_id,id) on delete restrict;

alter table public.cashier_sessions enable row level security;
revoke all on public.cashier_sessions from public, anon, authenticated;
grant select on public.cashier_sessions to authenticated;
drop policy if exists cashier_sessions_owner_read on public.cashier_sessions;
create policy cashier_sessions_owner_read on public.cashier_sessions
  for select to authenticated
  using (organization_id=public.current_user_org_id() and public.is_owner());

create or replace function public.open_cashier_session(
  p_outlet_id uuid,
  p_opening_cash numeric,
  p_opening_note text default null
) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_id uuid;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required' using errcode='42501'; end if;
  if v_org is null then raise exception 'Organization context missing'; end if;
  if p_opening_cash is null or p_opening_cash<0 or p_opening_cash>9999999999999999 then raise exception 'Invalid opening cash'; end if;
  if p_opening_note is not null and length(p_opening_note)>500 then raise exception 'Opening note is too long'; end if;
  if not exists(select 1 from public.outlets where id=p_outlet_id and organization_id=v_org and is_active) then raise exception 'Active outlet not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':'||p_outlet_id::text||':'||auth.uid()::text,0));
  if exists(select 1 from public.cashier_sessions where organization_id=v_org and outlet_id=p_outlet_id and cashier_user_id=auth.uid() and status='open') then
    raise exception 'An open cashier session already exists for this user and outlet';
  end if;
  insert into public.cashier_sessions(organization_id,outlet_id,cashier_user_id,opening_cash,opening_note)
  values(v_org,p_outlet_id,auth.uid(),p_opening_cash,nullif(btrim(p_opening_note),'')) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.close_cashier_session(
  p_session_id uuid,
  p_closing_cash numeric,
  p_closing_note text default null
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_org uuid:=public.current_user_org_id(); v_session public.cashier_sessions%rowtype; v_expected numeric(18,2);
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Owner authorization required' using errcode='42501'; end if;
  if p_closing_cash is null or p_closing_cash<0 or p_closing_cash>9999999999999999 then raise exception 'Invalid closing cash'; end if;
  if p_closing_note is not null and length(p_closing_note)>500 then raise exception 'Closing note is too long'; end if;
  select * into v_session from public.cashier_sessions where id=p_session_id and organization_id=v_org for update;
  if not found then raise exception 'Cashier session not found'; end if;
  if v_session.status<>'open' then raise exception 'Cashier session is already closed'; end if;
  if exists(select 1 from public.sales where organization_id=v_org and cashier_session_id=p_session_id and status='pending_payment') then
    raise exception 'Cannot close session while sales are awaiting payment';
  end if;
  select v_session.opening_cash+coalesce(sum(sp.amount),0) into v_expected
  from public.sale_payments sp join public.sales s on s.organization_id=sp.organization_id and s.id=sp.sale_id
  where sp.organization_id=v_org and s.cashier_session_id=p_session_id
    and sp.tender_type='cash' and sp.status='paid' and sp.verified_at is not null;
  update public.cashier_sessions set status='closed',expected_cash=v_expected,closing_cash=p_closing_cash,
    cash_variance=p_closing_cash-v_expected,closed_at=now(),closing_note=nullif(btrim(p_closing_note),'')
  where id=p_session_id;
  return jsonb_build_object('session_id',p_session_id,'expected_cash',v_expected,'closing_cash',p_closing_cash,
    'cash_variance',p_closing_cash-v_expected,'status','closed');
end;
$$;

-- Every sale must belong to the authenticated user's currently open session.
create or replace function public.enforce_open_cashier_session_for_sale()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.cashier_session_id is null then raise exception 'An open cashier session is required before creating a sale'; end if;
  perform 1 from public.cashier_sessions cs where cs.id=new.cashier_session_id
      and cs.organization_id=new.organization_id and cs.outlet_id=new.outlet_id
      and cs.cashier_user_id=auth.uid() and cs.status='open' for update;
  if not found then raise exception 'Cashier session is not open for this user and outlet'; end if;
  return new;
end;
$$;
revoke all on function public.enforce_open_cashier_session_for_sale() from public, anon;
drop trigger if exists sales_require_open_cashier_session on public.sales;
create trigger sales_require_open_cashier_session before insert on public.sales
for each row execute function public.enforce_open_cashier_session_for_sale();

-- Cash tender must be recorded against the same still-open session as its sale.
create or replace function public.enforce_open_cashier_session_for_cash_payment()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_session_id uuid; v_outlet_id uuid;
begin
  if new.tender_type='cash' then
    select cashier_session_id,outlet_id into v_session_id,v_outlet_id from public.sales
      where organization_id=new.organization_id and id=new.sale_id;
    if v_session_id is null then raise exception 'Cash payment requires the sale owner''s open cashier session'; end if;
    perform 1 from public.cashier_sessions cs where cs.id=v_session_id
       and cs.organization_id=new.organization_id and cs.outlet_id=v_outlet_id
       and cs.cashier_user_id=auth.uid() and cs.status='open' for update;
    if not found then raise exception 'Cash payment requires the sale owner''s open cashier session'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists sale_payments_require_open_cashier_session on public.sale_payments;
create trigger sale_payments_require_open_cashier_session before insert on public.sale_payments
for each row execute function public.enforce_open_cashier_session_for_cash_payment();

revoke all on function public.open_cashier_session(uuid,numeric,text) from public,anon;
revoke all on function public.close_cashier_session(uuid,numeric,text) from public,anon;
grant execute on function public.open_cashier_session(uuid,numeric,text) to authenticated;
grant execute on function public.close_cashier_session(uuid,numeric,text) to authenticated;

drop trigger if exists cashier_sessions_audit on public.cashier_sessions;
create trigger cashier_sessions_audit after insert or update on public.cashier_sessions
for each row execute function public.audit_row_change();
