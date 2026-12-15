-- PROPOSED (NOT IN THE MIGRATION CHAIN) — P1: deterministic lock order in finalize_paid_sale
-- Status: UNVERIFIED against PostgreSQL (no engine was available when drafted). Do not apply to production
-- before it has been replayed and exercised on a disposable database. See docs/proposed-migrations/README.md.
--
-- Finding: finalize_paid_sale iterates sale_lines WITHOUT an ORDER BY and takes one transaction-scoped
-- advisory lock per (organization, outlet, variant) inside that loop. Two concurrent checkouts that share
-- at least two SKUs but list them in opposite order can acquire the locks in opposite order and deadlock
-- (SQLSTATE 40P01). PostgreSQL aborts one transaction, so there is no data corruption, but a legitimate
-- paid sale would fail to finalize and need a retry.
-- Fix: iterate lines in a stable order (variant_id, id) so every transaction acquires locks in the same order.
-- This statement is byte-identical to the current definition (migration 024) except for the ORDER BY clause;
-- tests/proposed-migrations.test.mjs enforces that.

create or replace function public.finalize_paid_sale(p_sale_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_org uuid:=public.current_user_org_id(); v_sale public.sales%rowtype; v_line record; v_lot record; v_paid numeric(18,2); v_key text; v_to_consume bigint; v_take bigint;
begin
  if auth.uid() is null or not public.has_permission('sales.operate') then
    raise exception 'Sales operation permission required' using errcode='42501';
  end if;
  select * into v_sale from public.sales where id=p_sale_id and organization_id=v_org for update;
  if not found then raise exception 'Sale not found'; end if;

  if v_sale.status='paid' then
    if public.current_user_role()='cashier' and
       (v_sale.cashier_user_id is distinct from auth.uid() or v_sale.cashier_session_id is null) then
      raise exception 'Cashier can replay only their own finalized sale' using errcode='42501';
    end if;
    return jsonb_build_object('sale_id',p_sale_id,'status','paid','replayed',true);
  end if;

  perform public.assert_cashier_sale_access(p_sale_id);
  if v_sale.status<>'pending_payment' then raise exception 'Sale cannot be finalized from current state'; end if;
  if exists(select 1 from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id and (sp.status in ('authorized','pending') or (sp.status='unknown' and r.id is null))) then raise exception 'Unresolved payment attempt must be reconciled before finalization'; end if;
  select coalesce(sum(case when sp.status='paid' and sp.verified_at is not null then sp.amount when sp.status='unknown' and r.resolution_status='paid' then sp.amount else 0 end),0) into v_paid
    from public.sale_payments sp left join public.sale_payment_reconciliations r on r.organization_id=sp.organization_id and r.payment_id=sp.id where sp.organization_id=v_org and sp.sale_id=p_sale_id;
  if v_paid<>v_sale.amount_due then raise exception 'Verified tender total must equal sale amount exactly'; end if;
  for v_line in select * from public.sale_lines where organization_id=v_org and sale_id=p_sale_id order by variant_id, id loop
    if v_line.discount_approval_id is not null and not exists(select 1 from public.brand_discount_approvals a where a.id=v_line.discount_approval_id and a.organization_id=v_org and a.status='approved' and a.valid_from<=now() and (a.valid_until is null or a.valid_until>now())) then raise exception 'Brand discount approval is no longer valid'; end if;
    if not exists(select 1 from public.brands b join public.brand_contracts bc on bc.organization_id=b.organization_id and bc.brand_id=b.id where b.id=v_line.brand_id and b.organization_id=v_org and b.is_active and bc.status='active' and bc.starts_on<=(now() at time zone 'Asia/Jakarta')::date and (bc.ends_on is null or bc.ends_on>=(now() at time zone 'Asia/Jakarta')::date)) then raise exception 'Brand contract is no longer active'; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_sale.outlet_id::text || ':' || v_line.variant_id::text,0));
    v_to_consume := v_line.quantity;
    for v_lot in
      select l.id,l.expires_at,l.accepted_at,
        (select coalesce(sum(sl.quantity_delta),0)::bigint from public.stock_ledger sl where sl.organization_id=l.organization_id and sl.lot_id=l.id) as remaining_qty
      from public.inventory_lots l
      where l.organization_id=v_org and l.outlet_id=v_sale.outlet_id and l.variant_id=v_line.variant_id and l.expires_at>now()
        and exists(select 1 from public.stock_ledger sx where sx.organization_id=l.organization_id and sx.lot_id=l.id group by sx.lot_id having sum(sx.quantity_delta)>0)
      order by l.expires_at asc,l.accepted_at asc,l.id
      for update of l
    loop
      exit when v_to_consume=0;
      v_take := least(v_to_consume,v_lot.remaining_qty);
      v_key := 'sale:' || p_sale_id::text || ':' || v_line.id::text || ':' || v_lot.id::text;
      insert into public.stock_ledger(organization_id,outlet_id,variant_id,lot_id,movement_type,quantity_delta,source_type,source_id,idempotency_key,note,created_by)
      values(v_org,v_sale.outlet_id,v_line.variant_id,v_lot.id,'sale',-v_take,'sale',p_sale_id::text,v_key,'Paid sale '||v_sale.transaction_number,auth.uid())
      on conflict (organization_id,idempotency_key) do nothing;
      v_to_consume := v_to_consume-v_take;
    end loop;
    if v_to_consume>0 then raise exception 'Unexpired lot stock changed before finalization for SKU %',v_line.sku_snapshot; end if;
  end loop;
  update public.sales set status='paid',payment_state='paid',paid_at=now() where id=p_sale_id;
  insert into public.sale_events(organization_id,sale_id,event_type,event_data,actor_user_id)
  values(v_org,p_sale_id,'paid',jsonb_build_object('verified_amount',v_paid,'stock_posted',true),auth.uid());
  perform public.post_paid_sale_journal(p_sale_id);
  return jsonb_build_object('sale_id',p_sale_id,'status','paid','paid_at',now(),'replayed',false);
end;
$$;

revoke all on function public.finalize_paid_sale(uuid) from public, anon;
grant execute on function public.finalize_paid_sale(uuid) to authenticated;
