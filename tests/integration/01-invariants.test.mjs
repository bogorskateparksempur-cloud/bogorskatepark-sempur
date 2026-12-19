// "Test the test": the reconciliation checks in helpers/invariants.mjs are only evidence if they actually fire on
// corrupted books. Each case below damages one fact of a healthy sale (bypassing the immutability triggers the way
// only a superuser/migration could) and asserts the matching check names that exact sale.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, ledgerViolations, openShift, seedSellableCatalog, seedStore, sellForCash } from './helpers/index.mjs';

describe('ledger invariants detect corruption', () => {
  let db;
  let store;
  let cashier;
  let sessionId;

  const corrupt = async (sql, params = []) => {
    const client = await db.pool.connect();
    try {
      await client.query('set session_replication_role = replica'); // skip immutability triggers, superuser only
      await client.query(sql, params);
    } finally {
      await client.query('reset session_replication_role').catch(() => {});
      client.release();
    }
  };
  const freshSale = async (quantity = 2, variantIndex = 0) => {
    const { draft } = await sellForCash(cashier, store, sessionId, [{ variantId: store.variants[variantIndex].id, quantity }]);
    return draft.sale_id;
  };
  const violationsFor = async (saleId) => (await ledgerViolations(db)).filter((violation) => violation.ref === saleId || violation.ref === 'sales').map((violation) => violation.check);

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 50 });
    sessionId = await openShift(db, store);
    cashier = db.as(store.users.cashier);
  });
  after(async () => {
    await db?.dispose();
  });

  test('healthy books report nothing', async () => {
    await freshSale();
    assert.deepEqual(await ledgerViolations(db), []);
  });

  test('a second stock deduction for the same sale is reported (double deduction)', async () => {
    const saleId = await freshSale();
    await corrupt(
      `insert into public.stock_ledger(organization_id, outlet_id, variant_id, lot_id, movement_type, quantity_delta, source_type, source_id, idempotency_key)
       select organization_id, outlet_id, variant_id, lot_id, movement_type, -1, source_type, source_id, 'tamper-' || gen_random_uuid()::text
         from public.stock_ledger where source_type = 'sale' and source_id = $1 limit 1`,
      [saleId]
    );
    assert.ok((await violationsFor(saleId)).some((name) => /double deduction/.test(name)));
  });

  test('a journal whose lines no longer add up to its header is reported', async () => {
    const saleId = await freshSale();
    // The header itself is guarded by a CHECK constraint (debit = credit) that even a superuser cannot bypass.
    await assert.rejects(
      corrupt(`update public.journal_entries set total_debit = total_debit + 1 where source_type = 'sale' and source_id = $1`, [saleId]),
      /journal_entries_check/
    );
    await corrupt(
      `update public.journal_lines set debit = debit + 1
        where journal_id in (select id from public.journal_entries where source_type = 'sale' and source_id = $1) and debit > 0`,
      [saleId]
    );
    const entry = (await ledgerViolations(db)).find((violation) => /journal entry balances/.test(violation.check));
    assert.ok(entry, 'tampered journal lines must be reported');
  });

  test('a paid sale without its journal is reported', async () => {
    const saleId = await freshSale();
    await corrupt(`delete from public.journal_lines where journal_id in (select id from public.journal_entries where source_type = 'sale' and source_id = $1)`, [saleId]);
    await corrupt(`delete from public.journal_entries where source_type = 'sale' and source_id = $1`, [saleId]);
    assert.ok((await violationsFor(saleId)).some((name) => /exactly one posted sale journal/.test(name)));
  });

  test('a paid sale whose verified payments differ from amount_due is reported (underpay)', async () => {
    const saleId = await freshSale();
    await corrupt(`update public.sale_payments set amount = amount - 1000 where sale_id = $1`, [saleId]);
    assert.ok((await violationsFor(saleId)).some((name) => /verified payments/.test(name)));
  });

  test('a broken 85:15 split is reported', async () => {
    const saleId = await freshSale();
    await corrupt(`update public.sales set store_share = store_share + 500 where id = $1`, [saleId]);
    assert.ok((await violationsFor(saleId)).some((name) => /85:15/.test(name)));
  });

  test('stock moved for a sale that is not paid is reported', async () => {
    const saleId = await freshSale();
    await corrupt(`update public.sales set status = 'cancelled' where id = $1`, [saleId]);
    assert.ok((await violationsFor(saleId)).some((name) => /no unpaid\/cancelled sale/.test(name)));
  });

  test('an oversold lot is reported', async () => {
    const saleId = await freshSale(2, 2); // dedicated variant: this case destroys its stock on purpose
    await corrupt(
      `insert into public.stock_ledger(organization_id, outlet_id, variant_id, lot_id, movement_type, quantity_delta, source_type, source_id, idempotency_key)
       select organization_id, outlet_id, variant_id, lot_id, 'sale', -100000, 'sale', source_id, 'tamper-' || gen_random_uuid()::text
         from public.stock_ledger where source_type = 'sale' and source_id = $1 limit 1`,
      [saleId]
    );
    const all = (await ledgerViolations(db)).map((violation) => violation.check);
    assert.ok(all.some((name) => /oversold/.test(name)));
  });
});
