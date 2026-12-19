// Retries and races: the failure modes the sync design must survive (lost responses, double taps, two terminals
// acting at once). Whatever the interleaving, the facts must be recorded once: one sale, one payment, one stock
// deduction, one journal; never an overpayment or negative stock.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProduct,
  createTestDatabase,
  formatViolations,
  ledgerViolations,
  newAttempt,
  openShift,
  posCalls,
  receiveStock,
  seedSellableCatalog,
  seedStore
} from './helpers/index.mjs';

const describeOutcome = (settled) =>
  settled.map((result) => (result.status === 'fulfilled' ? `ok(replayed=${result.value.replayed ?? false})` : `error(${result.reason.code ?? ''}: ${result.reason.message})`));
const fulfilled = (settled) => settled.filter((result) => result.status === 'fulfilled').map((result) => result.value);
const rejected = (settled) => settled.filter((result) => result.status === 'rejected').map((result) => result.reason);

describe('idempotency: repeating a request never creates a second fact', () => {
  let db;
  let store;
  let cashier;
  let sessionId;

  const countFor = async (saleId) => ({
    sales: Number(await db.scalar(`select count(*) from public.sales where id = $1`, [saleId])),
    payments: Number(await db.scalar(`select count(*) from public.sale_payments where sale_id = $1`, [saleId])),
    stock: Number(await db.scalar(`select count(*) from public.stock_ledger where source_type = 'sale' and source_id::text = $1::text`, [saleId])),
    journals: Number(await db.scalar(`select count(*) from public.journal_entries where source_type = 'sale' and source_id::text = $1::text`, [saleId]))
  });

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 40 });
    sessionId = await openShift(db, store);
    cashier = db.as(store.users.cashier);
  });
  after(async () => {
    await db?.dispose();
  });

  test('draft: the same key returns the same sale; a different payload, another cashier or a reused client id is refused', async () => {
    const [a, b] = store.variants;
    const attempt = newAttempt();
    const first = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: a.id, quantity: 1 }]);
    const again = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: a.id, quantity: 1 }]);
    assert.equal(first.replayed, false);
    assert.equal(again.replayed, true);
    assert.equal(again.sale_id, first.sale_id);
    assert.equal(again.transaction_number, first.transaction_number);

    for (const lines of [[{ variantId: a.id, quantity: 2 }], [{ variantId: b.id, quantity: 1 }]]) {
      const error = await posCalls.draft(cashier, store, sessionId, attempt, lines).catch((e) => e);
      assert.equal(error.code, '22023');
      assert.match(error.message, /already bound to a different sale-line payload/);
    }

    const reusedClientId = await posCalls.draft(cashier, store, sessionId, { ...newAttempt(), clientTransactionId: attempt.clientTransactionId }, [{ variantId: a.id, quantity: 1 }]).catch((e) => e);
    assert.equal(reusedClientId.code, '23505');
    assert.match(reusedClientId.message, /Client transaction ID is already bound/);

    const otherSession = await openShift(db, store, store.users.cashier2, 10000);
    const stolen = await posCalls.draft(db.as(store.users.cashier2), store, otherSession, attempt, [{ variantId: a.id, quantity: 1 }]).catch((e) => e);
    assert.equal(stolen.code, '42501', 'a key belongs to one cashier, one session and one outlet');

    assert.equal(Number(await db.scalar(`select count(*) from public.sales where idempotency_key = $1`, [attempt.draftKey])), 1);
    await db.as(store.users.owner).rpc('cancel_unpaid_sale', { p_sale_id: first.sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('payment: the same key replays the same payment; another amount under that key is refused; a second key cannot overpay', async () => {
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: store.variants[0].id, quantity: 1 }]);
    const amount = Number(draft.amount_due);
    const first = await posCalls.cash(cashier, draft.sale_id, amount, attempt);
    const again = await posCalls.cash(cashier, draft.sale_id, amount, attempt);
    assert.equal(first.replayed, false);
    assert.equal(again.replayed, true);
    assert.equal(again.payment_id, first.payment_id);

    const changed = await posCalls.cash(cashier, draft.sale_id, amount - 1, attempt).catch((e) => e);
    assert.equal(changed.code, '22023');
    assert.match(changed.message, /already bound to a different payment request/);

    const overpay = await posCalls.cash(cashier, draft.sale_id, 1, { ...attempt, paymentKey: newAttempt().paymentKey }).catch((e) => e);
    assert.match(overpay.message, /Tender total would exceed amount due/);
    assert.equal((await countFor(draft.sale_id)).payments, 1);

    await posCalls.finalize(cashier, draft.sale_id);
  });

  test('finalize: a replay returns the same paid sale without deducting or posting twice, and a paid sale accepts no further payments', async () => {
    const variant = store.variants[1];
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 2 }]);
    await posCalls.cash(cashier, draft.sale_id, Number(draft.amount_due), attempt);
    const first = await posCalls.finalize(cashier, draft.sale_id);
    const again = await posCalls.finalize(cashier, draft.sale_id);
    const third = await posCalls.finalize(cashier, draft.sale_id);
    assert.deepEqual([first.replayed, again.replayed, third.replayed], [false, true, true]);
    assert.equal(first.status, 'paid');
    assert.deepEqual(await countFor(draft.sale_id), { sales: 1, payments: 1, stock: 1, journals: 1 });
    assert.equal(Number(await db.scalar(`select -sum(quantity_delta) from public.stock_ledger where source_type = 'sale' and source_id::text = $1::text`, [draft.sale_id])), 2);

    const late = await posCalls.cash(cashier, draft.sale_id, 1, newAttempt()).catch((e) => e);
    assert.match(late.message, /Sale is not awaiting payment/);
    const replayedDraft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 2 }]);
    assert.equal(replayedDraft.status, 'paid', 'replaying the draft of a finished sale reports it as paid and creates nothing');
    assert.equal(replayedDraft.sale_id, draft.sale_id);
  });

  test('lost responses: re-running the whole checkout with the same identities converges on one sale, one payment, one deduction', async () => {
    const attempt = newAttempt();
    const lines = [{ variantId: store.variants[0].id, quantity: 1 }, { variantId: store.variants[2].id, quantity: 1 }];
    const run = async () => {
      const draft = await posCalls.draft(cashier, store, sessionId, attempt, lines);
      const payment = await posCalls.cash(cashier, draft.sale_id, 85000 + 125000, attempt);
      const sale = await posCalls.finalize(cashier, draft.sale_id);
      return { draft, payment, sale };
    };
    const first = await run();
    const second = await run().catch((error) => error);
    // the second pass may be refused once the sale is paid (a payment on a closed sale) but it must never create anything
    if (!(second instanceof Error)) assert.equal(second.draft.sale_id, first.draft.sale_id);
    assert.deepEqual(await countFor(first.draft.sale_id), { sales: 1, payments: 1, stock: 2, journals: 1 });
  });

  test('another cashier cannot pay, finalize or reconcile a sale that is not theirs', async () => {
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: store.variants[0].id, quantity: 1 }]);
    const intruder = db.as(store.users.cashier2);
    const pay = await posCalls.cash(intruder, draft.sale_id, Number(draft.amount_due), newAttempt()).catch((e) => e);
    const fin = await posCalls.finalize(intruder, draft.sale_id).catch((e) => e);
    assert.ok(pay instanceof Error, 'payment on another cashier\'s sale is refused');
    assert.ok(fin instanceof Error, 'finalizing another cashier\'s sale is refused');
    assert.deepEqual(await countFor(draft.sale_id), { sales: 1, payments: 0, stock: 0, journals: 0 });
    await db.as(store.users.owner).rpc('cancel_unpaid_sale', { p_sale_id: draft.sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('the books reconcile after all the retries', async () => {
    const violations = await ledgerViolations(db);
    assert.deepEqual(violations, [], `ledger violations:\n${formatViolations(violations)}`);
  });
});

