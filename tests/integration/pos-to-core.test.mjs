// POS -> CORE: what the cashier terminal does must leave exactly the right facts in Management (CORE): one sale,
// one payment, one stock deduction, one balanced journal, the 85:15 split, an audit trail, and visibility that
// follows the role. The terminal side uses the same RPC names/arguments the POS contract module uses.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTestDatabase,
  formatViolations,
  ledgerViolations,
  newAttempt,
  openShift,
  posCalls,
  seedSellableCatalog,
  seedStore,
  sellForCash
} from './helpers/index.mjs';
import { fetchAll, readStock } from './helpers/cashier-reads.mjs';

describe('POS -> CORE: cashier transactions are reflected in Management', () => {
  let db;
  let store;
  let cashier;
  let posClient;
  let ownerClient;
  let sessionId;
  const [hitamM, hitamL] = [0, 1];

  const stockOf = async (variantId) => Number((await readStock(posClient, store.outlet.id)).find((row) => row.variant_id === variantId)?.available_qty ?? 0);
  const allSales = (client) =>
    fetchAll(() => client.from('sales').select('id,transaction_number,status,payment_state,amount_due,cashier_user_id').order('created_at').order('id'));

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 30 });
    sessionId = await openShift(db, store);
    cashier = db.as(store.users.cashier);
    posClient = db.client(store.users.cashier);
    ownerClient = db.client(store.users.owner);
  });
  after(async () => {
    await db?.dispose();
  });

  test('a cash sale leaves exactly one set of facts in CORE: sale, lines, payment, stock, journal, split, events, audit', async () => {
    const [a, b] = [store.variants[hitamM], store.variants[hitamL]];
    const beforeA = await stockOf(a.id);
    const beforeB = await stockOf(b.id);

    const { attempt, draft, payment, finalized } = await sellForCash(cashier, store, sessionId, [
      { variantId: a.id, quantity: 2 },
      { variantId: b.id, quantity: 1 }
    ]);
    assert.equal(Number(draft.amount_due), 2 * 85000 + 95000);
    assert.equal(draft.status, 'pending_payment');
    assert.equal(payment.payment_state, 'paid');
    assert.equal(finalized.status, 'paid');
    const saleId = draft.sale_id;

    // sale header as the owner sees it in CORE
    const sale = (await ownerClient.from('sales').select('*').eq('id', saleId).single()).data;
    assert.equal(sale.status, 'paid');
    assert.equal(sale.payment_state, 'paid');
    assert.equal(Number(sale.amount_due), 265000);
    assert.equal(Number(sale.brand_payable), 225250, '85% to the brand');
    assert.equal(Number(sale.store_share), 39750, '15% to the store');
    assert.equal(sale.cashier_user_id, store.users.cashier.id);
    assert.equal(sale.cashier_session_id, sessionId);
    assert.equal(sale.client_transaction_id, attempt.clientTransactionId, 'the terminal transaction id is traceable in CORE');
    assert.equal(sale.idempotency_key, attempt.draftKey);
    assert.ok(sale.paid_at);

    // lines carry a snapshot of the master data used at sale time
    const lines = (await ownerClient.from('sale_lines').select('variant_id,quantity,original_unit_price,customer_line_amount,sku_snapshot').eq('sale_id', saleId).order('sku_snapshot')).data;
    assert.equal(lines.length, 2);
    assert.deepEqual(lines.map((line) => [line.sku_snapshot, Number(line.quantity), Number(line.original_unit_price), Number(line.customer_line_amount)]), [
      [a.sku, 2, 85000, 170000],
      [b.sku, 1, 95000, 95000]
    ]);

    // exactly one verified payment
    const payments = (await ownerClient.from('sale_payments').select('tender_type,status,amount,verified_at').eq('sale_id', saleId)).data;
    assert.equal(payments.length, 1);
    assert.deepEqual([payments[0].tender_type, payments[0].status, Number(payments[0].amount)], ['cash', 'paid', 265000]);
    assert.ok(payments[0].verified_at);

    // stock: one deduction per line, and the terminal's own view moved by exactly the quantity sold
    const movements = await db.sql(
      `select variant_id, sum(quantity_delta)::int as qty, count(*)::int as rows from public.stock_ledger where source_type = 'sale' and source_id = $1 group by variant_id`,
      [saleId]
    );
    assert.deepEqual(Object.fromEntries(movements.map((row) => [row.variant_id, row.qty])), { [a.id]: -2, [b.id]: -1 });
    assert.equal(await stockOf(a.id), beforeA - 2);
    assert.equal(await stockOf(b.id), beforeB - 1);

    // accounting: one posted, balanced journal that splits the sale 85:15
    const journals = await db.sql(`select id, status, total_debit, total_credit from public.journal_entries where source_type = 'sale' and source_id = $1`, [saleId]);
    assert.equal(journals.length, 1);
    assert.equal(journals[0].status, 'posted');
    assert.equal(Number(journals[0].total_debit), 265000);
    assert.equal(Number(journals[0].total_credit), 265000);
    const journalLines = await db.sql(`select debit, credit from public.journal_lines where journal_id = $1 order by line_number`, [journals[0].id]);
    assert.deepEqual(journalLines.map((line) => [Number(line.debit), Number(line.credit)]), [[265000, 0], [0, 225250], [0, 39750]]);

    // traceability: an append-only lifecycle trail attributed to the cashier, plus the audited stock ledger rows
    const events = await db.sql(`select event_type, actor_user_id from public.sale_events where sale_id = $1 order by created_at, id`, [saleId]);
    assert.deepEqual(events.map((event) => event.event_type), ['created', 'payment_recorded', 'paid']);
    assert.ok(events.every((event) => event.actor_user_id === store.users.cashier.id), 'every event names the cashier who acted');
    const stockAudits = Number(await db.scalar(`select count(*) from public.audit_logs where table_name = 'stock_ledger' and after_data ->> 'source_id' = $1`, [saleId]));
    assert.equal(stockAudits, 2, 'each stock deduction is in the audit log and points back to the sale');
  });

  test('the terminal can only write through the RPC contract: direct writes to sale facts are refused, even for the owner', async () => {
    const saleId = (await ownerClient.from('sales').select('id').eq('status', 'paid').limit(1).single()).data.id;
    const attempts = [
      ['insert into public.sales(id) values (gen_random_uuid())', cashier],
      [`update public.sales set status = 'paid', amount_due = 1 where id = '${saleId}'`, cashier],
      [`delete from public.sales where id = '${saleId}'`, cashier],
      ['update public.sale_payments set amount = 1', cashier],
      ['delete from public.sale_lines', cashier],
      ['insert into public.stock_ledger default values', cashier],
      ['delete from public.journal_entries', cashier],
      [`update public.sales set status = 'paid' where id = '${saleId}'`, db.as(store.users.owner)],
      ['delete from public.sale_lines', db.as(store.users.owner)],
      ['insert into public.sale_events(sale_id) values (gen_random_uuid())', db.as(store.users.owner)]
    ];
    for (const [statement, session] of attempts) {
      const error = await session.query(statement).then(() => null, (e) => e);
      assert.equal(error?.code, '42501', `expected "permission denied" for: ${statement}`);
    }
    // and the facts are untouched
    const sale = (await ownerClient.from('sales').select('status,amount_due').eq('id', saleId).single()).data;
    assert.equal(sale.status, 'paid');
    assert.ok(Number(sale.amount_due) > 1);
  });

  test('visibility follows the role: owner and admin see every sale, a cashier only their own, and CORE revenue equals what the terminals sold', async () => {
    const secondSession = await openShift(db, store, store.users.cashier2, 50000);
    const other = await sellForCash(db.as(store.users.cashier2), store, secondSession, [{ variantId: store.variants[hitamL].id, quantity: 1 }]);
    const mine = await allSales(posClient);
    const theirs = await allSales(db.client(store.users.cashier2));
    const owners = await allSales(ownerClient);
    const admins = await allSales(db.client(store.users.admin));

    assert.ok(mine.every((sale) => sale.cashier_user_id === store.users.cashier.id), 'cashier 1 never sees cashier 2 sales');
    assert.deepEqual(theirs.map((sale) => sale.id), [other.draft.sale_id]);
    assert.equal(owners.length, mine.length + theirs.length, 'the owner sees both terminals');
    assert.equal(admins.length, owners.length);

    const paid = owners.filter((sale) => sale.status === 'paid');
    const revenue = paid.reduce((sum, sale) => sum + Number(sale.amount_due), 0);
    const journalDebits = Number(await db.scalar(`select coalesce(sum(total_debit), 0) from public.journal_entries where source_type = 'sale'`));
    assert.equal(journalDebits, revenue, 'accounting equals sales');
    const brandPayable = Number(await db.scalar(`select coalesce(sum(brand_payable), 0) from public.sales where status = 'paid'`));
    const storeShare = Number(await db.scalar(`select coalesce(sum(store_share), 0) from public.sales where status = 'paid'`));
    assert.equal(brandPayable + storeShare, revenue);
    assert.equal(Math.round(storeShare * 100) / 100, Math.round(revenue * 0.15 * 100) / 100, 'the locked 85:15 rule holds across the whole day');
  });

  test('shift rules: close is blocked while a sale awaits payment, expected cash = opening + cash sales, a shortage is recorded, replay still works after close', async () => {
    const user = store.users.cashier2;
    const session = db.as(user);
    // cashier2 already has a shift from the previous test; sell once more inside it
    const open = await db.one(`select id, opening_cash from public.cashier_sessions where cashier_user_id = $1 and status = 'open'`, [user.id]);
    assert.equal((await session.tryRpc('open_cashier_session', { p_outlet_id: store.outlet.id, p_opening_cash: 1, p_opening_note: null })).error?.message, 'An open cashier session already exists');

    const attempt = newAttempt();
    const pending = await posCalls.draft(session, store, open.id, attempt, [{ variantId: store.variants[hitamM].id, quantity: 1 }]);
    const blocked = await session.tryRpc('close_cashier_session', { p_session_id: open.id, p_closing_cash: 1, p_closing_note: null });
    assert.equal(blocked.error?.message, 'Cannot close session while sales await payment');

    await posCalls.cash(session, pending.sale_id, Number(pending.amount_due), attempt);
    const finalized = await posCalls.finalize(session, pending.sale_id);
    assert.equal(finalized.status, 'paid');

    const cashSales = Number(await db.scalar(`select coalesce(sum(sp.amount), 0) from public.sale_payments sp join public.sales s on s.id = sp.sale_id where s.cashier_session_id = $1 and sp.tender_type = 'cash' and sp.status = 'paid'`, [open.id]));
    const expected = Number(open.opening_cash) + cashSales;
    const closed = await session.rpc('close_cashier_session', { p_session_id: open.id, p_closing_cash: expected - 1000, p_closing_note: 'Kurang seribu' });
    assert.equal(Number(closed.expected_cash), expected);
    assert.equal(Number(closed.cash_variance), -1000, 'a shortage is recorded, not hidden and not blocking');
    assert.equal(closed.status, 'closed');

    const replay = await posCalls.finalize(session, pending.sale_id);
    assert.equal(replay.replayed, true, 'a lost response can be retried after the shift closed');
    assert.equal(Number(await db.scalar(`select count(*) from public.stock_ledger where source_type = 'sale' and source_id = $1`, [pending.sale_id])), 1, 'and it did not deduct stock again');
    const afterClose = await posCalls.draft(session, store, open.id, newAttempt(), [{ variantId: store.variants[hitamM].id, quantity: 1 }]).catch((error) => error);
    assert.equal(afterClose.code, '42501', 'a closed shift cannot take new sales');
  });

  test('non-cash (QRIS) crosses both apps: the terminal records an unverified attempt, only the owner can reconcile it in CORE, then the sale completes exactly once', async () => {
    const owner = db.as(store.users.owner);
    const variant = store.variants[hitamM];
    const before = await stockOf(variant.id);
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    const recorded = await posCalls.nonCash(cashier, draft.sale_id, 'qris', Number(draft.amount_due), attempt, 'QRIS-REF-001');
    assert.equal(recorded.payment_state, 'unknown');
    assert.equal(Number(recorded.verified_total), 0, 'the terminal cannot verify a QRIS payment itself');

    assert.equal((await posCalls.finalize(cashier, draft.sale_id).catch((e) => e)).message, 'Unresolved payment attempt must be reconciled before finalization');
    assert.equal(await stockOf(variant.id), before, 'nothing is deducted for an unverified payment');
    assert.equal((await cashier.tryRpc('close_cashier_session', { p_session_id: sessionId, p_closing_cash: 1, p_closing_note: null })).error?.message, 'Cannot close session while sales await payment');

    const evidence = `${store.org}/sale-payment/${draft.sale_id}/proof.jpg`;
    await db.sql(`insert into storage.objects(bucket_id, name) values ('financial-evidence', $1)`, [evidence]);
    const reconcileArgs = {
      p_payment_id: recorded.payment_id,
      p_resolution_status: 'paid',
      p_provider_reference: 'QRIS-REF-001',
      p_verification_source: 'merchant_dashboard',
      p_evidence_path: evidence,
      p_resolution_note: 'Cocok dengan mutasi merchant',
      p_idempotency_key: 'reconcile-key-qris-0001'
    };
    assert.equal((await cashier.tryRpc('reconcile_unknown_sale_payment', reconcileArgs)).error?.message, 'Owner authorization required', 'a cashier can never verify their own payment');
    const reconciled = await owner.rpc('reconcile_unknown_sale_payment', reconcileArgs);
    assert.equal(Number(reconciled.verified_total), Number(draft.amount_due));
    assert.equal((await owner.rpc('reconcile_unknown_sale_payment', reconcileArgs)).replayed, true, 'a retried reconciliation is a replay, not a second verification');

    // the facts as they are: the payment row stays "unknown"; the verdict lives in the owner-only reconciliation record
    const row = (await db.sql(`select status, verified_at from public.sale_payments where id = $1`, [recorded.payment_id]))[0];
    assert.equal(row.status, 'unknown');
    assert.equal(row.verified_at, null);
    assert.equal((await posClient.from('sale_payment_reconciliations').select('id')).data.length, 0, 'a cashier terminal cannot read reconciliations');
    assert.equal((await posClient.from('sale_payments').select('status').eq('sale_id', draft.sale_id)).data[0].status, 'unknown', 'so the terminal still sees "unknown" for a payment CORE counts as paid');

    const done = await posCalls.finalize(cashier, draft.sale_id);
    assert.equal(done.status, 'paid');
    assert.equal(await stockOf(variant.id), before - 1, 'stock moves once, at finalization');
    assert.equal(Number(await db.scalar(`select count(*) from public.journal_entries where source_type = 'sale' and source_id = $1`, [draft.sale_id])), 1);
  });

  test('a failed non-cash attempt never counts: after the owner reconciles it as failed the customer can pay cash and the sale completes with only the cash verified', async () => {
    const owner = db.as(store.users.owner);
    const variant = store.variants[hitamL];
    const first = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, first, [{ variantId: variant.id, quantity: 1 }]);
    const qris = await posCalls.nonCash(cashier, draft.sale_id, 'qris', Number(draft.amount_due), first, 'QRIS-REF-FAILED');
    const evidence = `${store.org}/sale-payment/${draft.sale_id}/failed.jpg`;
    await db.sql(`insert into storage.objects(bucket_id, name) values ('financial-evidence', $1)`, [evidence]);
    await owner.rpc('reconcile_unknown_sale_payment', {
      p_payment_id: qris.payment_id,
      p_resolution_status: 'failed',
      p_provider_reference: null,
      p_verification_source: 'merchant_dashboard',
      p_evidence_path: evidence,
      p_resolution_note: 'Tidak ada dana masuk di mutasi',
      p_idempotency_key: 'reconcile-key-failed-01'
    });
    assert.ok((await posCalls.finalize(cashier, draft.sale_id).catch((e) => e)) instanceof Error, 'a failed attempt does not pay the sale');

    const second = newAttempt();
    await posCalls.cash(cashier, draft.sale_id, Number(draft.amount_due), second);
    assert.equal((await posCalls.finalize(cashier, draft.sale_id)).status, 'paid');
    const verified = await db.sql(
      `select sp.tender_type, sp.status from public.sale_payments sp where sp.sale_id = $1 order by sp.created_at, sp.id`,
      [draft.sale_id]
    );
    assert.deepEqual(verified.map((payment) => [payment.tender_type, payment.status]), [['qris', 'unknown'], ['cash', 'paid']]);
  });

  test('an abandoned draft is cancelled by the owner without touching stock or the books', async () => {
    const variant = store.variants[hitamM];
    const before = await stockOf(variant.id);
    const draft = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 3 }]);
    assert.equal((await cashier.tryRpc('cancel_unpaid_sale', { p_sale_id: draft.sale_id, p_reason: 'Pelanggan batal membeli' })).error?.message, 'Owner authorization required');
    const cancelled = await db.as(store.users.owner).rpc('cancel_unpaid_sale', { p_sale_id: draft.sale_id, p_reason: 'Pelanggan batal membeli' });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(await stockOf(variant.id), before);
    assert.equal(Number(await db.scalar(`select count(*) from public.journal_entries where source_type = 'sale' and source_id = $1`, [draft.sale_id])), 0);
    assert.equal((await posClient.from('sales').select('status').eq('id', draft.sale_id).single()).data.status, 'cancelled', 'the terminal sees the cancellation');
  });

  test('after every scenario the books reconcile (journals, payments, stock, split, identities)', async () => {
    const violations = await ledgerViolations(db);
    assert.deepEqual(violations, [], `ledger violations:\n${formatViolations(violations)}`);
  });
});
