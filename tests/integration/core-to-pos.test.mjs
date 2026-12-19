// CORE -> POS: what Management (CORE) changes must show up on the cashier terminal, and where the server must
// refuse a terminal that is working from stale data. The "terminal" here reads through the PostgREST double as a
// real cashier (RLS, grants, max-rows), using only the read models the contract publishes.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBrand,
  createProduct,
  createTestDatabase,
  formatViolations,
  ledgerViolations,
  newAttempt,
  openShift,
  posCalls,
  receiveStock,
  seedSellableCatalog,
  seedStore,
  sellForCash
} from './helpers/index.mjs';
import { activePriceFor, readCatalog, readStock, sellableVariants } from './helpers/cashier-reads.mjs';

describe('CORE -> POS: Management changes reach the cashier terminal', () => {
  let db;
  let store;
  let cashier;
  let client;
  let sessionId;

  const stockOf = async (variantId) => Number((await readStock(client, store.outlet.id)).find((row) => row.variant_id === variantId)?.available_qty ?? 0);
  const sellableIds = async () => sellableVariants(await readCatalog(client)).map((variant) => variant.id);

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 10 });
    sessionId = await openShift(db, store);
    cashier = db.as(store.users.cashier);
    client = db.client(store.users.cashier);
  });
  after(async () => {
    await db?.dispose();
  });

  test('the contract publishes read models and a cashier can select every promised column (RLS + grants allow it)', async () => {
    const contract = await cashier.rpc('get_pos_integration_contract');
    assert.equal(contract.contract_id, 'bcm.pos');
    assert.ok(contract.schema_revision >= 25);
    assert.equal(contract.business_rules.brand_share_percent, 85);
    assert.equal(contract.business_rules.store_share_percent, 15);
    const models = Object.entries(contract.read_models);
    assert.ok(models.length >= 10, 'the contract lists the read models the terminal depends on');
    for (const [name, columns] of models) {
      const { error } = await client.from(name).select(columns.join(',')).limit(1);
      assert.equal(error, null, `read model ${name} must be selectable by a cashier: ${error?.message}`);
    }
  });

  test('a brand-new product appears with its price, is NOT sellable without stock, and becomes sellable once stock is received and inspected', async () => {
    const before = await readCatalog(client);
    const topi = await createProduct(db, store, { name: 'Topi Uji', category: 'Aksesoris', variants: [{ name: 'All Size', price: 55000, barcode: '8990000000017' }] });
    const [variant] = topi.variants;

    const after = await readCatalog(client);
    assert.equal(after.variants.length, before.variants.length + 1, 'the terminal sees the new variant without any redeploy');
    assert.equal(after.variants.find((row) => row.id === variant.id).barcode, '8990000000017');
    assert.equal(after.products.find((row) => row.id === topi.id).category, 'Aksesoris');
    assert.equal(Number(activePriceFor(after.prices, variant.id).selling_price), 55000);
    assert.equal(await stockOf(variant.id), 0, 'no stock row yet: the terminal must not offer it');

    const refused = await cashier.tryRpc('create_sale_draft_pos', {
      p_outlet_id: store.outlet.id,
      p_client_transaction_id: newAttempt().clientTransactionId,
      p_idempotency_key: newAttempt().draftKey,
      p_lines: [{ variant_id: variant.id, quantity: 1, discount_amount: 0, discount_approval_id: null }],
      p_cashier_session_id: sessionId
    });
    assert.match(refused.error?.message ?? '', /Insufficient unexpired inspected stock/);

    await receiveStock(db, store, [{ variantId: variant.id, qty: 5 }]);
    assert.equal(await stockOf(variant.id), 5, 'received + inspected units become sellable immediately');
    const draft = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 5 }]);
    assert.equal(Number(draft.amount_due), 275000);
    await db.as(store.users.owner).rpc('cancel_unpaid_sale', { p_sale_id: draft.sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('an approved price change reaches the terminal, the server prices the sale with it, and a future-dated price is not applied early', async () => {
    const { variants: [variant] } = await createProduct(db, store, { name: 'Harga Uji', variants: [{ name: 'Satu', price: 85000 }] });
    await receiveStock(db, store, [{ variantId: variant.id, qty: 10 }]);
    const owner = db.as(store.users.owner);

    await owner.rpc('add_variant_price', { p_variant_id: variant.id, p_selling_price: 90000, p_effective_from: new Date().toISOString(), p_change_reason: 'Kenaikan harga' });
    let catalog = await readCatalog(client);
    assert.equal(Number(activePriceFor(catalog.prices, variant.id).selling_price), 90000);
    assert.equal(Number((await cashier.rows('select selling_price from public.variant_active_prices where variant_id = $1', [variant.id]))[0].selling_price), 90000);
    const repriced = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 1 }]);
    assert.equal(Number(repriced.amount_due), 90000, 'the server prices the draft with the new price');

    const inOneHour = new Date(Date.now() + 3600_000).toISOString();
    await owner.rpc('add_variant_price', { p_variant_id: variant.id, p_selling_price: 99000, p_effective_from: inOneHour, p_change_reason: 'Harga terjadwal' });
    catalog = await readCatalog(client);
    assert.equal(Number(activePriceFor(catalog.prices, variant.id).selling_price), 90000, 'a scheduled price is visible but not yet in effect');
    assert.equal(Number(activePriceFor(catalog.prices, variant.id, Date.now() + 2 * 3600_000).selling_price), 99000, 'it takes over on its effective time');
    const stillOld = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 1 }]);
    assert.equal(Number(stillOld.amount_due), 90000);

    const backdated = await owner.tryRpc('add_variant_price', { p_variant_id: variant.id, p_selling_price: 1000, p_effective_from: new Date(Date.now() - 86400_000).toISOString(), p_change_reason: 'Mundur' });
    assert.match(backdated.error?.message ?? '', /later than the latest recorded price/, 'history is append-only; a price cannot be slipped into the past');
    assert.equal((await cashier.tryRpc('add_variant_price', { p_variant_id: variant.id, p_selling_price: 1, p_effective_from: inOneHour, p_change_reason: 'x' })).error?.code, '42501', 'only the owner sets prices');
    for (const sale of [repriced, stillOld]) await owner.rpc('cancel_unpaid_sale', { p_sale_id: sale.sale_id, p_reason: 'Test cleanup, no payment taken' });
  });

  test('deactivating a variant or a product removes it from the terminal and the server refuses to sell it; reactivation restores it', async () => {
    const product = await createProduct(db, store, { name: 'Status Uji', variants: [{ name: 'A', price: 40000 }, { name: 'B', price: 41000 }] });
    const [a, b] = product.variants;
    await receiveStock(db, store, product.variants.map((variant) => ({ variantId: variant.id, qty: 3 })));
    const owner = db.as(store.users.owner);
    assert.ok((await sellableIds()).includes(a.id) && (await sellableIds()).includes(b.id));

    await owner.rpc('update_product_variant_details', { p_variant_id: a.id, p_variant_name: 'A', p_is_active: false });
    assert.ok(!(await sellableIds()).includes(a.id), 'variant A is hidden');
    assert.ok((await sellableIds()).includes(b.id), 'variant B is untouched');
    assert.equal(Number((await cashier.rows('select count(*) as n from public.variant_active_prices where variant_id = $1', [a.id]))[0].n), 0);
    const refusedVariant = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: a.id, quantity: 1 }]).catch((error) => error);
    assert.match(refusedVariant.message, /Active SKU not found/);

    await owner.rpc('update_product_master', { p_product_id: product.id, p_product_name: 'Status Uji', p_is_active: false });
    assert.ok(!(await sellableIds()).includes(b.id), 'deactivating the product hides every variant');
    const refusedProduct = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: b.id, quantity: 1 }]).catch((error) => error);
    assert.match(refusedProduct.message, /Active SKU not found/);

    await owner.rpc('update_product_master', { p_product_id: product.id, p_product_name: 'Status Uji', p_is_active: true });
    await owner.rpc('update_product_variant_details', { p_variant_id: a.id, p_variant_name: 'A', p_is_active: true });
    assert.ok((await sellableIds()).includes(a.id) && (await sellableIds()).includes(b.id));
  });

  test('when a brand contract ends, the terminal hides the brand and the server refuses both new drafts and finalizing an old one; reinstating it resumes', async () => {
    const brand = await createBrand(db, store, { code: 'TW2', name: 'Brand Dua' });
    const { variants: [variant] } = await createProduct(db, store, { name: 'Kontrak Uji', brandId: brand.id, variants: [{ name: 'Satu', price: 60000 }] });
    await receiveStock(db, store, [{ variantId: variant.id, qty: 4 }], { brandId: brand.id });
    assert.ok((await sellableIds()).includes(variant.id));

    const attempt = newAttempt();
    const open = await posCalls.draft(cashier, store, sessionId, attempt, [{ variantId: variant.id, quantity: 1 }]);
    await posCalls.cash(cashier, open.sale_id, Number(open.amount_due), attempt);

    await db.sql(`update public.brand_contracts set status = 'terminated' where id = $1`, [brand.contractId]);
    assert.ok(!(await sellableIds()).includes(variant.id), 'no active contract: the terminal no longer lists the brand');
    const refusedDraft = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 1 }]).catch((error) => error);
    assert.match(refusedDraft.message, /no active consignment contract/i);
    const refusedFinalize = await posCalls.finalize(cashier, open.sale_id).catch((error) => error);
    assert.ok(refusedFinalize instanceof Error, 'a draft opened before the contract ended can no longer be finalized');
    assert.equal((await db.one('select status from public.sales where id = $1', [open.sale_id])).status, 'pending_payment');
    assert.equal(Number(await db.scalar(`select count(*) from public.stock_ledger where source_type = 'sale' and source_id = $1`, [open.sale_id])), 0, 'a refused finalization moves no stock');

    await db.sql(`update public.brand_contracts set status = 'active' where id = $1`, [brand.contractId]);
    assert.ok((await sellableIds()).includes(variant.id));
    assert.equal((await posCalls.finalize(cashier, open.sale_id)).status, 'paid');
  });

  test('stock authority: only accepted units become sellable, a sale removes exactly the units sold, and the terminal view equals the ledger', async () => {
    const { variants: [variant] } = await createProduct(db, store, { name: 'Stok Uji', variants: [{ name: 'Satu', price: 30000 }] });
    await receiveStock(db, store, [{ variantId: variant.id, qty: 6, rejectedQty: 2 }]);
    assert.equal(await stockOf(variant.id), 4, '2 of 6 units were rejected at inspection and must not be sellable');

    const sale = await sellForCash(cashier, store, sessionId, [{ variantId: variant.id, quantity: 3 }]);
    assert.equal(sale.finalized.status, 'paid');
    assert.equal(await stockOf(variant.id), 1, '4 accepted - 3 sold = 1');
    assert.equal(Number(await db.scalar(`select coalesce(sum(quantity_delta), 0) from public.stock_ledger where variant_id = $1`, [variant.id])), 1, 'the ledger agrees with the view');

    const tooMany = await posCalls.draft(cashier, store, sessionId, newAttempt(), [{ variantId: variant.id, quantity: 2 }]).catch((error) => error);
    assert.match(tooMany.message, /Insufficient unexpired inspected stock/);
  });

  test('after all of the above, the books are still consistent', async () => {
    const violations = await ledgerViolations(db);
    assert.deepEqual(violations, [], `ledger violations:\n${formatViolations(violations)}`);
  });
});
