// Read-only inventory and business-intelligence layer (migration 20261221090000). Every expected number below is
// derived in JavaScript from the sales the test itself created, never copied from the SQL under test, and the
// figures are cross-checked against independent superuser queries of the ledger and the journals.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBrand,
  createProduct,
  createTestDatabase,
  newAttempt,
  openShift,
  posCalls,
  receiveStock,
  seedSellableCatalog,
  seedStore
} from './helpers/index.mjs';

const num = (value) => (value === null || value === undefined ? value : Number(value));
const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekStart = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
const nextMonth = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 1);
  return d.toISOString().slice(0, 10);
};

const PRICE = { hm: 85000, hl: 95000, pm: 125000, topi: 50000 };
const RECEIVED = { hm: 20, hl: 20, pm: 20, topi: 10 };
// day = offset from today (Jakarta). Creation order is the ledger order.
const SALES = [
  { key: 'S1', day: 0, time: '10:00:00', lines: [{ v: 'hm', quantity: 3 }, { v: 'hl', quantity: 1 }] },
  { key: 'S2', day: -2, time: '09:00:00', lines: [{ v: 'hl', quantity: 1, discount: 10000 }] },
  { key: 'S3', day: 0, time: '15:00:00', lines: [{ v: 'topi', quantity: 4 }] },
  { key: 'S4', day: -1, time: '11:00:00', lines: [{ v: 'hm', quantity: 2 }, { v: 'topi', quantity: 3 }] }
];
const BRAND_OF = { hm: 'TST', hl: 'TST', pm: 'TST', topi: 'BRB' };
// Checkouts that carry a paid_at INSIDE the period but are not (or no longer) a completed sale. The status filter, not the
// date filter, has to keep them out of every figure. Nothing in the schema sets these states yet (the POS contract
// reserves them), so the fixture forces them with direct updates.
const NOT_COMPLETED = [
  { key: 'REVERSED', status: 'reversed', paymentState: 'reversed' },
  { key: 'REVERSAL_PENDING', status: 'reversal_pending', paymentState: 'paid' },
  { key: 'REFUND_PENDING', status: 'paid', paymentState: 'refund_pending' }
];

/** Business rule, restated: store share = 15% of the ORIGINAL price, the brand bears the discount. */
const lineModel = (line) => {
  const gross = PRICE[line.v] * line.quantity;
  const discount = line.discount ?? 0;
  const customer = gross - discount;
  const store = gross * 0.15;
  return { v: line.v, units: line.quantity, gross, discount, customer, store, brand: customer - store };
};
const saleModel = (sale) => {
  const lines = sale.lines.map(lineModel);
  const add = (field) => lines.reduce((sum, line) => sum + line[field], 0);
  return { ...sale, modelLines: lines, units: add('units'), gross: add('gross'), discount: add('discount'), omzet: add('customer'), store: add('store'), brand: add('brand') };
};
const MODEL = SALES.map(saleModel);
const totals = (sales) => ({
  transactions: sales.length,
  units: sales.reduce((s, x) => s + x.units, 0),
  gross: sales.reduce((s, x) => s + x.gross, 0),
  discount: sales.reduce((s, x) => s + x.discount, 0),
  omzet: sales.reduce((s, x) => s + x.omzet, 0),
  brand: sales.reduce((s, x) => s + x.brand, 0),
  store: sales.reduce((s, x) => s + x.store, 0)
});
const omzetOf = (v) => MODEL.reduce((sum, sale) => sum + sale.modelLines.filter((l) => l.v === v).reduce((s, l) => s + l.customer, 0), 0);
const soldUnits = (v) => MODEL.reduce((sum, sale) => sum + sale.modelLines.filter((l) => l.v === v).reduce((s, l) => s + l.units, 0), 0);

