// The server decides the amount. A terminal whose catalog is minutes old (price changed in CORE meanwhile) must be
// able to notice that before it takes money. This file proves what the server does when a stale terminal does NOT
// check, and what facts a terminal can read to check (the contract the POS guard in the cashier app relies on).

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
  seedStore
} from './helpers/index.mjs';

describe('server authority over amounts', () => {
  let db;
  let store;
  let cashier;
  let owner;
  let sessionId;
  let reader;

  const changePrice = (variantId, price, reason) =>
    owner.rpc('add_variant_price', { p_variant_id: variantId, p_selling_price: price, p_effective_from: new Date().toISOString(), p_change_reason: reason });

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 20 });
    sessionId = await openShift(db, store);
    cashier = db.as(store.users.cashier);
    owner = db.as(store.users.owner);
    reader = db.client(store.users.cashier);
  });
  after(async () => {
    await db?.dispose();
  });

  test('price rose after the terminal loaded it: paying the stale total leaves a stuck partial payment, and only paying the server remainder completes it', async () => {
    const variant = store.variants[0]; // the terminal still shows 85,000
    await changePrice(variant.id, 95000, 'Kenaikan harga');
    const staleTotal = 85000;
    const attempt = newAttempt();

    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    assert.equal(Number(draft.amount_due), 95000, 'the server prices the sale with the current price');
    assert.notEqual(Number(draft.amount_due), staleTotal, 'a terminal that compares the two notices the change before taking money');

    // what a terminal that trusts its own total does
    const partial = await posCalls.cash(cashier, draft.sale_id, staleTotal, attempt);
    assert.equal(partial.payment_state, 'pending');
    assert.equal(Number(partial.verified_total), staleTotal);
    assert.equal(Number(partial.amount_due), 95000);
    const refused = await posCalls.finalize(cashier, draft.sale_id).catch((error) => error);
    assert.match(refused.message, /Verified tender total must equal sale amount exactly/);

    // and the consequences for the shop: the sale is stuck, the shift cannot close and the owner cannot cancel it
    assert.equal((await reader.from('sales').select('status').eq('id', draft.sale_id).single()).data.status, 'pending_payment');
    assert.match((await cashier.tryRpc('close_cashier_session', { p_session_id: sessionId, p_closing_cash: 1, p_closing_note: null })).error?.message ?? '', /Cannot close session while sales await payment/);
    assert.match((await owner.tryRpc('cancel_unpaid_sale', { p_sale_id: draft.sale_id, p_reason: 'Harga naik saat transaksi' })).error?.message ?? '', /reconcile before cancellation/);

    // the safe way out: pay exactly what the server says is still owed (a NEW payment identity), then finalize
    const remainder = Number(partial.amount_due) - Number(partial.verified_total);
    assert.equal(remainder, 10000);
    const topUp = await posCalls.cash(cashier, draft.sale_id, remainder, { ...attempt, paymentKey: newAttempt().paymentKey });
    assert.equal(topUp.payment_state, 'paid');
    assert.equal((await posCalls.finalize(cashier, draft.sale_id)).status, 'paid');
  });

  test('price dropped after the terminal loaded it: paying the stale total is refused, nothing is recorded, and the server amount completes the sale', async () => {
    const variant = store.variants[1]; // the terminal still shows 95,000
    await changePrice(variant.id, 80000, 'Diskon harga');
    const staleTotal = 95000;
    const attempt = newAttempt();

    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    assert.equal(Number(draft.amount_due), 80000);
    const refused = await posCalls.cash(cashier, draft.sale_id, staleTotal, attempt).catch((error) => error);
    assert.match(refused.message, /Tender total would exceed amount due/);
    assert.equal(Number(await db.scalar(`select count(*) from public.sale_payments where sale_id = $1`, [draft.sale_id])), 0, 'no money is recorded for a refused payment');

    // the payment key was never bound to the refused amount, so the retry with the right amount can reuse it
    const paid = await posCalls.cash(cashier, draft.sale_id, Number(draft.amount_due), attempt);
    assert.equal(paid.payment_state, 'paid');
    assert.equal((await posCalls.finalize(cashier, draft.sale_id)).status, 'paid');
  });

  test('a replayed draft carries no amount: the terminal has to read the sale row it is allowed to see', async () => {
    const variant = store.variants[2];
    const attempt = newAttempt();
    const first = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 2 }]);
    const replay = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 2 }]);
    assert.equal(first.replayed, false);
    assert.equal(Number(first.amount_due), 2 * variant.price);
    assert.equal(replay.replayed, true);
    assert.equal(replay.amount_due, undefined, 'the replay response has no amount');

    const row = (await reader.from('sales').select('amount_due,subtotal,status,payment_state').eq('id', replay.sale_id).single()).data;
    assert.equal(Number(row.amount_due), Number(first.amount_due), 'the sale row is the durable source of the amount');
    assert.equal(row.status, 'pending_payment');

    const lines = (await reader.from('sale_lines').select('variant_id,quantity,original_unit_price,customer_line_amount,sku_snapshot').eq('sale_id', replay.sale_id)).data;
    assert.deepEqual(
      lines.map((line) => [line.variant_id, Number(line.quantity), Number(line.original_unit_price), Number(line.customer_line_amount)]),
      [[variant.id, 2, variant.price, 2 * variant.price]],
      'the lines the server priced are readable, so the receipt can be built from them instead of from the terminal cart'
    );
    await owner.rpc('cancel_unpaid_sale', { p_sale_id: replay.sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('a mixed cart is priced line by line at the current prices and the total equals the sum of the server lines', async () => {
    const [a, b, c] = store.variants;
    const attempt = newAttempt();
    const draft = await posCalls.draft(cashier, store, sessionId, attempt, [
      { variantId: a.id, quantity: 1 },
      { variantId: b.id, quantity: 2 },
      { variantId: c.id, quantity: 3 }
    ]);
    const lines = (await reader.from('sale_lines').select('quantity,original_unit_price,customer_line_amount').eq('sale_id', draft.sale_id)).data;
    const sum = lines.reduce((total, line) => total + Number(line.customer_line_amount), 0);
    assert.equal(sum, Number(draft.amount_due));
    assert.equal(Number(draft.amount_due), 95000 + 2 * 80000 + 3 * 125000, 'current prices: 95,000 (raised), 80,000 (lowered), 125,000 (unchanged)');
    await posCalls.cash(cashier, draft.sale_id, Number(draft.amount_due), attempt);
    assert.equal((await posCalls.finalize(cashier, draft.sale_id)).status, 'paid');
  });

  test('the books reconcile after price changes in the middle of sales', async () => {
    const violations = await ledgerViolations(db);
    assert.deepEqual(violations, [], `ledger violations:\n${formatViolations(violations)}`);
  });
});