describe('concurrency: simultaneous requests never duplicate, overpay or oversell', () => {
  let db;
  let store;
  let c1;
  let c2;
  let s1;
  let s2;

  const stockLedgerSum = async (variantId) => Number(await db.scalar(`select coalesce(sum(quantity_delta), 0) from public.stock_ledger where variant_id = $1`, [variantId]));

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 40 });
    s1 = await openShift(db, store);
    s2 = await openShift(db, store, store.users.cashier2, 50000);
    c1 = db.as(store.users.cashier);
    c2 = db.as(store.users.cashier2);
  });
  after(async () => {
    await db?.dispose();
  });

  test('8 simultaneous drafts with the same key produce exactly one sale (the rest are replays)', async () => {
    const attempt = newAttempt();
    const settled = await Promise.allSettled(Array.from({ length: 8 }, () => posCalls.draft(c1, store, s1, attempt, [{ variantId: store.variants[1].id, quantity: 1 }])));
    assert.equal(rejected(settled).length, 0, describeOutcome(settled).join('\n'));
    assert.equal(new Set(fulfilled(settled).map((draft) => draft.sale_id)).size, 1);
    assert.equal(fulfilled(settled).filter((draft) => !draft.replayed).length, 1, 'exactly one request created it');
    assert.equal(Number(await db.scalar(`select count(*) from public.sales where idempotency_key = $1`, [attempt.draftKey])), 1);
    await db.as(store.users.owner).rpc('cancel_unpaid_sale', { p_sale_id: fulfilled(settled)[0].sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('6 simultaneous payments with the same key record one payment', async () => {
    const attempt = newAttempt();
    const draft = await posCalls.draft(c1, store, s1, attempt, [{ variantId: store.variants[1].id, quantity: 1 }]);
    const settled = await Promise.allSettled(Array.from({ length: 6 }, () => posCalls.cash(c1, draft.sale_id, Number(draft.amount_due), attempt)));
    assert.equal(rejected(settled).length, 0, describeOutcome(settled).join('\n'));
    assert.equal(new Set(fulfilled(settled).map((payment) => payment.payment_id)).size, 1);
    assert.equal(Number(await db.scalar(`select count(*) from public.sale_payments where sale_id = $1`, [draft.sale_id])), 1);
    await posCalls.finalize(c1, draft.sale_id);
  });

  test('6 simultaneous full payments with different keys: exactly one is accepted, the rest are refused as overpayment', async () => {
    const attempt = newAttempt();
    const draft = await posCalls.draft(c1, store, s1, attempt, [{ variantId: store.variants[1].id, quantity: 1 }]);
    const settled = await Promise.allSettled(Array.from({ length: 6 }, () => posCalls.cash(c1, draft.sale_id, Number(draft.amount_due), { ...attempt, paymentKey: newAttempt().paymentKey })));
    assert.equal(fulfilled(settled).length, 1, describeOutcome(settled).join('\n'));
    assert.ok(rejected(settled).every((error) => /Tender total would exceed amount due/.test(error.message)), describeOutcome(settled).join('\n'));
    const total = Number(await db.scalar(`select sum(amount) from public.sale_payments where sale_id = $1`, [draft.sale_id]));
    assert.equal(total, Number(draft.amount_due), 'the customer is never charged twice');
    await posCalls.finalize(c1, draft.sale_id);
  });

  test('6 simultaneous finalizations deduct stock and post the journal once', async () => {
    const variant = store.variants[2];
    const before = await stockLedgerSum(variant.id);
    const attempt = newAttempt();
    const draft = await posCalls.draft(c1, store, s1, attempt, [{ variantId: variant.id, quantity: 3 }]);
    await posCalls.cash(c1, draft.sale_id, Number(draft.amount_due), attempt);
    const settled = await Promise.allSettled(Array.from({ length: 6 }, () => posCalls.finalize(c1, draft.sale_id)));
    assert.equal(rejected(settled).length, 0, describeOutcome(settled).join('\n'));
    assert.equal(fulfilled(settled).filter((sale) => !sale.replayed).length, 1, 'only one request actually finalized it');
    assert.equal(await stockLedgerSum(variant.id), before - 3, 'stock fell by the quantity sold, once');
    assert.equal(Number(await db.scalar(`select count(*) from public.journal_entries where source_type = 'sale' and source_id::text = $1::text`, [draft.sale_id])), 1);
  });

  test('two terminals selling in parallel: every sale lands once and stock falls by exactly what was sold', async () => {
    const plan = Array.from({ length: 12 }, (_, index) => ({
      cashier: index % 2 === 0 ? c1 : c2,
      session: index % 2 === 0 ? s1 : s2,
      variant: store.variants[index % 3],
      quantity: 1 + (index % 2)
    }));
    const before = Object.fromEntries(await Promise.all(store.variants.map(async (variant) => [variant.id, await stockLedgerSum(variant.id)])));
    const sold = await Promise.all(
      plan.map(async (step) => {
        const attempt = newAttempt();
        const draft = await posCalls.draft(step.cashier, store, step.session, attempt, [{ variantId: step.variant.id, quantity: step.quantity }]);
        await posCalls.cash(step.cashier, draft.sale_id, Number(draft.amount_due), attempt);
        const sale = await posCalls.finalize(step.cashier, draft.sale_id);
        return { variantId: step.variant.id, quantity: step.quantity, status: sale.status };
      })
    );
    assert.ok(sold.every((sale) => sale.status === 'paid'));
    for (const variant of store.variants) {
      const expected = sold.filter((sale) => sale.variantId === variant.id).reduce((sum, sale) => sum + sale.quantity, 0);
      assert.equal(before[variant.id] - (await stockLedgerSum(variant.id)), expected, `stock for ${variant.name}`);
    }
  });

  test('KNOWN LIMITATION R1: two sales for the last unit - stock never goes negative and only one completes; the other keeps the customer\'s cash and is stuck until stock is added', async () => {
    const product = await createProduct(db, store, { name: 'Satu Unit', variants: [{ name: 'Tunggal', price: 50000 }] });
    const variant = product.variants[0];
    await receiveStock(db, store, [{ variantId: variant.id, qty: 1 }]);
    const a1 = newAttempt();
    const a2 = newAttempt();
    // drafts do not reserve stock, so both terminals are allowed to start the sale
    const d1 = await posCalls.draft(c1, store, s1, a1, [{ variantId: variant.id, quantity: 1 }]);
    const d2 = await posCalls.draft(c2, store, s2, a2, [{ variantId: variant.id, quantity: 1 }]);
    await Promise.all([posCalls.cash(c1, d1.sale_id, 50000, a1), posCalls.cash(c2, d2.sale_id, 50000, a2)]);
    const settled = await Promise.allSettled([posCalls.finalize(c1, d1.sale_id), posCalls.finalize(c2, d2.sale_id)]);

    assert.equal(fulfilled(settled).length, 1, `exactly one finalization wins: ${describeOutcome(settled).join(' | ')}`);
    assert.match(rejected(settled)[0].message, /stock changed before finalization/);
    assert.equal(await stockLedgerSum(variant.id), 0, 'stock is exactly zero: no oversell, no double deduction');

    const [winner, loser] = fulfilled(settled).length && settled[0].status === 'fulfilled' ? [d1, d2] : [d2, d1];
    const loserSession = loser === d1 ? { client: c1, id: s1 } : { client: c2, id: s2 };
    const rows = await db.sql(`select id, status, payment_state from public.sales where id = any($1::uuid[]) order by status`, [[winner.sale_id, loser.sale_id]]);
    assert.deepEqual(rows.map((row) => [row.id, row.status]).sort(), [[winner.sale_id, 'paid'], [loser.sale_id, 'pending_payment']].sort());

    // what the operator hits today: no in-app way to refund or cancel it, and the shift cannot close
    const cancel = await db.as(store.users.owner).tryRpc('cancel_unpaid_sale', { p_sale_id: loser.sale_id, p_reason: 'Stok habis, uang dikembalikan' });
    assert.match(cancel.error?.message ?? '', /reconcile before cancellation/);
    const close = await loserSession.client.tryRpc('close_cashier_session', { p_session_id: loserSession.id, p_closing_cash: 1, p_closing_note: null });
    assert.match(close.error?.message ?? '', /Cannot close session while sales await payment/);

    // the supported way out today: the owner/staff make the stock real again, then the sale finalizes and can be reversed through a customer return
    await receiveStock(db, store, [{ variantId: variant.id, qty: 1 }]);
    assert.equal((await posCalls.finalize(loserSession.client, loser.sale_id)).status, 'paid');
    assert.equal(await stockLedgerSum(variant.id), 0);
  });

  test('after all the parallel traffic the books reconcile', async () => {
    const violations = await ledgerViolations(db);
    assert.deepEqual(violations, [], `ledger violations:\n${formatViolations(violations)}`);
  });
});
