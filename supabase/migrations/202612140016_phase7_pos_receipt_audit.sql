-- BCM Phase 7: immutable audit trail for paid receipt prints and reprints.
-- Additive migration. Apply after 202612140015_phase5_hr_payroll.sql.

create table if not exists public.sale_receipt_print_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sale_id uuid not null,
  printed_by uuid not null references auth.users(id) on delete restrict,
  is_reprint boolean not null default false,
  reprint_reason text,
  printed_at timestamptz not null default now(),
  unique (organization_id,id),
  foreign key (organization_id,sale_id) references public.sales(organization_id,id) on delete restrict,
  check ((is_reprint=false and reprint_reason is null) or (is_reprint=true and reprint_reason is not null and length(btrim(reprint_reason))>=8))
);

create index if not exists sale_receipt_print_events_sale_idx
  on public.sale_receipt_print_events(organization_id,sale_id,printed_at desc);

alter table public.sale_receipt_print_events enable row level security;
revoke all on public.sale_receipt_print_events from public, anon, authenticated;
grant select on public.sale_receipt_print_events to authenticated;
create policy sale_receipt_print_events_read on public.sale_receipt_print_events
  for select to authenticated
  using (organization_id=public.current_user_org_id() and public.has_permission('sales.operate'));

create or replace function public.record_sale_receipt_print(p_sale_id uuid,p_reprint_reason text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_sale public.sales%rowtype;
  v_print_count integer;
  v_is_reprint boolean;
  v_event_id uuid;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for share;
  if not found or v_sale.status<>'paid' or v_sale.payment_state<>'paid' then
    raise exception 'Only fully paid sales can produce a receipt' using errcode='23514';
  end if;
  if not exists (
    select 1 from public.sale_payments sp
    where sp.organization_id=v_org and sp.sale_id=p_sale_id and sp.status='paid'
      and sp.verified_at is not null and sp.verification_source is not null
  ) then raise exception 'Verified paid payment evidence is required' using errcode='23514'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':receipt:'||p_sale_id::text,0));
  select count(*)::integer into v_print_count from public.sale_receipt_print_events
   where organization_id=v_org and sale_id=p_sale_id;
  v_is_reprint:=v_print_count>0;
  if v_is_reprint and coalesce(length(btrim(p_reprint_reason)),0)<8 then
    raise exception 'A reprint reason of at least 8 characters is required' using errcode='22023';
  end if;
  if p_reprint_reason is not null and length(p_reprint_reason)>500 then
    raise exception 'Reprint reason is too long' using errcode='22023';
  end if;
  insert into public.sale_receipt_print_events(organization_id,sale_id,printed_by,is_reprint,reprint_reason)
  values(v_org,p_sale_id,auth.uid(),v_is_reprint,case when v_is_reprint then btrim(p_reprint_reason) else null end)
  returning id into v_event_id;
  return jsonb_build_object('event_id',v_event_id,'is_reprint',v_is_reprint,'print_count',v_print_count+1);
end;
$$;

revoke all on function public.record_sale_receipt_print(uuid,text) from public,anon;
grant execute on function public.record_sale_receipt_print(uuid,text) to authenticated;
