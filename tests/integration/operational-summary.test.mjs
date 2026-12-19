// get_pos_operational_sales_summary (contract revision 26): the cashier terminal's daily figures are computed by the
// server with the same "verified tender" rule the journal uses, so a sale that CORE counts as paid can never show up
// on the terminal as a payment mismatch.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTestDatabase,
  createUser,
  newAttempt,
  openShift,
  posCalls,
  seedSellableCatalog,
  seedStore
} from './helpers/index.mjs';
import { fetchAll } from './helpers/cashier-reads.mjs';

// A fixed business day so the assertions do not depend on the wall clock (Jakarta midnight is 17:00 UTC).
const DAY = '2026-12-10';
const at = (time) => `${DAY}T${time}+07:00`;

describe('get_pos_operational_sales_summary', () => {
  let db;
  let store;
  let cashier;
  let cashier2;
  let owner;
  let admin;
  let sessionId;
  let session2;

  const summary = (session, date = DAY, outletId = store.outlet.id) => session.rpc('get_pos_operational_sales_summary', { p_outlet_id: outletId, p_business_date: date });
  const setPaidAt = (saleId, iso) => db.sql(`update public.sales set paid_at = $2 where id = $1`, [saleId, iso]);

  /** Cash sale completed through the POS RPCs; paid_at is then moved into the fixed business day. */
  const cashSale = async (session, shift, lines, paidAt = at('10:00:00')) => {
    const attempt = newAttempt();
    const draft = await posCalls.draft(session, store, shift, attempt, lines);
    await posCalls.cash(session, draft.sale_id, Number(draft.amount_due), attempt);
    await posCalls.finalize(session, draft.sale_id);
    await setPaidAt(draft.sale_id, paidAt);
    return { saleId: draft.sale_id, amount: Number(draft.amount_due) };
  };

  const reconcile = async (payment, saleId, status, reference, key) => {
    const evidence = `${store.org}/sale-payment/${saleId}/${key}.jpg`;
    await db.sql(`insert into storage.objects(bucket_id, name) values ('financial-evidence', $1)`, [evidence]);
    return owner.rpc('reconcile_unknown_sale_payment', {
      p_payment_id: payment.payment_id,
      p_resolution_status: status,
      p_provider_reference: status === 'paid' ? reference : null,
      p_verification_source: 'merchant_dashboard',
      p_evidence_path: evidence,
      p_resolution_note: 'Dicocokkan dengan mutasi merchant',
      p_idempotency_key: `reconcile-${key}-0000000000`
    });
  };

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 60 });
    sessionId = await openShift(db, store);
    session2 = await openShift(db, store, store.users.cashier2, 50000);
    cashier = db.as(store.users.cashier);
    cashier2 = db.as(store.users.cashier2);
    owner = db.as(store.users.owner);
    admin = db.as(store.users.admin);
  });
  after(async () => {
    await db?.dispose();
  });

  test('the contract publishes revision 26, the new capability and the new RPC (and still passes the old handshake rules)', async () => {
    const contract = await cashier.rpc('get_pos_integration_contract', {});
    assert.equal(contract.schema_revision, 26);
    assert.equal(contract.minimum_schema_revision, 26);
    assert.equal(contract.contract_id, 'bcm.pos');
    assert.equal(contract.contract_version, 1);
    assert.ok(contract.capabilities.includes('operational_sales_summary_rpc'));
    assert.ok(contract.required_rpcs.includes('get_pos_operational_sales_summary'));
    assert.deepEqual([contract.business_rules.brand_share_percent, contract.business_rules.store_share_percent], [85, 15]);
    for (const rpc of contract.required_rpcs) {
      const exists = await db.scalar(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [rpc]);
      assert.ok(Number(exists) >= 1, `advertised RPC ${rpc} exists`);
    }
  });

  test('an empty day is all zeros and reconciled', async () => {
    const result = await summary(cashier);
    assert.equal(result.business_date, DAY);
    // compare instants: the text form follows the session time zone, the instant does not
    assert.equal(new Date(result.range_start).getTime(), new Date(at('00:00:00')).getTime());
    assert.equal(new Date(result.range_end).getTime(), new Date('2026-12-11T00:00:00+07:00').getTime());
    assert.deepEqual([result.transaction_count, Number(result.gross_sales), Number(result.units_sold), Number(result.verified_tender_total)], [0, 0, 0, 0]);
    assert.equal(result.payment_totals_reconciled, true);
    assert.deepEqual(result.payment_breakdown, []);
  });

  test('cash sales: count, gross, units and the cash breakdown equal what was sold', async () => {
    const [a, b, c] = store.variants;
    const one = await cashSale(cashier, sessionId, [{ variantId: a.id, quantity: 2 }, { variantId: b.id, quantity: 1 }]);
    const two = await cashSale(cashier, sessionId, [{ variantId: c.id, quantity: 1 }]);
    assert.equal(one.amount, 265000);
    const result = await summary(cashier);
    assert.equal(result.transaction_count, 2);
    assert.equal(Number(result.gross_sales), one.amount + two.amount);
    assert.equal(Number(result.units_sold), 4);
    assert.equal(Number(result.verified_tender_total), one.amount + two.amount);
    assert.deepEqual(result.payment_breakdown.map((row) => [row.tender, Number(row.amount)]), [['cash', one.amount + two.amount]]);
    assert.equal(result.payment_totals_reconciled, true);
  });

  test('a QRIS payment reconciled by the owner counts as verified (the false mismatch the terminal used to raise)', async () => {
    const variant = store.variants[0];
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    const qris = await posCalls.nonCash(cashier, draft.sale_id, 'qris', Number(draft.amount_due), attempt, 'QRIS-SUM-001');
    await reconcile(qris, draft.sale_id, 'paid', 'QRIS-SUM-001', 'sum-paid');
    await posCalls.finalize(cashier, draft.sale_id);
    await setPaidAt(draft.sale_id, at('11:00:00'));

    const result = await summary(cashier);
    assert.equal(result.transaction_count, 3);
    assert.equal(Number(result.gross_sales), 265000 + 125000 + 85000);
    assert.equal(Number(result.verified_tender_total), Number(result.gross_sales), 'verified equals gross');
    assert.equal(result.payment_totals_reconciled, true, 'no false alarm');
    const byTender = Object.fromEntries(result.payment_breakdown.map((row) => [row.tender, Number(row.amount)]));
    assert.deepEqual(byTender, { cash: 390000, qris: 85000 });

    // what the terminal computed before this RPC existed: only payment rows with status 'paid' that it is allowed to read
    const legacyRows = await fetchAll(() => db.client(store.users.cashier).from('sale_payments').select('sale_id,tender_type,status,amount').eq('status', 'paid').order('created_at').order('id'));
    const legacyVerified = legacyRows.reduce((sum, row) => sum + Number(row.amount), 0);
    assert.notEqual(legacyVerified, Number(result.gross_sales), 'the old client-side rule would have flagged this sale as a mismatch');
    assert.equal(legacyVerified, 390000);
  });

  test('split tender: cash plus a reconciled QRIS portion are both counted; a failed QRIS attempt is not', async () => {
    const variant = store.variants[2]; // 125,000
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    const failed = await posCalls.nonCash(cashier, draft.sale_id, 'qris', Number(draft.amount_due), { ...attempt, paymentKey: newAttempt().paymentKey }, 'QRIS-FAILED-01');
    await reconcile(failed, draft.sale_id, 'failed', null, 'sum-failed');
    await posCalls.cash(cashier, draft.sale_id, 25000, { ...attempt, paymentKey: newAttempt().paymentKey });
    const wallet = await posCalls.nonCash(cashier, draft.sale_id, 'e_wallet', 100000, { ...attempt, paymentKey: newAttempt().paymentKey }, 'EW-SPLIT-01');
    await reconcile(wallet, draft.sale_id, 'paid', 'EW-SPLIT-01', 'sum-wallet');
    await posCalls.finalize(cashier, draft.sale_id);
    await setPaidAt(draft.sale_id, at('12:00:00'));

    const result = await summary(cashier);
    assert.equal(result.transaction_count, 4);
    assert.equal(Number(result.verified_tender_total), Number(result.gross_sales));
    assert.equal(result.payment_totals_reconciled, true);
    const byTender = Object.fromEntries(result.payment_breakdown.map((row) => [row.tender, Number(row.amount)]));
    assert.deepEqual(byTender, { cash: 390000 + 25000, e_wallet: 100000, qris: 85000 }, 'the failed 125,000 QRIS attempt is not in the figures');
  });

  test('unfinished work never counts: pending, cancelled and unreconciled sales are excluded', async () => {
    const variant = store.variants[0];
    const before = await summary(cashier);
    const pending = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 1 }]);
    const cancelled = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 1 }]);
    await owner.rpc('cancel_unpaid_sale', { p_sale_id: cancelled.sale_id, p_reason: 'Pelanggan batal membeli' });
    const attempt = newAttempt();
    const awaiting = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    await posCalls.nonCash(cashier, awaiting.sale_id, 'qris', Number(awaiting.amount_due), attempt, 'QRIS-WAIT-01');
    for (const sale of [pending, cancelled, awaiting]) await db.sql(`update public.sales set created_at = $2 where id = $1`, [sale.sale_id, at('13:00:00')]);

    const after = await summary(cashier);
    assert.equal(after.transaction_count, before.transaction_count);
    assert.equal(Number(after.gross_sales), Number(before.gross_sales));
    // close the loose ends so the later tests (and the shift) stay clean
    for (const sale of [pending, awaiting]) {
      if (sale === awaiting) continue;
      await owner.rpc('cancel_unpaid_sale', { p_sale_id: sale.sale_id, p_reason: 'Test cleanup, no payment taken' });
    }
  });

  test('visibility is the same as the sales table: a cashier sees their own sales, owner and admin see the whole outlet', async () => {
    await cashSale(cashier2, session2, [{ variantId: store.variants[1].id, quantity: 1 }], at('14:00:00'));
    const mine = await summary(cashier);
    const theirs = await summary(cashier2);
    const everything = await summary(owner);
    const everythingAdmin = await summary(admin);
    assert.equal(theirs.transaction_count, 1);
    assert.equal(Number(theirs.gross_sales), 95000);
    assert.equal(mine.transaction_count, 4);
    assert.equal(everything.transaction_count, mine.transaction_count + theirs.transaction_count);
    assert.equal(Number(everything.gross_sales), Number(mine.gross_sales) + Number(theirs.gross_sales));
    assert.deepEqual(everythingAdmin.payment_breakdown, everything.payment_breakdown);

    // cross-check against the table the cashier is allowed to read
    const rows = await fetchAll(() => db.client(store.users.cashier2).from('sales').select('id,amount_due').eq('status', 'paid').order('id'));
    assert.deepEqual([rows.length, rows.reduce((sum, row) => sum + Number(row.amount_due), 0)], [1, 95000]);
  });

  test('the business day is the Jakarta calendar day: the last and first seconds around midnight land on different days', async () => {
    const variant = store.variants[0];
    const boundary = [
      ['2026-12-12', '23:59:59'],
      ['2026-12-13', '00:00:00'],
      ['2026-12-13', '23:59:59'],
      ['2026-12-14', '00:00:00']
    ];
    for (const [day, time] of boundary) await cashSale(cashier, sessionId, [{ variantId: variant.id, quantity: 1 }], `${day}T${time}+07:00`);
    const counts = {};
    for (const day of ['2026-12-12', '2026-12-13', '2026-12-14']) counts[day] = (await summary(cashier, day)).transaction_count;
    assert.deepEqual(counts, { '2026-12-12': 1, '2026-12-13': 2, '2026-12-14': 1 });
    assert.equal((await summary(cashier, DAY)).transaction_count, 4, 'the earlier day is unaffected');
  });

  test('the default date is today in Jakarta', async () => {
    const jakartaToday = async () => String(await db.scalar(`select to_char((now() at time zone 'Asia/Jakarta')::date, 'YYYY-MM-DD')`));
    const before = await jakartaToday();
    const result = await cashier.rpc('get_pos_operational_sales_summary', { p_outlet_id: store.outlet.id });
    const after = await jakartaToday();
    assert.ok([before, after].includes(result.business_date), `${result.business_date} is ${before} or ${after}`);
  });

  test('access control: anonymous, staff without sales.operate and another organization are refused; bad input is rejected', async () => {
    const anon = await db.as(null).tryRpc('get_pos_operational_sales_summary', { p_outlet_id: store.outlet.id, p_business_date: DAY });
    assert.equal(anon.error?.code, '42501');
    const staff = await db.as(store.users.staff).tryRpc('get_pos_operational_sales_summary', { p_outlet_id: store.outlet.id, p_business_date: DAY });
    assert.equal(staff.error?.code, '42501');

    // a second organization with its own outlet and cashier
    const other = await db.one(`insert into public.organizations(name, slug) values ('Toko Lain', 'toko-lain') returning id`);
    const otherOutlet = await db.one(`insert into public.outlets(organization_id, code, name, is_active) values ($1, 'LAIN', 'Outlet Lain', true) returning id`, [other.id]);
    const stranger = await createUser(db, { appRole: 'cashier', email: 'stranger@lain.test' });
    await db.sql(`update public.user_profiles set organization_id = $2, role = 'cashier' where user_id = $1`, [stranger.id, other.id]);
    const strangerSession = db.as(stranger);
    const crossOrg = await strangerSession.tryRpc('get_pos_operational_sales_summary', { p_outlet_id: store.outlet.id, p_business_date: DAY });
    assert.match(crossOrg.error?.message ?? '', /Outlet not found/, 'no information about another organization\'s outlet');
    const ownOutlet = await strangerSession.rpc('get_pos_operational_sales_summary', { p_outlet_id: otherOutlet.id, p_business_date: DAY });
    assert.equal(ownOutlet.transaction_count, 0, 'and nothing of our sales leaks into theirs');
    const missing = await cashier.tryRpc('get_pos_operational_sales_summary', { p_outlet_id: '00000000-0000-0000-0000-000000000000', p_business_date: DAY });
    assert.match(missing.error?.message ?? '', /Outlet not found/);

    for (const bad of ['2019-12-31', '2099-01-01']) {
      const result = await cashier.tryRpc('get_pos_operational_sales_summary', { p_outlet_id: store.outlet.id, p_business_date: bad });
      assert.match(result.error?.message ?? '', /Business date is out of range/, bad);
    }
  });

  test('the RPC is read-only: it changes nothing and can be called repeatedly', async () => {
    const counts = async () => db.sql(`select (select count(*) from public.sales)::int s, (select count(*) from public.sale_payments)::int p, (select count(*) from public.sale_events)::int e, (select count(*) from public.audit_logs)::int a`);
    const before = await counts();
    const first = await summary(owner);
    const second = await summary(owner);
    assert.deepEqual(await counts(), before);
    assert.deepEqual({ ...first, generated_at: null }, { ...second, generated_at: null });
  });
});