describe('analytics layer (read-only BI and inventory functions)', () => {
  let db;
  let store;
  let owner;
  let admin;
  let staff;
  let cashier;
  let anon;
  let today;
  let variants; // { hm, hl, pm, topi } -> variant id
  let sessionId;
  const saleIds = {}; // S1..S4 and OPEN (an unpaid draft) -> sale id

  const range = (fromOffset, toOffset = 0) => ({ p_from: addDays(today, fromOffset), p_to: addDays(today, toOffset) });
  const withTriggersOff = async (table, fn) => {
    await db.sql(`alter table ${table} disable trigger user`);
    try {
      return await fn();
    } finally {
      await db.sql(`alter table ${table} enable trigger user`);
    }
  };

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: RECEIVED.hm });
    const find = (name) => store.variants.find((variant) => variant.name === name).id;
    const brandB = await createBrand(db, store, { code: 'BRB', name: 'Brand B' });
    const topi = await createProduct(db, store, { name: 'Topi Uji', category: 'Accessories', variants: [{ name: 'Hitam', price: PRICE.topi }], brandId: brandB.id });
    await receiveStock(db, store, [{ variantId: topi.variants[0].id, qty: RECEIVED.topi }], { brandId: brandB.id });
    variants = { hm: find('Hitam M'), hl: find('Hitam L'), pm: find('Putih M'), topi: topi.variants[0].id };

    owner = db.as(store.users.owner);
    admin = db.as(store.users.admin);
    staff = db.as(store.users.staff);
    cashier = db.as(store.users.cashier);
    anon = db.as(null);
    sessionId = await openShift(db, store);
    today = String(await db.scalar(`select (now() at time zone 'Asia/Jakarta')::date::text`));

    const discountEvidence = `${store.org}/discount/REF-DISC-001.jpg`;
    await db.sql(`insert into storage.objects(bucket_id, name) values ('financial-evidence', $1)`, [discountEvidence]);
    const approvalId = await owner.rpc('create_brand_discount_approval', {
      p_variant_id: variants.hl,
      p_approved_discount: 10000,
      p_valid_from: new Date(Date.now() - 3600_000).toISOString(),
      p_valid_until: new Date(Date.now() + 86400_000).toISOString(),
      p_approval_reference: 'REF-DISC-001',
      p_evidence_path: discountEvidence,
      p_approved_by_brand_name: 'Brand Uji'
    });

    const draftLines = (lines, approval = null) =>
      lines.map((line) => ({
        variant_id: variants[line.v],
        quantity: line.quantity,
        discount_amount: line.discount ?? 0,
        discount_approval_id: line.discount ? approval : null
      }));

    for (const sale of MODEL) {
      const attempt = newAttempt();
      const draft = await cashier.rpc('create_sale_draft_pos', {
        p_outlet_id: store.outlet.id,
        p_client_transaction_id: attempt.clientTransactionId,
        p_idempotency_key: attempt.draftKey,
        p_lines: draftLines(sale.lines, approvalId),
        p_cashier_session_id: sessionId
      });
      assert.equal(num(draft.amount_due), sale.omzet, `${sale.key}: server amount due`);
      saleIds[sale.key] = draft.sale_id;
      await posCalls.cash(cashier, draft.sale_id, num(draft.amount_due), attempt);
      await posCalls.finalize(cashier, draft.sale_id);
      // Move the sale onto its planned business day (journals keep today's date; sales analytics use paid_at).
      await db.sql(`update public.sales set paid_at = (($2::date + $3::time) at time zone 'Asia/Jakarta') where id = $1`, [
        draft.sale_id,
        addDays(today, sale.day),
        sale.time
      ]);
    }

    // An open, unpaid checkout (the cashier is still in front of the customer). It must never count anywhere.
    const openAttempt = newAttempt();
    const openDraft = await cashier.rpc('create_sale_draft_pos', {
      p_outlet_id: store.outlet.id,
      p_client_transaction_id: openAttempt.clientTransactionId,
      p_idempotency_key: openAttempt.draftKey,
      p_lines: draftLines([{ v: 'pm', quantity: 1 }]),
      p_cashier_session_id: sessionId
    });
    saleIds.OPEN = openDraft.sale_id;

    for (const item of NOT_COMPLETED) {
      const attempt = newAttempt();
      const draft = await cashier.rpc('create_sale_draft_pos', {
        p_outlet_id: store.outlet.id,
        p_client_transaction_id: attempt.clientTransactionId,
        p_idempotency_key: attempt.draftKey,
        p_lines: draftLines([{ v: 'pm', quantity: 2 }, { v: 'topi', quantity: 1 }]),
        p_cashier_session_id: sessionId
      });
      await db.sql(
        `update public.sales
            set status = $2, payment_state = $3, paid_at = (($4::date + time '12:00') at time zone 'Asia/Jakarta')
          where id = $1`,
        [draft.sale_id, item.status, item.paymentState, today]
      );
      saleIds[item.key] = draft.sale_id;
    }
  });

  after(async () => {
    await db?.dispose();
  });

  describe('catalogue of functions', () => {
    test('twelve functions: STABLE, SECURITY INVOKER, fixed search_path, no anon execute, authenticated execute', async () => {
      const fns = await db.sql(
        `select proname, provolatile, prosecdef, proconfig,
                has_function_privilege('anon', oid, 'EXECUTE') as anon_x,
                has_function_privilege('authenticated', oid, 'EXECUTE') as auth_x,
                has_function_privilege('public', oid, 'EXECUTE') as public_x
           from pg_proc
          where pronamespace = 'public'::regnamespace and proname ~ '^(analytics_|accounting_general_ledger$)'
          order by proname`
      );
      assert.equal(fns.length, 12);
      for (const fn of fns) {
        assert.equal(fn.provolatile, 's', `${fn.proname} must be STABLE`);
        assert.equal(fn.prosecdef, false, `${fn.proname} must be SECURITY INVOKER`);
        assert.ok((fn.proconfig ?? []).some((entry) => entry.startsWith('search_path=')), `${fn.proname} must pin search_path`);
        assert.equal(fn.anon_x, false, `${fn.proname} must not be executable by anon`);
        assert.equal(fn.public_x, false, `${fn.proname} must not be executable by PUBLIC`);
        assert.equal(fn.auth_x, true, `${fn.proname} must be executable by authenticated`);
      }
    });

    test('the screen has a label for every stock movement type and journal source type the schema allows, and for every class the database returns', async () => {
      const labels = await import('../../src/features/analytics/analyticsLogic.mjs');
      const allowed = async (constraint) => {
        const rows = await db.sql(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = $1`, [constraint]);
        assert.equal(rows.length, 1, `${constraint} exists`);
        return [...rows[0].def.matchAll(/'([a-z_]+)'::text/g)].map((match) => match[1]);
      };
      const movementTypes = await allowed('stock_ledger_movement_type_check');
      const sources = await allowed('journal_entries_source_type_check');
      assert.ok(movementTypes.length >= 9 && sources.length >= 9, 'the constraint lists were really parsed');
      for (const type of [...movementTypes, 'opening_balance']) assert.ok(type in labels.MOVEMENT_TYPE_LABELS, `movement type ${type} has a label`);
      for (const source of sources) assert.ok(source in labels.JOURNAL_SOURCE_LABELS, `journal source ${source} has a label`);
      for (const type of movementTypes) assert.notEqual(labels.movementTypeLabel(type), type, `${type} is translated, not shown raw`);
      for (const source of sources) assert.notEqual(labels.journalSourceLabel(source), source);
      // Every class the position function can return has a label as well.
      const classes = new Set((await owner.rpc('analytics_inventory_position', {})).map((row) => row.movement_class));
      for (const cls of classes) assert.notEqual(labels.movementClassLabel(cls), 'Tidak diketahui', `class ${cls} has a label`);
      // The stock card's first row is the opening balance and carries the type the screen expects.
      const card = await owner.rpc('analytics_stock_card', { p_variant_id: variants.hm, p_from: addDays(today, -2), p_to: today });
      assert.equal(card[0].movement_type, 'opening_balance');
    });

    test('they run inside a READ ONLY transaction (they never write)', async () => {
      const rows = await owner.rows(`select * from public.analytics_sales_summary($1::date, $2::date)`, [addDays(today, -2), today], { readOnly: true });
      assert.equal(rows.length, 1);
      assert.equal(num(rows[0].transactions), MODEL.length);
    });
  });

  describe('sales analytics', () => {
    test('summary keeps gross sales value, discount, omzet, brand entitlement and store revenue apart', async () => {
      const [row] = await owner.rpc('analytics_sales_summary', range(-2));
      const t = totals(MODEL);
      assert.equal(num(row.transactions), t.transactions);
      assert.equal(num(row.units), t.units);
      assert.equal(num(row.gross_sales_value), t.gross);
      assert.equal(num(row.discount_total), t.discount);
      assert.equal(num(row.omzet), t.omzet);
      assert.equal(num(row.brand_entitlement), t.brand);
      assert.equal(num(row.store_revenue), t.store);
      // The four numbers are different and tie together: omzet = gross - discount = brand + store.
      assert.notEqual(num(row.omzet), num(row.gross_sales_value));
      assert.equal(num(row.omzet), num(row.gross_sales_value) - num(row.discount_total));
      assert.equal(num(row.omzet), num(row.brand_entitlement) + num(row.store_revenue));
      assert.equal(num(row.average_basket), round2(t.omzet / t.transactions));
      assert.equal(num(row.customer_refunds), 0);
      assert.equal(num(row.omzet_after_refunds), t.omzet);
    });

    test('the store share is 15 percent of the ORIGINAL price even on the discounted sale', async () => {
      const [row] = await owner.rpc('analytics_sales_summary', range(-2, -2));
      assert.equal(num(row.transactions), 1);
      assert.equal(num(row.gross_sales_value), 95000);
      assert.equal(num(row.discount_total), 10000);
      assert.equal(num(row.omzet), 85000);
      assert.equal(num(row.store_revenue), 14250);
      assert.equal(num(row.brand_entitlement), 70750);
    });

    test('a single day only counts that day, and an empty day is zeros with a null average', async () => {
      const [todayRow] = await owner.rpc('analytics_sales_summary', range(0, 0));
      const t = totals(MODEL.filter((sale) => sale.day === 0));
      assert.equal(num(todayRow.transactions), t.transactions);
      assert.equal(num(todayRow.omzet), t.omzet);
      const [empty] = await owner.rpc('analytics_sales_summary', range(1, 2));
      assert.equal(num(empty.transactions), 0);
      assert.equal(num(empty.units), 0);
      assert.equal(num(empty.omzet), 0);
      assert.equal(empty.average_basket, null);
    });

    test('daily trend fills empty days and reconciles with the summary', async () => {
      const rows = await owner.rpc('analytics_sales_trend', { ...range(-3), p_bucket: 'day' });
      assert.deepEqual(rows.map((row) => row.bucket_start), [-3, -2, -1, 0].map((offset) => addDays(today, offset)));
      for (const row of rows) {
        const day = MODEL.filter((sale) => addDays(today, sale.day) === row.bucket_start);
        const t = totals(day);
        assert.equal(num(row.transactions), t.transactions, row.bucket_start);
        assert.equal(num(row.units), t.units, row.bucket_start);
        assert.equal(num(row.omzet), t.omzet, row.bucket_start);
        assert.equal(num(row.store_revenue), t.store, row.bucket_start);
      }
      assert.equal(num(rows[0].omzet), 0, 'the day before the first sale is a zero, not a gap');
      const [summary] = await owner.rpc('analytics_sales_summary', range(-3));
      assert.equal(rows.reduce((sum, row) => sum + num(row.omzet), 0), num(summary.omzet));
    });

    test('weekly and monthly buckets start on Monday / the 1st and reconcile with the summary', async () => {
      const from = addDays(today, -3);
      const weekly = await owner.rpc('analytics_sales_trend', { ...range(-3), p_bucket: 'week' });
      const expectedWeeks = [];
      for (let s = weekStart(from); s <= today; s = addDays(s, 7)) expectedWeeks.push(s);
      assert.deepEqual(weekly.map((row) => row.bucket_start), expectedWeeks);
      const monthly = await owner.rpc('analytics_sales_trend', { ...range(-3), p_bucket: 'month' });
      const expectedMonths = [];
      for (let s = monthStart(from); s <= today; s = nextMonth(s)) expectedMonths.push(s);
      assert.deepEqual(monthly.map((row) => row.bucket_start), expectedMonths);
      const total = totals(MODEL).omzet;
      assert.equal(weekly.reduce((sum, row) => sum + num(row.omzet), 0), total);
      assert.equal(monthly.reduce((sum, row) => sum + num(row.omzet), 0), total);
    });

    test('brand performance reconciles with the summary and the shares add up to 100', async () => {
      const rows = await owner.rpc('analytics_brand_performance', range(-2));
      assert.equal(rows.length, 2);
      const total = totals(MODEL).omzet;
      for (const code of ['TST', 'BRB']) {
        const lines = MODEL.flatMap((sale) => sale.modelLines.filter((line) => BRAND_OF[line.v] === code).map((line) => ({ ...line, saleKey: sale.key })));
        const row = rows.find((candidate) => candidate.brand_name === (code === 'TST' ? 'Brand Uji' : 'Brand B'));
        assert.ok(row, `${code} row`);
        assert.equal(num(row.units), lines.reduce((s, l) => s + l.units, 0));
        assert.equal(num(row.transactions), new Set(lines.map((l) => l.saleKey)).size);
        assert.equal(num(row.gross_sales_value), lines.reduce((s, l) => s + l.gross, 0));
        assert.equal(num(row.discount_total), lines.reduce((s, l) => s + l.discount, 0));
        assert.equal(num(row.omzet), lines.reduce((s, l) => s + l.customer, 0));
        assert.equal(num(row.store_revenue), lines.reduce((s, l) => s + l.store, 0));
        assert.equal(num(row.brand_entitlement), lines.reduce((s, l) => s + l.brand, 0));
        assert.equal(num(row.omzet_share_pct), round2((num(row.omzet) * 100) / total));
      }
      assert.ok(rows[0].omzet >= rows[1].omzet, 'ordered by omzet descending');
      assert.equal(rows.reduce((sum, row) => sum + num(row.omzet), 0), total);
      assert.ok(Math.abs(rows.reduce((sum, row) => sum + num(row.omzet_share_pct), 0) - 100) < 0.02);
    });

    test('category performance and outlet performance reconcile with the summary', async () => {
      const categories = await owner.rpc('analytics_category_performance', range(-2));
      assert.deepEqual(categories.map((row) => row.category).sort(), ['Accessories', 'Apparel']);
      const apparel = categories.find((row) => row.category === 'Apparel');
      assert.equal(num(apparel.omzet), MODEL.flatMap((s) => s.modelLines).filter((l) => BRAND_OF[l.v] === 'TST').reduce((s, l) => s + l.customer, 0));
      const outlets = await owner.rpc('analytics_outlet_performance', range(-2));
      assert.equal(outlets.length, 1);
      assert.equal(outlets[0].outlet_name, store.outlet.name);
      assert.equal(num(outlets[0].omzet), totals(MODEL).omzet);
      assert.equal(num(outlets[0].units), totals(MODEL).units);
      assert.equal(num(outlets[0].average_basket), round2(totals(MODEL).omzet / MODEL.length));
      assert.equal(num(outlets[0].omzet_share_pct), 100);
      const [summary] = await owner.rpc('analytics_sales_summary', { ...range(-2), p_outlet_id: store.outlet.id });
      assert.equal(num(summary.omzet), totals(MODEL).omzet);
    });

    test('admin (sales.read) gets the same figures; whatever RLS hides from the catalogue degrades to NULL / "Tanpa kategori" without losing a row or an amount', async () => {
      const ownerBrands = await owner.rpc('analytics_brand_performance', range(-2));
      const adminBrands = await admin.rpc('analytics_brand_performance', range(-2));
      assert.equal(adminBrands.length, ownerBrands.length);
      assert.deepEqual(adminBrands.map((row) => num(row.omzet)).sort(), ownerBrands.map((row) => num(row.omzet)).sort());
      const ownerNames = new Set(ownerBrands.map((row) => row.brand_name));
      assert.ok(adminBrands.every((row) => row.brand_name === null || ownerNames.has(row.brand_name)), 'a name is either the real one or hidden, never wrong');
      const adminCategories = await admin.rpc('analytics_category_performance', range(-2));
      assert.equal(adminCategories.reduce((sum, row) => sum + num(row.omzet), 0), totals(MODEL).omzet);
      const ownerCategories = new Set((await owner.rpc('analytics_category_performance', range(-2))).map((row) => row.category));
      assert.ok(adminCategories.every((row) => row.category === 'Tanpa kategori' || ownerCategories.has(row.category)));
      const [ownerSummary] = await owner.rpc('analytics_sales_summary', range(-2));
      const [adminSummary] = await admin.rpc('analytics_sales_summary', range(-2));
      assert.deepEqual(adminSummary, ownerSummary);
    });

    test('roles without sales.read, and anonymous callers, are refused (fail closed)', async () => {
      for (const [label, session] of [['staff', staff], ['cashier', cashier]]) {
        for (const [name, args] of [
          ['analytics_sales_summary', range(-2)],
          ['analytics_sales_trend', { ...range(-2), p_bucket: 'day' }],
          ['analytics_brand_performance', range(-2)],
          ['analytics_category_performance', range(-2)],
          ['analytics_outlet_performance', range(-2)]
        ]) {
          const { error } = await session.tryRpc(name, args);
          assert.equal(error?.code, '42501', `${label} must not call ${name}`);
        }
      }
      const { error } = await anon.tryRpc('analytics_sales_summary', range(-2));
      assert.equal(error?.code, '42501', 'anon has no EXECUTE');
    });

    test('checkouts that are open, reversed, awaiting reversal or refund-pending never count in any sales figure, even with a paid_at inside the period', async () => {
      const open = await db.one(`select status, payment_state, amount_due from public.sales where id = $1`, [saleIds.OPEN]);
      assert.equal(open.status, 'pending_payment');
      assert.notEqual(open.payment_state, 'paid');
      const from = addDays(today, -2);
      for (const item of NOT_COMPLETED) {
        const row = await db.one(
          `select status, payment_state, (paid_at at time zone 'Asia/Jakarta')::date::text as paid_day, amount_due from public.sales where id = $1`,
          [saleIds[item.key]]
        );
        assert.equal(row.status, item.status);
        assert.equal(row.payment_state, item.paymentState);
        assert.ok(row.paid_day >= from && row.paid_day <= today, `${item.key} carries a paid_at inside the period, so only the status filter keeps it out`);
        assert.ok(num(row.amount_due) > 0, `${item.key} has a real amount that would show up if it were counted`);
      }
      const [row] = await owner.rpc('analytics_sales_summary', range(-2));
      assert.equal(num(row.transactions), MODEL.length, 'none of them is a transaction');
      assert.equal(num(row.units), totals(MODEL).units);
      assert.equal(num(row.omzet), totals(MODEL).omzet, 'none of them adds to omzet');
      assert.equal(num(row.store_revenue), totals(MODEL).store);
      const trend = await owner.rpc('analytics_sales_trend', { ...range(-2), p_bucket: 'day' });
      assert.equal(trend.reduce((sum, bucket) => sum + num(bucket.transactions), 0), MODEL.length);
      assert.equal(trend.reduce((sum, bucket) => sum + num(bucket.omzet), 0), totals(MODEL).omzet);
      const brands = await owner.rpc('analytics_brand_performance', range(-2));
      assert.equal(brands.reduce((sum, brand) => sum + num(brand.units), 0), totals(MODEL).units);
      const categories = await owner.rpc('analytics_category_performance', range(-2));
      assert.equal(categories.reduce((sum, category) => sum + num(category.omzet), 0), totals(MODEL).omzet);
      const outlets = await owner.rpc('analytics_outlet_performance', range(-2));
      assert.equal(outlets.reduce((sum, outlet) => sum + num(outlet.omzet), 0), totals(MODEL).omzet);
    });

    test('a product without a category is reported as "Tanpa kategori" (NULL, empty and blank all count), never lost', async () => {
      const productId = await db.scalar(`select product_id from public.product_variants where id = $1`, [variants.topi]);
      for (const blank of [null, '', '   ']) {
        await db.sql(`update public.products set category = $2 where id = $1`, [productId, blank]);
        try {
          const rows = await owner.rpc('analytics_category_performance', range(-2));
          const untagged = rows.find((row) => row.category === 'Tanpa kategori');
          assert.ok(untagged, `category ${JSON.stringify(blank)} must degrade to "Tanpa kategori"`);
          assert.equal(num(untagged.omzet), omzetOf('topi'));
          assert.equal(num(untagged.units), soldUnits('topi'));
          assert.equal(rows.reduce((sum, row) => sum + num(row.omzet), 0), totals(MODEL).omzet, 'no amount is lost');
        } finally {
          await db.sql(`update public.products set category = 'Accessories' where id = $1`, [productId]);
        }
      }
    });

    test('invalid arguments are rejected with 22023 / P0002', async () => {
      const cases = [
        ['analytics_sales_summary', { p_from: today, p_to: addDays(today, -1) }, '22023'],
        ['analytics_sales_summary', { p_from: addDays(today, -1200), p_to: today }, '22023'],
        ['analytics_sales_summary', { p_from: null, p_to: today }, '22023'],
        ['analytics_sales_summary', { ...range(-2), p_outlet_id: '00000000-0000-0000-0000-000000000000' }, 'P0002'],
        ['analytics_sales_trend', { ...range(-2), p_bucket: 'year' }, '22023'],
        ['analytics_sales_trend', { ...range(-2), p_bucket: null }, '22023']
      ];
      for (const [name, args, code] of cases) {
        const { error } = await owner.tryRpc(name, args);
        assert.equal(error?.code, code, `${name} ${JSON.stringify(args)}`);
      }
    });

    test('customer refunds sit beside omzet (by approval date); only approved refunds and exchanges count, omzet is never netted', async () => {
      const insertReturn = (number, status, resolution, amount, approvedOffset) =>
        db.sql(
          `insert into public.customer_returns(organization_id, outlet_id, sale_id, return_number, resolution, status, reason, refund_amount, requested_by, approved_by, approved_at)
           values ($1, $2, $3, $4, $5, $6, 'Barang tidak sesuai uji analitik', $7, $8, $8, (($9::date + time '12:00') at time zone 'Asia/Jakarta'))`,
          [store.org, store.outlet.id, saleIds.S4, number, resolution, status, amount, store.users.owner.id, addDays(today, approvedOffset)]
        );
      await insertReturn('RET-A1', 'refunded', 'refund', 20000, -1);
      await insertReturn('RET-A2', 'exchanged', 'exchange', 5000, 0);
      await insertReturn('RET-A3', 'approved_pending_payout', 'refund', 7000, 0);
      await insertReturn('RET-X1', 'requested', 'refund', 99999, 0); // not approved yet
      await insertReturn('RET-X2', 'rejected', 'refund', 88888, 0); // rejected
      await insertReturn('RET-X3', 'refunded', 'refund', 77777, -10); // approved outside the range
      const [row] = await owner.rpc('analytics_sales_summary', range(-2));
      assert.equal(num(row.customer_refunds), 32000);
      assert.equal(num(row.omzet), totals(MODEL).omzet, 'omzet itself is never netted');
      assert.equal(num(row.omzet_after_refunds), totals(MODEL).omzet - 32000);
      const [oneDay] = await owner.rpc('analytics_sales_summary', range(-1, -1));
      assert.equal(num(oneDay.customer_refunds), 20000);
      const [wide] = await owner.rpc('analytics_sales_summary', range(-12));
      assert.equal(num(wide.customer_refunds), 32000 + 77777);
    });
  });

  describe('inventory analytics', () => {
    const onHand = (v) => RECEIVED[v] - soldUnits(v);

    test('stock card: opening balance, every ledger movement, running balance equal to the ledger', async () => {
      const rows = await owner.rpc('analytics_stock_card', { p_variant_id: variants.hm, ...range(-1) });
      assert.deepEqual(rows.map((row) => row.movement_type), ['opening_balance', 'accepted_receipt', 'sale', 'sale']);
      assert.deepEqual(rows.map((row) => num(row.quantity_in)), [0, RECEIVED.hm, 0, 0]);
      assert.deepEqual(rows.map((row) => num(row.quantity_out)), [0, 0, 3, 2]);
      assert.deepEqual(rows.map((row) => num(row.balance)), [0, 20, 17, 15]);
      assert.deepEqual(rows.map((row) => row.line_no), [0, 1, 2, 3]);
      const ledgerSum = await db.scalar(`select sum(quantity_delta)::int from public.stock_ledger where variant_id = $1`, [variants.hm]);
      assert.equal(num(rows.at(-1).balance), ledgerSum);
      assert.equal(rows[2].source_type, 'sale');
      assert.ok(rows[2].source_id);
    });

    test('stock card: a range after the movements carries the opening balance and has no entries', async () => {
      const rows = await owner.rpc('analytics_stock_card', { p_variant_id: variants.hm, ...range(1, 2) });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].movement_type, 'opening_balance');
      assert.equal(num(rows[0].balance), onHand('hm'));
      const before = await owner.rpc('analytics_stock_card', { p_variant_id: variants.hm, ...range(-3, -2) });
      assert.equal(before.length, 1);
      assert.equal(num(before[0].balance), 0);
    });

    test('inventory position: on hand, retail value, sell-through, cover, class and restock suggestion', async () => {
      const rows = await owner.rpc('analytics_inventory_position', {});
      assert.equal(rows.length, 4);
      const byVariant = new Map(rows.map((row) => [row.variant_id, row]));
      const expectedClass = { hm: 'normal', hl: 'slow', pm: 'dead', topi: 'fast' };
      for (const key of ['hm', 'hl', 'pm', 'topi']) {
        const row = byVariant.get(variants[key]);
        const sold = soldUnits(key);
        const hand = onHand(key);
        assert.ok(row, key);
        assert.equal(num(row.on_hand_units), hand, `${key} on hand`);
        assert.equal(num(row.retail_value), hand * PRICE[key], `${key} retail value`);
        assert.equal(num(row.units_sold_window), sold, `${key} sold`);
        assert.equal(num(row.avg_daily_units), round4(sold / 30), `${key} daily`);
        assert.equal(num(row.sell_through_pct), round2((sold * 100) / RECEIVED[key]), `${key} sell-through`);
        assert.equal(num(row.stock_cover_days), sold > 0 ? round1((hand * 30) / sold) : null, `${key} cover`);
        assert.equal(row.movement_class, expectedClass[key], `${key} class`);
        assert.equal(num(row.suggested_reorder_units), sold > 0 ? Math.max(0, Math.ceil((sold * 14) / 30) - hand) : 0, `${key} reorder`);
        assert.equal(num(row.oldest_lot_age_days), 0, `${key} lot age`);
        assert.equal(row.is_active, true);
        assert.equal(row.last_sale_at === null, sold === 0, `${key} last sale`);
      }
      assert.equal(num(byVariant.get(variants.topi).suggested_reorder_units), 1, 'the fast mover that is nearly sold out must be flagged');
      assert.equal(byVariant.get(variants.topi).product_name, 'Topi Uji');
      // Independent cross-checks against the ledger and sale lines.
      const ledger = new Map((await db.sql(`select variant_id, sum(quantity_delta)::int as q from public.stock_ledger group by 1`)).map((r) => [r.variant_id, r.q]));
      // Only completed sales moved stock; the checkouts that are still open, reversed or refund-pending have lines but no ledger movement.
      const lines = new Map(
        (
          await db.sql(
            `select l.variant_id, sum(l.quantity)::int as q
               from public.sale_lines l join public.sales s on s.id = l.sale_id
              where s.status = 'paid' and s.payment_state = 'paid'
              group by 1`
          )
        ).map((r) => [r.variant_id, r.q])
      );
      for (const key of ['hm', 'hl', 'topi']) {
        assert.equal(num(byVariant.get(variants[key]).on_hand_units), ledger.get(variants[key]));
        assert.equal(num(byVariant.get(variants[key]).units_sold_window), lines.get(variants[key]));
      }
    });

    test('inventory position: thresholds are parameters (a stricter fast threshold reclassifies)', async () => {
      const rows = await owner.rpc('analytics_inventory_position', { p_fast_sell_through_pct: 80, p_slow_sell_through_pct: 30 });
      const byVariant = new Map(rows.map((row) => [row.variant_id, row]));
      assert.equal(byVariant.get(variants.topi).movement_class, 'normal', '70 percent is not fast at an 80 percent threshold');
      assert.equal(byVariant.get(variants.hm).movement_class, 'slow', '25 percent is slow at a 30 percent threshold');
      const wide = await owner.rpc('analytics_inventory_position', { p_target_cover_days: 60 });
      assert.equal(num(wide.find((row) => row.variant_id === variants.topi).suggested_reorder_units), Math.ceil((7 * 60) / 30) - onHand('topi'));
    });

    test('inventory position: argument validation', async () => {
      const cases = [
        { p_window_days: 0 },
        { p_window_days: 366 },
        { p_target_cover_days: 0 },
        { p_fast_sell_through_pct: 20, p_slow_sell_through_pct: 60 },
        { p_fast_sell_through_pct: 120 },
        { p_slow_sell_through_pct: -1 },
        { p_as_of: addDays(today, 1) },
        { p_outlet_id: '00000000-0000-0000-0000-000000000000' }
      ];
      for (const args of cases) {
        const { error } = await owner.tryRpc('analytics_inventory_position', args);
        assert.ok(['22023', 'P0002'].includes(error?.code), JSON.stringify(args));
      }
    });

    test('inventory KPIs (unit basis): sell-through, turnover, stock cover and days of inventory', async () => {
      const [row] = await owner.rpc('analytics_inventory_kpis', range(-2));
      const received = Object.values(RECEIVED).reduce((s, x) => s + x, 0);
      const sold = totals(MODEL).units;
      const closing = received - sold;
      const average = (0 + closing) / 2;
      assert.equal(num(row.period_days), 3);
      assert.equal(num(row.opening_units), 0);
      assert.equal(num(row.received_units), received);
      assert.equal(num(row.units_sold), sold);
      assert.equal(num(row.closing_units), closing);
      assert.equal(num(row.shrinkage_units), 0);
      assert.equal(num(row.shrinkage_rate_pct), 0);
      assert.equal(num(row.sell_through_pct), round2((sold * 100) / received));
      assert.equal(num(row.avg_on_hand_units), average);
      assert.equal(num(row.unit_turnover), round4(sold / average));
      assert.equal(num(row.stock_cover_days), round1(closing / (sold / 3)));
      assert.equal(num(row.days_of_inventory), round1((3 * average) / sold));
      // Stock identity: with no other movement types, closing = opening + received - sold - shrinkage components + surplus.
      assert.equal(
        num(row.closing_units),
        num(row.opening_units) + num(row.received_units) - num(row.units_sold) - num(row.damaged_units) - num(row.lost_units) - num(row.stocktake_shortage_units) + num(row.stocktake_surplus_units)
      );
    });

    test('inventory KPIs: no sales means null cover and days of inventory (never a division by zero)', async () => {
      const [row] = await owner.rpc('analytics_inventory_kpis', range(1, 3));
      assert.equal(num(row.units_sold), 0);
      assert.equal(row.stock_cover_days, null);
      assert.equal(row.days_of_inventory, null);
      assert.equal(num(row.opening_units), onHand('hm') + onHand('hl') + onHand('pm') + onHand('topi'));
      assert.equal(num(row.unit_turnover), 0);
    });

    test('inventory analytics: staff (inventory.read) may read, cashier and anonymous may not', async () => {
      const rows = await staff.rpc('analytics_inventory_position', {});
      assert.equal(rows.length, 4);
      assert.ok(rows.every((row) => row.product_name === null), 'staff cannot read the catalogue under RLS; quantities stay correct');
      assert.equal(rows.reduce((sum, row) => sum + num(row.on_hand_units), 0), ['hm', 'hl', 'pm', 'topi'].reduce((s, v) => s + onHand(v), 0));
      for (const [name, args] of [
        ['analytics_inventory_position', {}],
        ['analytics_inventory_aging', {}],
        ['analytics_inventory_kpis', range(-2)],
        ['analytics_stock_card', { p_variant_id: variants.hm, ...range(-1) }]
      ]) {
        assert.equal((await cashier.tryRpc(name, args)).error?.code, '42501', `cashier ${name}`);
        assert.equal((await anon.tryRpc(name, args)).error?.code, '42501', `anon ${name}`);
      }
    });
  });

  describe('finance analytics (owner only)', () => {
    test('period profit and loss equals the posted journals (store revenue only, no expense yet)', async () => {
      const rows = await owner.rpc('analytics_profit_loss', range(-2));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].account_code, '4010');
      assert.equal(rows[0].account_type, 'revenue');
      assert.equal(num(rows[0].amount), totals(MODEL).store);
      const fromJournals = await db.scalar(
        `select sum(l.credit - l.debit)::numeric from public.journal_lines l join public.finance_accounts a on a.id = l.account_id where a.account_code = '4010'`
      );
      assert.equal(num(rows[0].amount), num(fromJournals));
      assert.deepEqual(await owner.rpc('analytics_profit_loss', range(1, 2)), [], 'a period with no journals has no rows');
    });

    test('cash flow: opening + movements = closing, by journal source; a later period opens with the closing balance', async () => {
      const rows = await owner.rpc('analytics_cash_flow', range(0, 0));
      assert.deepEqual(rows.map((row) => row.section), ['opening', 'movement', 'closing']);
      const movement = rows.find((row) => row.section === 'movement');
      assert.equal(movement.source_type, 'sale');
      assert.equal(num(movement.cash_in), totals(MODEL).omzet);
      assert.equal(num(movement.cash_out), 0);
      assert.equal(num(rows[0].net_movement), 0);
      assert.equal(num(rows[2].net_movement), num(rows[0].net_movement) + num(movement.net_movement));
      const later = await owner.rpc('analytics_cash_flow', range(1, 1));
      assert.equal(num(later[0].net_movement), totals(MODEL).omzet, 'opening of the next period');
      assert.equal(later.filter((row) => row.section === 'movement').length, 0);
      assert.equal(num(later.at(-1).net_movement), totals(MODEL).omzet);
      const fromJournals = await db.scalar(
        `select sum(l.debit - l.credit)::numeric from public.journal_lines l join public.finance_accounts a on a.id = l.account_id where a.account_code in ('1010','1020','1030','1040','1050')`
      );
      assert.equal(num(rows.at(-1).net_movement), num(fromJournals));
    });

    test('general ledger: opening row, journal lines in order, running balance, normal balance side per account', async () => {
      const cash = await owner.rpc('accounting_general_ledger', { p_account_code: '1010', ...range(0, 0) });
      assert.equal(cash.length, 1 + MODEL.length);
      assert.equal(cash[0].description, 'Saldo awal');
      assert.equal(num(cash[0].balance), 0);
      assert.deepEqual(cash.slice(1).map((row) => num(row.debit)), MODEL.map((sale) => sale.omzet));
      assert.equal(num(cash.at(-1).balance), totals(MODEL).omzet);
      const liability = await owner.rpc('accounting_general_ledger', { p_account_code: '2010', ...range(0, 0) });
      assert.deepEqual(liability.slice(1).map((row) => num(row.credit)), MODEL.map((sale) => sale.brand), 'brand liability is credit-normal');
      assert.equal(num(liability.at(-1).balance), totals(MODEL).brand);
      const revenue = await owner.rpc('accounting_general_ledger', { p_account_code: '4010', ...range(0, 0) });
      assert.equal(num(revenue.at(-1).balance), totals(MODEL).store);
      const next = await owner.rpc('accounting_general_ledger', { p_account_code: '1010', ...range(1, 1) });
      assert.equal(next.length, 1);
      assert.equal(num(next[0].balance), totals(MODEL).omzet, 'the opening balance carries forward');
      assert.equal((await owner.tryRpc('accounting_general_ledger', { p_account_code: '9999', ...range(0, 0) })).error?.code, 'P0002');
    });

    test('non-owner roles are refused, even those with finance.read', async () => {
      for (const [name, args] of [
        ['analytics_profit_loss', range(-2)],
        ['analytics_cash_flow', range(-2)],
        ['accounting_general_ledger', { p_account_code: '1010', ...range(-2) }]
      ]) {
        for (const [label, session] of [['admin', admin], ['staff', staff], ['cashier', cashier], ['anon', anon]]) {
          assert.equal((await session.tryRpc(name, args)).error?.code, '42501', `${label} ${name}`);
        }
      }
    });
  });

  describe('shrinkage and aging (mutates fixtures, runs last)', () => {
    const lotOf = (variantId) => db.scalar(`select id from public.inventory_lots where variant_id = $1 order by accepted_at limit 1`, [variantId]);
    const addMovement = async (variantId, type, delta, key) =>
      db.sql(
        `insert into public.stock_ledger(organization_id, outlet_id, variant_id, lot_id, movement_type, quantity_delta, source_type, source_id, idempotency_key, note)
         values ($1, $2, $3, $4, $5, $6, 'test_fixture', $7, $7, 'analytics fixture')`,
        [store.org, store.outlet.id, variantId, await lotOf(variantId), type, delta, key]
      );

    test('shrinkage = damage + loss + stocktake shortage; a stocktake surplus is reported apart and does not offset it', async () => {
      await addMovement(variants.hm, 'damage', -2, 'fixture-damage-hm');
      await addMovement(variants.hl, 'loss', -1, 'fixture-loss-hl');
      await addMovement(variants.pm, 'stocktake_adjustment', -1, 'fixture-count-short-pm');
      await addMovement(variants.topi, 'stocktake_adjustment', 2, 'fixture-count-surplus-topi');
      const [row] = await owner.rpc('analytics_inventory_kpis', range(-2));
      const received = Object.values(RECEIVED).reduce((s, x) => s + x, 0);
      const sold = totals(MODEL).units;
      const closing = received - sold - 2 - 1 - 1 + 2;
      assert.equal(num(row.damaged_units), 2);
      assert.equal(num(row.lost_units), 1);
      assert.equal(num(row.stocktake_shortage_units), 1);
      assert.equal(num(row.stocktake_surplus_units), 2);
      assert.equal(num(row.shrinkage_units), 4);
      assert.equal(num(row.shrinkage_rate_pct), round2((4 * 100) / received));
      assert.equal(num(row.closing_units), closing);
      assert.equal(num(row.avg_on_hand_units), closing / 2);
      assert.equal(num(row.unit_turnover), round4(sold / (closing / 2)));
      assert.equal(num(row.stock_cover_days), round1(closing / (sold / 3)));
      assert.equal(num(row.days_of_inventory), round1((3 * (closing / 2)) / sold));
      // Damage and loss movements show up on the stock card with the right direction.
      const card = await owner.rpc('analytics_stock_card', { p_variant_id: variants.hm, ...range(-1) });
      const damage = card.find((entry) => entry.movement_type === 'damage');
      assert.equal(num(damage.quantity_out), 2);
      assert.equal(num(card.at(-1).balance), 13);
    });

    test('aging: five fixed buckets, zero-filled, with units, lots, memo retail value and expired units', async () => {
      const age = { hm: 10, hl: 40, pm: 20, topi: 25 };
      await withTriggersOff('public.inventory_lots', async () => {
        for (const [key, days] of Object.entries(age)) {
          // The database pins expires_at = accepted_at + 30 days (check constraint), so both move together.
          await db.sql(
            `update public.inventory_lots
                set accepted_at = now() - ($2 || ' days')::interval,
                    expires_at = now() - ($2 || ' days')::interval + interval '30 days'
              where variant_id = $1`,
            [variants[key], String(days)]
          );
        }
      });
      const rows = await owner.rpc('analytics_inventory_aging', {});
      assert.deepEqual(rows.map((row) => row.age_bucket), ['0-7 hari', '8-14 hari', '15-21 hari', '22-30 hari', '> 30 hari']);
      assert.deepEqual(rows.map((row) => row.bucket_order), [1, 2, 3, 4, 5]);
      const hand = { hm: 13, hl: 17, pm: 19, topi: 5 }; // after the shrinkage fixtures above
      assert.deepEqual(rows.map((row) => num(row.lots)), [0, 1, 1, 1, 1]);
      assert.deepEqual(rows.map((row) => num(row.units)), [0, hand.hm, hand.pm, hand.topi, hand.hl]);
      assert.deepEqual(rows.map((row) => num(row.retail_value)), [0, hand.hm * PRICE.hm, hand.pm * PRICE.pm, hand.topi * PRICE.topi, hand.hl * PRICE.hl]);
      assert.deepEqual(rows.map((row) => num(row.expired_units)), [0, 0, 0, 0, hand.hl], 'only the lot past its consignment expiry counts as expired');
      const position = await owner.rpc('analytics_inventory_position', {});
      assert.equal(num(position.find((row) => row.variant_id === variants.hl).oldest_lot_age_days), 40);
      assert.equal(num(position.find((row) => row.variant_id === variants.topi).oldest_lot_age_days), 25);
    });

    test('aging: bucket boundaries are inclusive on both sides (7/8, 14/15, 21/22, 30/31 days)', async () => {
      const hand = { hm: 13, hl: 17, pm: 19, topi: 5 };
      const setAges = (age) =>
        withTriggersOff('public.inventory_lots', async () => {
          for (const [key, days] of Object.entries(age)) {
            await db.sql(
              `update public.inventory_lots
                  set accepted_at = now() - ($2 || ' days')::interval,
                      expires_at = now() - ($2 || ' days')::interval + interval '30 days'
                where variant_id = $1`,
              [variants[key], String(days)]
            );
          }
        });
      // Lower bounds: 8 -> second bucket, 15 -> third, 22 -> fourth, 31 -> "> 30".
      await setAges({ hm: 8, pm: 15, topi: 22, hl: 31 });
      let rows = await owner.rpc('analytics_inventory_aging', {});
      assert.deepEqual(rows.map((row) => num(row.units)), [0, hand.hm, hand.pm, hand.topi, hand.hl]);
      assert.deepEqual(rows.map((row) => num(row.expired_units)), [0, 0, 0, 0, hand.hl]);
      // Upper bounds: 7 -> first bucket, 14 -> second, 21 -> third, 30 -> fourth (and it has expired: acceptance + 30 days).
      await setAges({ hm: 7, pm: 14, topi: 21, hl: 30 });
      rows = await owner.rpc('analytics_inventory_aging', {});
      assert.deepEqual(rows.map((row) => num(row.units)), [hand.hm, hand.pm, hand.topi, hand.hl, 0]);
      assert.deepEqual(rows.map((row) => num(row.expired_units)), [0, 0, 0, hand.hl, 0]);
      // Lot age 29 is not expired yet.
      await setAges({ hm: 29, pm: 0, topi: 0, hl: 0 });
      rows = await owner.rpc('analytics_inventory_aging', {});
      assert.equal(num(rows[3].units), hand.hm);
      assert.equal(num(rows[3].expired_units), 0);
    });

    test('aging: a lot with nothing left is not counted (not in a bucket, not as the oldest lot), and the report is a pure function of the ledger', async () => {
      const before = await owner.rpc('analytics_inventory_aging', {});
      const again = await owner.rpc('analytics_inventory_aging', {});
      assert.deepEqual(again, before);

      // Lot A (20 days old) is received and then written off completely; lot B (just received) still has 3 units.
      const hanger = await createProduct(db, store, { name: 'Gantungan Uji', category: 'Accessories', variants: [{ name: 'Biru', price: 15000 }] });
      const variantId = hanger.variants[0].id;
      await receiveStock(db, store, [{ variantId, qty: 5 }]);
      const lotA = await db.scalar(`select id from public.inventory_lots where variant_id = $1`, [variantId]);
      await withTriggersOff('public.inventory_lots', () =>
        db.sql(
          `update public.inventory_lots
              set accepted_at = now() - interval '20 days', expires_at = now() - interval '20 days' + interval '30 days'
            where id = $1`,
          [lotA]
        )
      );
      await db.sql(
        `insert into public.stock_ledger(organization_id, outlet_id, variant_id, lot_id, movement_type, quantity_delta, source_type, source_id, idempotency_key, note)
         values ($1, $2, $3, $4, 'loss', -5, 'test_fixture', 'depleted-lot-a', 'depleted-lot-a', 'analytics fixture')`,
        [store.org, store.outlet.id, variantId, lotA]
      );
      await receiveStock(db, store, [{ variantId, qty: 3 }]);
      assert.equal(num(await db.scalar(`select count(*) from public.inventory_lots where variant_id = $1`, [variantId])), 2, 'two lots exist for the variant');

      const after = await owner.rpc('analytics_inventory_aging', {});
      assert.deepEqual(
        after.map((row) => num(row.lots)),
        before.map((row, index) => num(row.lots) + (index === 0 ? 1 : 0)),
        'only lot B counts (0-7 days); the empty 20-day-old lot A is not a lot in any bucket'
      );
      assert.deepEqual(
        after.map((row) => num(row.units)),
        before.map((row, index) => num(row.units) + (index === 0 ? 3 : 0))
      );
      assert.deepEqual(
        after.map((row) => num(row.retail_value)),
        before.map((row, index) => num(row.retail_value) + (index === 0 ? 3 * 15000 : 0))
      );
      const position = (await owner.rpc('analytics_inventory_position', {})).find((row) => row.variant_id === variantId);
      assert.equal(num(position.on_hand_units), 3);
      assert.equal(num(position.oldest_lot_age_days), 0, 'the oldest lot WITH stock is lot B, not the empty 20-day-old lot A');

      const total = after.reduce((sum, row) => sum + num(row.units), 0);
      const ledgerTotal = await db.scalar(`select sum(quantity_delta)::int from public.stock_ledger`);
      assert.equal(total, num(ledgerTotal), 'aged units equal the ledger on-hand total');
    });
  });

  describe('history: window, opening balance and as-of (ledger rows dated in the past)', () => {
    let dompet;
    let ikat;
    const addFor = (variantId, type, delta, daysAgo, key) =>
      db.sql(
        `insert into public.stock_ledger(organization_id, outlet_id, variant_id, lot_id, movement_type, quantity_delta, source_type, source_id, idempotency_key, note, created_at)
         values ($1, $2, $3, null, $4, $5, 'test_fixture', $6, $6, 'history fixture', now() - ($7::text || ' days')::interval)`,
        [store.org, store.outlet.id, variantId, type, delta, key, String(daysAgo)]
      );
    const addAt = (type, delta, daysAgo, key) => addFor(dompet, type, delta, daysAgo, key);
    const rowFor = async (args) => (await owner.rpc('analytics_inventory_position', args)).find((row) => row.variant_id === dompet);
    const ikatRow = async (args) => (await owner.rpc('analytics_inventory_position', args)).find((row) => row.variant_id === ikat);

    before(async () => {
      const product = await createProduct(db, store, { name: 'Dompet Uji', category: 'Accessories', variants: [{ name: 'Coklat', price: 70000 }] });
      dompet = product.variants[0].id;
      await addAt('accepted_receipt', 30, 45, 'hist-1'); // before every window below
      await addAt('sale', -10, 35, 'hist-2');
      await addAt('sale', -5, 3, 'hist-3');
      await addAt('accepted_receipt', 10, 2, 'hist-4');
      await addAt('damage', -2, 1, 'hist-5');

      // Window edge: a 30-day window ending today covers today and the 29 days before it, nothing older.
      const belt = await createProduct(db, store, { name: 'Ikat Pinggang Uji', category: 'Accessories', variants: [{ name: 'Hitam', price: 60000 }] });
      ikat = belt.variants[0].id;
      await addFor(ikat, 'accepted_receipt', 40, 35, 'edge-1'); // before every window below
      await addFor(ikat, 'sale', -4, 30, 'edge-2'); // one day too old for a 30-day window, inside a 31-day window
      await addFor(ikat, 'sale', -6, 29, 'edge-3'); // the first day of a 30-day window
    });

    test('window edge: a 30-day window covers today plus the 29 days before it (the sale 30 days ago is opening stock, the one 29 days ago is in)', async () => {
      const row = await ikatRow({});
      assert.equal(num(row.on_hand_units), 30);
      assert.equal(num(row.units_sold_window), 6);
      assert.equal(num(row.avg_daily_units), round4(6 / 30));
      assert.equal(num(row.sell_through_pct), round2((6 * 100) / (40 - 4)));
      assert.equal(row.movement_class, 'slow');
      const wider = await ikatRow({ p_window_days: 31 });
      assert.equal(num(wider.units_sold_window), 10);
      assert.equal(num(wider.sell_through_pct), round2((10 * 100) / 40));
      assert.equal(wider.movement_class, 'normal');
      const narrow = await ikatRow({ p_window_days: 1 });
      assert.equal(num(narrow.units_sold_window), 0, 'a one-day window is today only');
      assert.equal(narrow.movement_class, 'dead');
    });

    test('30-day window: opening stock (20) and receipts (10) are the sell-through base, sales before the window are excluded', async () => {
      const row = await rowFor({});
      assert.equal(num(row.on_hand_units), 23);
      assert.equal(num(row.units_sold_window), 5);
      assert.equal(num(row.sell_through_pct), round2((5 * 100) / (20 + 10)));
      assert.equal(row.movement_class, 'slow');
      assert.equal(num(row.stock_cover_days), round1((23 * 30) / 5));
      assert.equal(num(row.retail_value), 23 * 70000);
      assert.equal(num(row.suggested_reorder_units), 0);
    });

    test('60-day window moves the first receipt into the window: base becomes 40, sold 15', async () => {
      const row = await rowFor({ p_window_days: 60 });
      assert.equal(num(row.units_sold_window), 15);
      assert.equal(num(row.sell_through_pct), round2((15 * 100) / 40));
      assert.equal(row.movement_class, 'normal');
      assert.equal(num(row.avg_daily_units), round4(15 / 60));
    });

    test('as-of a past day only sees the ledger up to that day', async () => {
      const asOf = addDays(today, -10);
      const row = await rowFor({ p_as_of: asOf });
      assert.equal(num(row.on_hand_units), 20);
      assert.equal(num(row.units_sold_window), 10);
      assert.equal(num(row.sell_through_pct), round2((10 * 100) / 30));
      assert.equal(row.movement_class, 'normal');
      assert.ok(row.last_sale_at, 'the sale 35 days ago is the last sale known at that date');
      const others = (await owner.rpc('analytics_inventory_position', { p_as_of: asOf })).filter((r) => r.variant_id !== dompet && r.variant_id !== ikat);
      assert.equal(others.length, 0, 'everything else was received today, so it did not exist ten days ago');
    });

    test('stock card across the history: opening balance includes earlier movements, order is chronological', async () => {
      const early = await owner.rpc('analytics_stock_card', { p_variant_id: dompet, ...range(-50, -30) });
      assert.deepEqual(early.map((row) => row.movement_type), ['opening_balance', 'accepted_receipt', 'sale']);
      assert.deepEqual(early.map((row) => num(row.balance)), [0, 30, 20]);
      const late = await owner.rpc('analytics_stock_card', { p_variant_id: dompet, ...range(-34, 0) });
      assert.deepEqual(late.map((row) => row.movement_type), ['opening_balance', 'sale', 'accepted_receipt', 'damage']);
      assert.deepEqual(late.map((row) => num(row.balance)), [20, 15, 25, 23]);
      assert.deepEqual(late.map((row) => num(row.quantity_out)), [0, 5, 0, 2]);
    });

    test('period KPIs over 41 days: the stock identity holds and the 45-day-old receipt is the opening balance', async () => {
      const [row] = await owner.rpc('analytics_inventory_kpis', range(-40));
      assert.equal(num(row.period_days), 41);
      assert.equal(num(row.opening_units), 30);
      assert.equal(
        num(row.closing_units),
        num(row.opening_units) + num(row.received_units) - num(row.units_sold) - num(row.damaged_units) - num(row.lost_units) - num(row.stocktake_shortage_units) + num(row.stocktake_surplus_units)
      );
      const ledgerTotal = await db.scalar(`select sum(quantity_delta)::int from public.stock_ledger`);
      assert.equal(num(row.closing_units), num(ledgerTotal));
      assert.equal(num(row.sell_through_pct), round2((num(row.units_sold) * 100) / (num(row.opening_units) + num(row.received_units))));
    });
  });
});
