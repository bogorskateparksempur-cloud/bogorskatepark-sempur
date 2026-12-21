-- BCM CORE: read-only inventory and business-intelligence layer (additive, no table or grant changes).
--
-- Why this exists
--   CORE had journal-based accounting views (profit & loss, trial balance, balance sheet, cash movements) and raw stock
--   balances, but no stock card, no inventory aging, no sell-through / stock cover / turnover / shrinkage figures, no
--   period-bounded profit & loss or cash flow, no general ledger per account and no brand / category / outlet performance.
--   The owner asked for operational KPIs that are derived only from transactions that really happened.
--
-- What it does
--   Twelve STABLE, read-only functions. They only SELECT from existing tables and never write.
--     sales      analytics_sales_summary, analytics_sales_trend, analytics_brand_performance,
--                analytics_category_performance, analytics_outlet_performance            (permission sales.read)
--     inventory  analytics_stock_card, analytics_inventory_position, analytics_inventory_aging,
--                analytics_inventory_kpis                                                 (permission inventory.read)
--     finance    analytics_profit_loss, analytics_cash_flow, accounting_general_ledger    (owner only, like the journals)
--
-- Security model
--   * SECURITY INVOKER: row level security of the underlying tables stays the single source of truth. No function here
--     can read a row the caller could not read directly; there is no privilege escalation and no new SECURITY DEFINER code.
--   * Every function refuses callers without the matching permission (fail closed) instead of returning a silently partial
--     result, filters by the caller's organisation, validates its arguments and bounds the date range (1100 days).
--   * EXECUTE is revoked from PUBLIC and anon and granted to authenticated only.
--   * Catalogue joins are LEFT joins: a role that cannot read brands/products (RLS today allows only the owner and sales
--     operators) gets NULL names but never silently loses rows or quantities.
--
-- Accounting policy (consignment, unchanged and locked): a sale debits the verified tender accounts and credits
-- 2010 brand liability (brand_entitlement, 85 percent) and 4010 store revenue (store_share, 15 percent of the original price).
-- There is NO cost of goods sold and NO store-owned inventory in this model, so no function computes gross profit, gross
-- margin, GMROI or cost-based turnover; those wait for an owner decision on the cost basis (see docs/BI_KPI_SPECIFICATION.md).
--
-- Business day: Asia/Jakarta calendar day (UTC+7, no DST), like get_pos_operational_sales_summary.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Sales summary: omzet, gross sales value, store revenue and brand entitlement are four DIFFERENT numbers.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_sales_summary(
  p_from date,
  p_to date,
  p_outlet_id uuid default null
)
returns table (
  transactions bigint,
  units bigint,
  gross_sales_value numeric,
  discount_total numeric,
  omzet numeric,
  brand_entitlement numeric,
  store_revenue numeric,
  average_basket numeric,
  customer_refunds numeric,
  omzet_after_refunds numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.read') then
    raise exception 'Sales analytics requires the sales.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with paid as (
    select s.id, s.subtotal, s.discount_total, s.amount_due, s.brand_payable, s.store_share
      from public.sales s
     where s.organization_id = v_org
       and s.status = 'paid' and s.payment_state = 'paid'
       and s.paid_at >= v_start and s.paid_at < v_end
       and (p_outlet_id is null or s.outlet_id = p_outlet_id)
  ), unit_total as (
    select coalesce(sum(sl.quantity), 0)::bigint as qty
      from public.sale_lines sl
      join paid on paid.id = sl.sale_id
     where sl.organization_id = v_org
  ), refund_total as (
    select coalesce(sum(cr.refund_amount), 0) as amount
      from public.customer_returns cr
     where cr.organization_id = v_org
       and cr.status in ('approved_pending_payout', 'refunded', 'exchanged')
       and cr.approved_at >= v_start and cr.approved_at < v_end
       and (p_outlet_id is null or cr.outlet_id = p_outlet_id)
  )
  select count(*)::bigint,
         (select qty from unit_total),
         coalesce(sum(paid.subtotal), 0),
         coalesce(sum(paid.discount_total), 0),
         coalesce(sum(paid.amount_due), 0),
         coalesce(sum(paid.brand_payable), 0),
         coalesce(sum(paid.store_share), 0),
         case when count(*) > 0 then round(sum(paid.amount_due) / count(*), 2) end,
         (select amount from refund_total),
         coalesce(sum(paid.amount_due), 0) - (select amount from refund_total)
    from paid;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Sales trend with empty buckets filled (a day without sales is a zero, not a gap).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_sales_trend(
  p_from date,
  p_to date,
  p_bucket text default 'day',
  p_outlet_id uuid default null
)
returns table (
  bucket_start date,
  transactions bigint,
  units bigint,
  omzet numeric,
  store_revenue numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.read') then
    raise exception 'Sales analytics requires the sales.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_bucket is null or p_bucket not in ('day', 'week', 'month') then
    raise exception 'Bucket must be day, week or month' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with buckets as (
    select gs::date as b
      from generate_series(
             date_trunc(p_bucket, p_from::timestamp),
             p_to::timestamp,
             case p_bucket when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end
           ) gs
  ), paid as (
    select date_trunc(p_bucket, s.paid_at at time zone 'Asia/Jakarta')::date as b,
           s.id, s.amount_due, s.store_share
      from public.sales s
     where s.organization_id = v_org
       and s.status = 'paid' and s.payment_state = 'paid'
       and s.paid_at >= v_start and s.paid_at < v_end
       and (p_outlet_id is null or s.outlet_id = p_outlet_id)
  ), tx as (
    select paid.b, count(*)::bigint as n, sum(paid.amount_due) as om, sum(paid.store_share) as st
      from paid group by paid.b
  ), un as (
    select paid.b, sum(sl.quantity)::bigint as q
      from paid join public.sale_lines sl on sl.sale_id = paid.id and sl.organization_id = v_org
     group by paid.b
  )
  select bk.b,
         coalesce(tx.n, 0)::bigint,
         coalesce(un.q, 0)::bigint,
         coalesce(tx.om, 0),
         coalesce(tx.st, 0)
    from buckets bk
    left join tx on tx.b = bk.b
    left join un on un.b = bk.b
   order by bk.b;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Brand / category / outlet performance (line level amounts, so the three views reconcile to the summary).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_brand_performance(
  p_from date,
  p_to date,
  p_outlet_id uuid default null
)
returns table (
  brand_id uuid,
  brand_name text,
  transactions bigint,
  units bigint,
  gross_sales_value numeric,
  discount_total numeric,
  omzet numeric,
  brand_entitlement numeric,
  store_revenue numeric,
  omzet_share_pct numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.read') then
    raise exception 'Sales analytics requires the sales.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with lines as (
    select l.brand_id as bid, l.sale_id, l.quantity, l.original_unit_price, l.discount_amount,
           l.customer_line_amount, l.brand_entitlement as be, l.store_share as st
      from public.sale_lines l
      join public.sales s on s.organization_id = l.organization_id and s.id = l.sale_id
     where l.organization_id = v_org
       and s.status = 'paid' and s.payment_state = 'paid'
       and s.paid_at >= v_start and s.paid_at < v_end
       and (p_outlet_id is null or s.outlet_id = p_outlet_id)
  ), agg as (
    select lines.bid,
           count(distinct lines.sale_id)::bigint as tx,
           sum(lines.quantity)::bigint as un,
           sum(lines.original_unit_price * lines.quantity) as gross,
           sum(lines.discount_amount) as disc,
           sum(lines.customer_line_amount) as om,
           sum(lines.be) as be,
           sum(lines.st) as st
      from lines group by lines.bid
  )
  select agg.bid,
         b.name,
         agg.tx, agg.un, agg.gross, agg.disc, agg.om, agg.be, agg.st,
         case when tot.total > 0 then round(agg.om * 100 / tot.total, 2) end
    from agg
    cross join (select sum(a2.om) as total from agg a2) tot
    left join public.brands b on b.organization_id = v_org and b.id = agg.bid
   order by agg.om desc, b.name;
end;
$$;

create or replace function public.analytics_category_performance(
  p_from date,
  p_to date,
  p_outlet_id uuid default null
)
returns table (
  category text,
  transactions bigint,
  units bigint,
  gross_sales_value numeric,
  discount_total numeric,
  omzet numeric,
  brand_entitlement numeric,
  store_revenue numeric,
  omzet_share_pct numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.read') then
    raise exception 'Sales analytics requires the sales.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with lines as (
    select coalesce(nullif(btrim(p.category), ''), 'Tanpa kategori') as cat,
           l.sale_id, l.quantity, l.original_unit_price, l.discount_amount,
           l.customer_line_amount, l.brand_entitlement as be, l.store_share as st
      from public.sale_lines l
      join public.sales s on s.organization_id = l.organization_id and s.id = l.sale_id
      left join public.product_variants v on v.organization_id = l.organization_id and v.id = l.variant_id
      left join public.products p on p.organization_id = l.organization_id and p.id = v.product_id
     where l.organization_id = v_org
       and s.status = 'paid' and s.payment_state = 'paid'
       and s.paid_at >= v_start and s.paid_at < v_end
       and (p_outlet_id is null or s.outlet_id = p_outlet_id)
  ), agg as (
    select lines.cat,
           count(distinct lines.sale_id)::bigint as tx,
           sum(lines.quantity)::bigint as un,
           sum(lines.original_unit_price * lines.quantity) as gross,
           sum(lines.discount_amount) as disc,
           sum(lines.customer_line_amount) as om,
           sum(lines.be) as be,
           sum(lines.st) as st
      from lines group by lines.cat
  )
  select agg.cat, agg.tx, agg.un, agg.gross, agg.disc, agg.om, agg.be, agg.st,
         case when tot.total > 0 then round(agg.om * 100 / tot.total, 2) end
    from agg
    cross join (select sum(a2.om) as total from agg a2) tot
   order by agg.om desc, agg.cat;
end;
$$;

create or replace function public.analytics_outlet_performance(
  p_from date,
  p_to date
)
returns table (
  outlet_id uuid,
  outlet_name text,
  transactions bigint,
  units bigint,
  gross_sales_value numeric,
  discount_total numeric,
  omzet numeric,
  brand_entitlement numeric,
  store_revenue numeric,
  average_basket numeric,
  omzet_share_pct numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('sales.read') then
    raise exception 'Sales analytics requires the sales.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with paid as (
    select s.id, s.outlet_id as oid, s.subtotal, s.discount_total, s.amount_due, s.brand_payable, s.store_share
      from public.sales s
     where s.organization_id = v_org
       and s.status = 'paid' and s.payment_state = 'paid'
       and s.paid_at >= v_start and s.paid_at < v_end
  ), un as (
    select paid.oid, sum(sl.quantity)::bigint as q
      from paid join public.sale_lines sl on sl.sale_id = paid.id and sl.organization_id = v_org
     group by paid.oid
  ), agg as (
    select paid.oid,
           count(*)::bigint as tx,
           sum(paid.subtotal) as gross,
           sum(paid.discount_total) as disc,
           sum(paid.amount_due) as om,
           sum(paid.brand_payable) as be,
           sum(paid.store_share) as st
      from paid group by paid.oid
  )
  select agg.oid,
         o.name,
         agg.tx,
         coalesce(un.q, 0)::bigint,
         agg.gross, agg.disc, agg.om, agg.be, agg.st,
         round(agg.om / agg.tx, 2),
         case when tot.total > 0 then round(agg.om * 100 / tot.total, 2) end
    from agg
    cross join (select sum(a2.om) as total from agg a2) tot
    left join un on un.oid = agg.oid
    left join public.outlets o on o.organization_id = v_org and o.id = agg.oid
   order by agg.om desc, o.name;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Stock card: opening balance, every ledger movement in the range and the running balance.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_stock_card(
  p_variant_id uuid,
  p_from date,
  p_to date,
  p_outlet_id uuid default null
)
returns table (
  line_no integer,
  moved_at timestamptz,
  movement_type text,
  source_type text,
  source_id text,
  lot_id uuid,
  note text,
  quantity_in bigint,
  quantity_out bigint,
  balance bigint
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
  v_open bigint;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.read') then
    raise exception 'Stock card requires the inventory.read permission' using errcode = '42501';
  end if;
  if p_variant_id is null then
    raise exception 'Variant is required' using errcode = '22023';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';

  select coalesce(sum(sl.quantity_delta), 0)::bigint
    into v_open
    from public.stock_ledger sl
   where sl.organization_id = v_org and sl.variant_id = p_variant_id
     and sl.created_at < v_start
     and (p_outlet_id is null or sl.outlet_id = p_outlet_id);

  return query
  select 0, v_start, 'opening_balance'::text, null::text, null::text, null::uuid, 'Saldo awal'::text,
         0::bigint, 0::bigint, v_open
  union all
  select (row_number() over (order by e.created_at, e.id))::integer,
         e.created_at, e.movement_type, e.source_type, e.source_id, e.lot_id, e.note,
         greatest(e.quantity_delta, 0)::bigint,
         greatest(-e.quantity_delta, 0)::bigint,
         (v_open + sum(e.quantity_delta) over (order by e.created_at, e.id rows between unbounded preceding and current row))::bigint
    from public.stock_ledger e
   where e.organization_id = v_org and e.variant_id = p_variant_id
     and e.created_at >= v_start and e.created_at < v_end
     and (p_outlet_id is null or e.outlet_id = p_outlet_id)
  order by 1;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Inventory position per variant: on hand, retail value (memo, not an asset of the store), velocity class, cover,
--    oldest lot age and a restock suggestion. Thresholds are parameters with documented, adjustable defaults.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_inventory_position(
  p_as_of date default null,
  p_outlet_id uuid default null,
  p_window_days integer default 30,
  p_target_cover_days integer default 14,
  p_fast_sell_through_pct numeric default 50,
  p_slow_sell_through_pct numeric default 20
)
returns table (
  outlet_id uuid,
  variant_id uuid,
  sku text,
  product_name text,
  variant_name text,
  category text,
  brand_id uuid,
  brand_name text,
  is_active boolean,
  on_hand_units bigint,
  retail_value numeric,
  units_sold_window bigint,
  avg_daily_units numeric,
  sell_through_pct numeric,
  stock_cover_days numeric,
  oldest_lot_age_days integer,
  last_sale_at timestamptz,
  movement_class text,
  suggested_reorder_units bigint
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_asof date := coalesce(p_as_of, (now() at time zone 'Asia/Jakarta')::date);
  v_cut timestamptz;
  v_wstart timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.read') then
    raise exception 'Inventory analytics requires the inventory.read permission' using errcode = '42501';
  end if;
  if v_asof > v_today or v_asof < date '2020-01-01' then
    raise exception 'As-of date is out of range' using errcode = '22023';
  end if;
  if p_window_days is null or p_window_days not between 1 and 365
     or p_target_cover_days is null or p_target_cover_days not between 1 and 365 then
    raise exception 'Window and target cover must be between 1 and 365 days' using errcode = '22023';
  end if;
  if p_fast_sell_through_pct is null or p_slow_sell_through_pct is null
     or p_slow_sell_through_pct < 0 or p_fast_sell_through_pct > 100
     or p_slow_sell_through_pct > p_fast_sell_through_pct then
    raise exception 'Sell-through thresholds must satisfy 0 <= slow <= fast <= 100' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_cut := (v_asof + 1)::timestamp at time zone 'Asia/Jakarta';
  v_wstart := (v_asof - (p_window_days - 1))::timestamp at time zone 'Asia/Jakarta';

  return query
  with bal as (
    select sl.outlet_id as oid, sl.variant_id as vid,
           sum(sl.quantity_delta)::bigint as on_hand,
           coalesce(sum(sl.quantity_delta) filter (where sl.created_at < v_wstart), 0)::bigint as opening_qty,
           coalesce(sum(sl.quantity_delta) filter (where sl.movement_type = 'accepted_receipt' and sl.created_at >= v_wstart), 0)::bigint as recv_qty,
           coalesce(-sum(sl.quantity_delta) filter (where sl.movement_type = 'sale' and sl.created_at >= v_wstart), 0)::bigint as sold_qty,
           max(sl.created_at) filter (where sl.movement_type = 'sale') as last_sale
      from public.stock_ledger sl
     where sl.organization_id = v_org
       and sl.created_at < v_cut
       and (p_outlet_id is null or sl.outlet_id = p_outlet_id)
     group by sl.outlet_id, sl.variant_id
  ), lots as (
    select l.outlet_id as oid, l.variant_id as vid, min(l.accepted_at) as oldest_at
      from public.inventory_lots l
      join lateral (
        select coalesce(sum(x.quantity_delta), 0)::bigint as rem
          from public.stock_ledger x
         where x.organization_id = l.organization_id and x.lot_id = l.id and x.created_at < v_cut
      ) r on r.rem > 0
     where l.organization_id = v_org and l.accepted_at < v_cut
       and (p_outlet_id is null or l.outlet_id = p_outlet_id)
     group by l.outlet_id, l.variant_id
  ), price as (
    select distinct on (pp.variant_id) pp.variant_id as vid, pp.selling_price
      from public.product_prices pp
     where pp.organization_id = v_org and pp.effective_from < v_cut
     order by pp.variant_id, pp.effective_from desc, pp.created_at desc
  ), calc as (
    select bal.oid, bal.vid, bal.on_hand, bal.opening_qty, bal.recv_qty, bal.sold_qty, bal.last_sale,
           lots.oldest_at, coalesce(price.selling_price, 0) as unit_price,
           case when bal.opening_qty + bal.recv_qty > 0
                then round(bal.sold_qty * 100.0 / (bal.opening_qty + bal.recv_qty), 2) end as st_pct
      from bal
      left join lots on lots.oid = bal.oid and lots.vid = bal.vid
      left join price on price.vid = bal.vid
     where bal.on_hand <> 0 or bal.sold_qty > 0
  )
  select calc.oid, calc.vid, v.sku, p.product_name, v.variant_name, p.category,
         p.brand_id, br.name, v.is_active,
         calc.on_hand,
         (calc.unit_price * greatest(calc.on_hand, 0))::numeric,
         calc.sold_qty,
         round(calc.sold_qty::numeric / p_window_days, 4),
         calc.st_pct,
         case when calc.sold_qty > 0
              then round(greatest(calc.on_hand, 0)::numeric / (calc.sold_qty::numeric / p_window_days), 1) end,
         case when calc.oldest_at is not null
              then (v_asof - (calc.oldest_at at time zone 'Asia/Jakarta')::date)::integer end,
         calc.last_sale,
         case
           when calc.on_hand < 0 then 'anomaly'
           when calc.on_hand > 0 and calc.sold_qty = 0 then 'dead'
           when calc.st_pct is not null and calc.st_pct >= p_fast_sell_through_pct then 'fast'
           when calc.on_hand > 0 and calc.st_pct is not null and calc.st_pct < p_slow_sell_through_pct then 'slow'
           else 'normal'
         end::text,
         case when calc.sold_qty > 0 and v.is_active is not false
              then greatest(0, ceil(calc.sold_qty::numeric / p_window_days * p_target_cover_days) - greatest(calc.on_hand, 0))::bigint
              else 0::bigint end
    from calc
    left join public.product_variants v on v.organization_id = v_org and v.id = calc.vid
    left join public.products p on p.organization_id = v_org and p.id = v.product_id
    left join public.brands br on br.organization_id = v_org and br.id = p.brand_id
   order by p.product_name, v.variant_name, calc.oid;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Inventory aging by lot: age since acceptance, five fixed buckets, units still on hand, memo retail value and the
--    units already past their consignment expiry (same meaning as consignment_expiry_alerts: expires_at <= now, and for a
--    past as-of day <= the end of that day). Every lot expires exactly 30 days after acceptance (table check), so the
--    "> 30 hari" bucket holds expired stock. Buckets with no stock are returned as zeros.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_inventory_aging(
  p_as_of date default null,
  p_outlet_id uuid default null
)
returns table (
  bucket_order integer,
  age_bucket text,
  lots bigint,
  units bigint,
  retail_value numeric,
  expired_units bigint
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  v_asof date := coalesce(p_as_of, (now() at time zone 'Asia/Jakarta')::date);
  v_cut timestamptz;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.read') then
    raise exception 'Inventory analytics requires the inventory.read permission' using errcode = '42501';
  end if;
  if v_asof > v_today or v_asof < date '2020-01-01' then
    raise exception 'As-of date is out of range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_cut := (v_asof + 1)::timestamp at time zone 'Asia/Jakarta';

  return query
  with lot_rem as (
    select l.id as lot_id, l.variant_id as vid, l.accepted_at, l.expires_at, r.rem
      from public.inventory_lots l
      join lateral (
        select coalesce(sum(x.quantity_delta), 0)::bigint as rem
          from public.stock_ledger x
         where x.organization_id = l.organization_id and x.lot_id = l.id and x.created_at < v_cut
      ) r on r.rem > 0
     where l.organization_id = v_org and l.accepted_at < v_cut
       and (p_outlet_id is null or l.outlet_id = p_outlet_id)
  ), price as (
    select distinct on (pp.variant_id) pp.variant_id as vid, pp.selling_price
      from public.product_prices pp
     where pp.organization_id = v_org and pp.effective_from < v_cut
     order by pp.variant_id, pp.effective_from desc, pp.created_at desc
  ), aged as (
    select lot_rem.lot_id, lot_rem.rem, lot_rem.expires_at,
           (v_asof - (lot_rem.accepted_at at time zone 'Asia/Jakarta')::date) as age_days,
           coalesce(price.selling_price, 0) * lot_rem.rem as value
      from lot_rem left join price on price.vid = lot_rem.vid
  ), buckets (ord, label, lo, hi) as (
    values (1, '0-7 hari', 0, 7), (2, '8-14 hari', 8, 14), (3, '15-21 hari', 15, 21),
           (4, '22-30 hari', 22, 30), (5, '> 30 hari', 31, null::integer)
  )
  select bk.ord::integer, bk.label::text,
         count(aged.lot_id)::bigint,
         coalesce(sum(aged.rem), 0)::bigint,
         coalesce(sum(aged.value), 0)::numeric,
         coalesce(sum(aged.rem) filter (where aged.expires_at <= least(v_cut, now())), 0)::bigint
    from buckets bk
    left join aged on aged.age_days >= bk.lo and (bk.hi is null or aged.age_days <= bk.hi)
   group by bk.ord, bk.label
   order by bk.ord;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Inventory KPIs for a period, unit basis (no cost assumption): sell-through, turnover, stock cover, days of
--    inventory and shrinkage. Cost-based turnover, DIO and GMROI are intentionally NOT computed here.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_inventory_kpis(
  p_from date,
  p_to date,
  p_outlet_id uuid default null
)
returns table (
  period_days integer,
  opening_units bigint,
  closing_units bigint,
  received_units bigint,
  units_sold bigint,
  damaged_units bigint,
  lost_units bigint,
  stocktake_shortage_units bigint,
  stocktake_surplus_units bigint,
  shrinkage_units bigint,
  shrinkage_rate_pct numeric,
  sell_through_pct numeric,
  avg_on_hand_units numeric,
  unit_turnover numeric,
  stock_cover_days numeric,
  days_of_inventory numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_start timestamptz;
  v_end timestamptz;
  v_days integer;
  v_open bigint;
  v_close bigint;
  v_recv bigint;
  v_sold bigint;
  v_dmg bigint;
  v_loss bigint;
  v_short bigint;
  v_surplus bigint;
  v_shrink bigint;
  v_avg numeric;
begin
  if auth.uid() is null or v_org is null or not public.has_permission('inventory.read') then
    raise exception 'Inventory analytics requires the inventory.read permission' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if p_outlet_id is not null
     and not exists (select 1 from public.outlets o where o.id = p_outlet_id and o.organization_id = v_org) then
    raise exception 'Outlet not found' using errcode = 'P0002';
  end if;
  v_start := p_from::timestamp at time zone 'Asia/Jakarta';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Jakarta';
  v_days := (p_to - p_from) + 1;

  select coalesce(sum(sl.quantity_delta) filter (where sl.created_at < v_start), 0)::bigint,
         coalesce(sum(sl.quantity_delta), 0)::bigint,
         coalesce(sum(sl.quantity_delta) filter (where sl.movement_type = 'accepted_receipt' and sl.created_at >= v_start), 0)::bigint,
         coalesce(-sum(sl.quantity_delta) filter (where sl.movement_type = 'sale' and sl.created_at >= v_start), 0)::bigint,
         coalesce(-sum(sl.quantity_delta) filter (where sl.movement_type = 'damage' and sl.created_at >= v_start), 0)::bigint,
         coalesce(-sum(sl.quantity_delta) filter (where sl.movement_type = 'loss' and sl.created_at >= v_start), 0)::bigint,
         coalesce(-sum(sl.quantity_delta) filter (where sl.movement_type = 'stocktake_adjustment' and sl.quantity_delta < 0 and sl.created_at >= v_start), 0)::bigint,
         coalesce(sum(sl.quantity_delta) filter (where sl.movement_type = 'stocktake_adjustment' and sl.quantity_delta > 0 and sl.created_at >= v_start), 0)::bigint
    into v_open, v_close, v_recv, v_sold, v_dmg, v_loss, v_short, v_surplus
    from public.stock_ledger sl
   where sl.organization_id = v_org
     and sl.created_at < v_end
     and (p_outlet_id is null or sl.outlet_id = p_outlet_id);

  v_shrink := v_dmg + v_loss + v_short;
  v_avg := (v_open + v_close) / 2.0;

  return query
  select v_days,
         v_open, v_close, v_recv, v_sold, v_dmg, v_loss, v_short, v_surplus, v_shrink,
         case when v_open + v_recv > 0 then round(v_shrink * 100.0 / (v_open + v_recv), 2) end,
         case when v_open + v_recv > 0 then round(v_sold * 100.0 / (v_open + v_recv), 2) end,
         round(v_avg, 2),
         case when v_avg > 0 then round(v_sold / v_avg, 4) end,
         case when v_sold > 0 then round(greatest(v_close, 0)::numeric / (v_sold::numeric / v_days), 1) end,
         case when v_sold > 0 then round(v_days * v_avg / v_sold, 1) end;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Finance (owner only, same visibility as the journals): period profit & loss, cash flow by source, general ledger.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.analytics_profit_loss(
  p_from date,
  p_to date
)
returns table (
  account_code text,
  account_name text,
  account_type text,
  amount numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
begin
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Period profit and loss requires owner access' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;

  return query
  select a.account_code, a.account_name, a.account_type,
         sum(case when a.account_type = 'revenue' then l.credit - l.debit else l.debit - l.credit end)::numeric
    from public.journal_entries j
    join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
    join public.finance_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
   where j.organization_id = v_org
     and j.status = 'posted'
     and j.journal_date between p_from and p_to
     and a.account_type in ('revenue', 'expense')
   group by a.account_code, a.account_name, a.account_type
   order by a.account_code;
end;
$$;

create or replace function public.analytics_cash_flow(
  p_from date,
  p_to date
)
returns table (
  section text,
  source_type text,
  cash_in numeric,
  cash_out numeric,
  net_movement numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_open numeric;
  v_net numeric;
begin
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'Cash flow analysis requires owner access' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;

  -- Cash and cash-clearing accounts: 1010 cash, 1020 EDC, 1030 QRIS, 1040 bank transfer, 1050 e-wallet / VA.
  select coalesce(sum(l.debit - l.credit), 0)
    into v_open
    from public.journal_entries j
    join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
    join public.finance_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
   where j.organization_id = v_org and j.status = 'posted' and j.journal_date < p_from
     and a.account_code in ('1010', '1020', '1030', '1040', '1050');

  select coalesce(sum(l.debit - l.credit), 0)
    into v_net
    from public.journal_entries j
    join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
    join public.finance_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
   where j.organization_id = v_org and j.status = 'posted' and j.journal_date between p_from and p_to
     and a.account_code in ('1010', '1020', '1030', '1040', '1050');

  return query
  select 'opening'::text, null::text, null::numeric, null::numeric, v_open
  union all
  select 'movement'::text, m.source_type, m.cash_in, m.cash_out, m.cash_in - m.cash_out
    from (
      select j.source_type as source_type,
             coalesce(sum(l.debit), 0) as cash_in,
             coalesce(sum(l.credit), 0) as cash_out
        from public.journal_entries j
        join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
        join public.finance_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
       where j.organization_id = v_org and j.status = 'posted' and j.journal_date between p_from and p_to
         and a.account_code in ('1010', '1020', '1030', '1040', '1050')
       group by j.source_type
    ) m
  union all
  select 'closing'::text, null::text, null::numeric, null::numeric, v_open + v_net
  order by 1 desc, 2;
end;
$$;

create or replace function public.accounting_general_ledger(
  p_account_code text,
  p_from date,
  p_to date
)
returns table (
  line_no integer,
  journal_date date,
  journal_number text,
  source_type text,
  description text,
  debit numeric,
  credit numeric,
  balance numeric
)
language plpgsql
stable
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_org uuid := public.current_user_org_id();
  v_account public.finance_accounts%rowtype;
  v_open numeric;
begin
  if auth.uid() is null or v_org is null or not public.is_owner() then
    raise exception 'General ledger requires owner access' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  select * into v_account
    from public.finance_accounts a
   where a.organization_id = v_org and a.account_code = p_account_code;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  select coalesce(sum(case when v_account.normal_balance = 'debit' then l.debit - l.credit else l.credit - l.debit end), 0)
    into v_open
    from public.journal_entries j
    join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
   where j.organization_id = v_org and j.status = 'posted' and j.journal_date < p_from
     and l.account_id = v_account.id;

  return query
  select 0, p_from, null::text, null::text, 'Saldo awal'::text, null::numeric, null::numeric, v_open
  union all
  select (row_number() over (order by e.journal_date, e.created_at, e.journal_number, e.line_number))::integer,
         e.journal_date, e.journal_number, e.source_type, coalesce(nullif(e.line_description, ''), e.entry_description),
         e.debit, e.credit,
         v_open + sum(case when v_account.normal_balance = 'debit' then e.debit - e.credit else e.credit - e.debit end)
                  over (order by e.journal_date, e.created_at, e.journal_number, e.line_number
                        rows between unbounded preceding and current row)
    from (
      select j.journal_date, j.created_at, j.journal_number, j.source_type,
             j.description as entry_description, l.description as line_description,
             l.line_number, l.debit, l.credit
        from public.journal_entries j
        join public.journal_lines l on l.organization_id = j.organization_id and l.journal_id = j.id
       where j.organization_id = v_org and j.status = 'posted'
         and j.journal_date between p_from and p_to
         and l.account_id = v_account.id
    ) e
  order by 1;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Privileges: no anonymous or public execution; signed-in users only (each function enforces its own permission).
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.analytics_sales_summary(date, date, uuid) from public, anon;
revoke all on function public.analytics_sales_trend(date, date, text, uuid) from public, anon;
revoke all on function public.analytics_brand_performance(date, date, uuid) from public, anon;
revoke all on function public.analytics_category_performance(date, date, uuid) from public, anon;
revoke all on function public.analytics_outlet_performance(date, date) from public, anon;
revoke all on function public.analytics_stock_card(uuid, date, date, uuid) from public, anon;
revoke all on function public.analytics_inventory_position(date, uuid, integer, integer, numeric, numeric) from public, anon;
revoke all on function public.analytics_inventory_aging(date, uuid) from public, anon;
revoke all on function public.analytics_inventory_kpis(date, date, uuid) from public, anon;
revoke all on function public.analytics_profit_loss(date, date) from public, anon;
revoke all on function public.analytics_cash_flow(date, date) from public, anon;
revoke all on function public.accounting_general_ledger(text, date, date) from public, anon;

grant execute on function public.analytics_sales_summary(date, date, uuid) to authenticated;
grant execute on function public.analytics_sales_trend(date, date, text, uuid) to authenticated;
grant execute on function public.analytics_brand_performance(date, date, uuid) to authenticated;
grant execute on function public.analytics_category_performance(date, date, uuid) to authenticated;
grant execute on function public.analytics_outlet_performance(date, date) to authenticated;
grant execute on function public.analytics_stock_card(uuid, date, date, uuid) to authenticated;
grant execute on function public.analytics_inventory_position(date, uuid, integer, integer, numeric, numeric) to authenticated;
grant execute on function public.analytics_inventory_aging(date, uuid) to authenticated;
grant execute on function public.analytics_inventory_kpis(date, date, uuid) to authenticated;
grant execute on function public.analytics_profit_loss(date, date) to authenticated;
grant execute on function public.analytics_cash_flow(date, date) to authenticated;
grant execute on function public.accounting_general_ledger(text, date, date) to authenticated;
