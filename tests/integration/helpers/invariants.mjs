// Cross-table consistency checks ("data reconciliation") that must hold after ANY sequence of POS/CORE operations.
// They read as the database superuser so they see every row, and they return a list of human-readable violations
// (empty list = consistent) instead of throwing, so a test can print all of them at once.

const EPSILON = '0.01';

/** Verified-tender formula shared with finalize_paid_sale / record_sale_payment / sale_verified_tender_totals. */
const VERIFIED_PAYMENT_SUM = `
  coalesce((select sum(case
                 when sp.status = 'paid' and sp.verified_at is not null then sp.amount
                 when sp.status = 'unknown' and r.resolution_status = 'paid' then sp.amount
                 else 0 end)
              from public.sale_payments sp
              left join public.sale_payment_reconciliations r on r.organization_id = sp.organization_id and r.payment_id = sp.id
             where sp.sale_id = s.id), 0)`;

const CHECKS = [
  {
    name: 'every journal entry balances and matches its lines',
    sql: `select j.id::text as ref, j.journal_number as detail
            from public.journal_entries j
           where j.total_debit <> j.total_credit
              or j.total_debit <> coalesce((select sum(l.debit) from public.journal_lines l where l.journal_id = j.id), 0)
              or j.total_credit <> coalesce((select sum(l.credit) from public.journal_lines l where l.journal_id = j.id), 0)`
  },
  {
    name: 'every paid sale has exactly one posted sale journal equal to amount_due',
    sql: `select s.id::text as ref, s.transaction_number || ' journals=' || (select count(*) from public.journal_entries j where j.source_type = 'sale' and j.source_id = s.id) as detail
            from public.sales s
           where s.status = 'paid'
             and (select count(*) from public.journal_entries j where j.source_type = 'sale' and j.source_id = s.id and j.status = 'posted') <> 1
              or s.status = 'paid'
             and (select coalesce(sum(j.total_debit), 0) from public.journal_entries j where j.source_type = 'sale' and j.source_id = s.id) <> s.amount_due`
  },
  {
    name: 'no unpaid/cancelled sale has a journal or stock movement',
    sql: `select s.id::text as ref, s.transaction_number || ' status=' || s.status as detail
            from public.sales s
           where s.status <> 'paid'
             and (exists (select 1 from public.journal_entries j where j.source_type = 'sale' and j.source_id = s.id)
               or exists (select 1 from public.stock_ledger sl where sl.source_type = 'sale' and sl.source_id = s.id::text))`
  },
  {
    name: 'verified payments of a paid sale equal amount_due exactly (no overpay, no underpay)',
    sql: `select s.id::text as ref, s.transaction_number || ' verified=' || (${VERIFIED_PAYMENT_SUM}) || ' due=' || s.amount_due as detail
            from public.sales s
           where s.status = 'paid' and (${VERIFIED_PAYMENT_SUM}) <> s.amount_due`
  },
  {
    name: 'stock deducted for a paid sale equals the quantity sold, once per variant (no double deduction)',
    sql: `select s.id::text as ref, s.transaction_number || ' variant=' || l.variant_id || ' sold=' || l.quantity || ' deducted=' || coalesce(-(select sum(sl.quantity_delta) from public.stock_ledger sl where sl.source_type = 'sale' and sl.source_id = s.id::text and sl.variant_id = l.variant_id), 0) as detail
            from public.sales s join public.sale_lines l on l.sale_id = s.id
           where s.status = 'paid'
             and l.quantity <> coalesce(-(select sum(sl.quantity_delta) from public.stock_ledger sl where sl.source_type = 'sale' and sl.source_id = s.id::text and sl.variant_id = l.variant_id), 0)`
  },
  {
    name: 'no stock lot is oversold (remaining quantity never negative)',
    sql: `select l.id::text as ref, 'remaining=' || coalesce(sum(sl.quantity_delta), 0) as detail
            from public.inventory_lots l left join public.stock_ledger sl on sl.lot_id = l.id
           group by l.id having coalesce(sum(sl.quantity_delta), 0) < 0`
  },
  {
    name: 'sellable balance equals the ledger for every unexpired lot',
    sql: `select b.variant_id::text as ref, 'view=' || b.available_qty || ' ledger=' || x.ledger as detail
            from public.sellable_inventory_balances b
            join lateral (select coalesce(sum(sl.quantity_delta), 0) as ledger
                            from public.inventory_lots l join public.stock_ledger sl on sl.lot_id = l.id and sl.organization_id = l.organization_id
                           where l.organization_id = b.organization_id and l.outlet_id = b.outlet_id and l.variant_id = b.variant_id
                             and l.expires_at > now() and sl.quantity_delta is not null) x on true
           where b.available_qty <> x.ledger`
  },
  {
    name: 'the 85:15 split holds on every sale and line (brand + store = customer amount)',
    sql: `select s.id::text as ref, s.transaction_number as detail
            from public.sales s
           where abs((s.brand_payable + s.store_share) - s.amount_due) > ${EPSILON}
              or abs((select coalesce(sum(l.customer_line_amount), 0) from public.sale_lines l where l.sale_id = s.id) - s.amount_due) > ${EPSILON}`
  },
  {
    name: 'internal allocation of the store share sums to the store share',
    sql: `select s.id::text as ref, s.transaction_number as detail
            from public.sales s
           where s.rule_snapshot ? 'internal_allocation'
             and abs((select sum(value::numeric) from jsonb_each_text(s.rule_snapshot->'internal_allocation') where key not in ('is_cash_expense')) - s.store_share) > ${EPSILON}`
  },
  {
    name: 'no duplicate transaction numbers, client transaction ids or idempotency keys',
    sql: `select 'sales' as ref, 'duplicate identity' as detail
            where exists (select 1 from public.sales group by organization_id, transaction_number having count(*) > 1)
               or exists (select 1 from public.sales group by organization_id, client_transaction_id having count(*) > 1)
               or exists (select 1 from public.sales group by organization_id, idempotency_key having count(*) > 1)`
  }
];

/** Runs every consistency check; returns [{check, ref, detail}] for each violation. */
export async function ledgerViolations(db) {
  const violations = [];
  for (const check of CHECKS) {
    let rows;
    try {
      rows = await db.sql(check.sql);
    } catch (error) {
      violations.push({ check: check.name, ref: 'query-error', detail: error.message });
      continue;
    }
    for (const row of rows) violations.push({ check: check.name, ref: row.ref, detail: row.detail });
  }
  return violations;
}

export function formatViolations(violations) {
  return violations.map((v) => `- ${v.check}: ${v.ref} (${v.detail})`).join('\n');
}
