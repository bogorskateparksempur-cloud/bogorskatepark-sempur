-- BCM Phase 7 hardening: scope POS idempotency replay to the originating cashier session.
-- The original sales engine remains the single authoritative pricing/stock/accounting path.
-- This wrapper validates caller/session ownership before delegating to that engine.

create or replace function public.create_sale_draft_pos(
  p_outlet_id uuid,
  p_client_transaction_id text,
  p_idempotency_key text,
  p_lines jsonb,
  p_cashier_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_org uuid:=public.current_user_org_id();
  v_session public.cashier_sessions%rowtype;
  v_existing public.sales%rowtype;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  if v_org is null or p_outlet_id is null or p_cashier_session_id is null then
    raise exception 'Organization, outlet and cashier session are required' using errcode='22023';
  end if;
  if coalesce(length(btrim(p_client_transaction_id)),0) not between 8 and 120
     or coalesce(length(btrim(p_idempotency_key)),0) not between 16 and 160 then
    raise exception 'Invalid client transaction or idempotency key' using errcode='22023';
  end if;

  -- Lock and validate the exact caller-owned open session before any replay or write.
  select * into v_session
    from public.cashier_sessions
   where id=p_cashier_session_id
     and organization_id=v_org
     and outlet_id=p_outlet_id
     and cashier_user_id=auth.uid()
     and status='open'
   for update;
  if not found then
    raise exception 'An open cashier session owned by the current user is required' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':pos:'||p_idempotency_key,0));
  select * into v_existing
    from public.sales
   where organization_id=v_org and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.client_transaction_id is distinct from p_client_transaction_id then
      raise exception 'Idempotency key is already bound to another client transaction' using errcode='23505';
    end if;
    if v_existing.cashier_user_id is distinct from auth.uid()
       or v_existing.cashier_session_id is distinct from p_cashier_session_id
       or v_existing.outlet_id is distinct from p_outlet_id then
      raise exception 'Idempotency key belongs to another cashier session' using errcode='42501';
    end if;
    return jsonb_build_object(
      'sale_id',v_existing.id,
      'transaction_number',v_existing.transaction_number,
      'status',v_existing.status,
      'payment_state',v_existing.payment_state,
      'replayed',true
    );
  end if;

  if exists(
    select 1 from public.sales
     where organization_id=v_org and client_transaction_id=p_client_transaction_id
  ) then
    raise exception 'Client transaction ID is already bound to another request' using errcode='23505';
  end if;

  -- Delegate to the existing canonical sales engine; no pricing or ledger logic is duplicated.
  return public.create_sale_draft(
    p_outlet_id,
    p_client_transaction_id,
    p_idempotency_key,
    p_lines,
    p_cashier_session_id
  );
end;
$$;

-- Prevent authenticated clients from bypassing the scoped POS entry point.
revoke all on function public.create_sale_draft(uuid,text,text,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.create_sale_draft_pos(uuid,text,text,jsonb,uuid) from public,anon;
grant execute on function public.create_sale_draft_pos(uuid,text,text,jsonb,uuid) to authenticated;
