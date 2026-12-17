// Seed helpers for the integration tests. Everything that is business behaviour goes through the real RPCs as the
// real role (owner creates products and prices, staff receives and inspects stock, cashier opens the shift). Only
// the things that have no RPC (auth users, brand owner/brand/contract master rows, storage evidence objects) are
// inserted directly as the database superuser.

import { randomBytes, randomUUID } from 'node:crypto';

export const DEFAULT_BRAND = { code: 'TST', name: 'Brand Uji' };
export const DEFAULT_PRODUCTS = [
  {
    name: 'Kaos Uji',
    category: 'Apparel',
    variants: [
      { name: 'Hitam M', price: 85000 },
      { name: 'Hitam L', price: 95000 },
      { name: 'Putih M', price: 125000 }
    ]
  }
];

const rand = () => randomBytes(4).toString('hex');

/** Inserts an auth user (the signup trigger creates a staff profile) and sets its BCM role. */
export async function createUser(db, { appRole, email, fullName }) {
  const id = randomUUID();
  await db.sql(
    `insert into auth.users(id, aud, role, email, raw_user_meta_data) values ($1, 'authenticated', 'authenticated', $2, $3::jsonb)`,
    [id, email, JSON.stringify({ full_name: fullName ?? email })]
  );
  await db.sql(`update public.user_profiles set role = $2 where user_id = $1`, [id, appRole]);
  return { id, email, appRole, dbRole: 'authenticated' };
}

/**
 * Baseline store: seeded organisation + the single MAIN outlet, one user per role, one brand with an ACTIVE
 * 85:15 contract. No products and no stock yet.
 */
export async function seedStore(db, { brand = DEFAULT_BRAND } = {}) {
  const org = await db.one(`select id from public.organizations where slug = 'bogor-collective-market'`);
  const outlet = await db.one(`select id, code, name from public.outlets where organization_id = $1 and code = 'MAIN'`, [org.id]);

  const users = {};
  for (const [key, appRole] of [['owner', 'owner'], ['admin', 'admin'], ['staff', 'staff'], ['cashier', 'cashier'], ['cashier2', 'cashier']]) {
    users[key] = await createUser(db, { appRole, email: `${key}@bcm.test`, fullName: `Uji ${key}` });
  }

  const brandOwner = await db.one(
    `insert into public.brand_owners(organization_id, full_name) values ($1, 'Pemilik Brand Uji') returning id`,
    [org.id]
  );
  const brandRow = await db.one(
    `insert into public.brands(organization_id, owner_id, brand_code, name, sku_prefix) values ($1, $2, $3, $4, $3) returning id`,
    [org.id, brandOwner.id, brand.code, brand.name]
  );
  const contract = await db.one(
    `insert into public.brand_contracts(organization_id, brand_id, contract_number, starts_on, status)
     values ($1, $2, $3, ((now() at time zone 'Asia/Jakarta')::date - 30), 'active') returning id`,
    [org.id, brandRow.id, `CT-${brand.code}-001`]
  );

  return {
    org: org.id,
    outlet,
    users,
    brand: { id: brandRow.id, ownerId: brandOwner.id, code: brand.code, name: brand.name, contractId: contract.id },
    products: [],
    variants: []
  };
}

/** Owner creates a product with variants through create_product_with_variants. Registers the variants on the store. */
export async function createProduct(db, store, { name, category = 'Apparel', description = null, variants, brandId = store.brand.id }) {
  const productId = await db.as(store.users.owner).rpc('create_product_with_variants', {
    p_payload: {
      product_name: name,
      category,
      description,
      brand_id: brandId,
      variants: variants.map((variant) => ({
        variant_name: variant.name,
        selling_price: variant.price,
        size: variant.size ?? null,
        color: variant.color ?? null,
        barcode: variant.barcode ?? null
      }))
    }
  });
  const rows = await db.sql(
    `select id, sku, variant_name, barcode from public.product_variants where product_id = $1 order by variant_name`,
    [productId]
  );
  const created = {
    id: productId,
    name,
    variants: variants.map((variant) => {
      const row = rows.find((candidate) => candidate.variant_name === variant.name);
      if (!row) throw new Error(`Variant "${variant.name}" was not created`);
      return { id: row.id, sku: row.sku, name: variant.name, price: variant.price, barcode: row.barcode, productId };
    })
  };
  store.products.push(created);
  store.variants.push(...created.variants);
  return created;
}

/** Owner-level master data for an additional brand with its own ACTIVE 85:15 contract (e.g. to end a contract in isolation). */
export async function createBrand(db, store, { code, name }) {
  const owner = await db.one(
    `insert into public.brand_owners(organization_id, full_name) values ($1, $2) returning id`,
    [store.org, `Pemilik ${name}`]
  );
  const brand = await db.one(
    `insert into public.brands(organization_id, owner_id, brand_code, name, sku_prefix) values ($1, $2, $3, $4, $3) returning id`,
    [store.org, owner.id, code, name]
  );
  const contract = await db.one(
    `insert into public.brand_contracts(organization_id, brand_id, contract_number, starts_on, status)
     values ($1, $2, $3, ((now() at time zone 'Asia/Jakarta')::date - 30), 'active') returning id`,
    [store.org, brand.id, `CT-${code}-001`]
  );
  return { id: brand.id, ownerId: owner.id, code, name, contractId: contract.id };
}

/**
 * Staff receives and inspects goods: the only way stock legitimately enters the ledger.
 * `lines` = [{ variantId, qty, rejectedQty? }]; rejected units are inspected out and never become sellable stock.
 */
export async function receiveStock(db, store, lines, { brandId = store.brand.id, by = store.users.staff } = {}) {
  const receiptNumber = `GR-${rand()}`;
  const receiptId = await db.as(by).rpc('create_goods_receipt', {
    p_outlet_id: store.outlet.id,
    p_brand_id: brandId,
    p_receipt_number: receiptNumber,
    p_delivery_date: new Date().toISOString().slice(0, 10),
    p_delivery_document_ref: `SJ-${receiptNumber}`,
    p_notes: 'Fixture receipt',
    p_lines: lines.map((line) => ({ variant_id: line.variantId, received_qty: line.qty, expected_qty: line.qty }))
  });
  const receiptLines = await db.sql(`select id, variant_id, received_qty from public.goods_receipt_lines where receipt_id = $1`, [receiptId]);
  for (const line of receiptLines) {
    const wanted = lines.find((candidate) => candidate.variantId === line.variant_id);
    const rejected = wanted?.rejectedQty ?? 0;
    const evidencePath = `${store.org}/receipts/${receiptNumber}/${line.id}.jpg`;
    await db.sql(`insert into storage.objects(bucket_id, name) values ('inventory-evidence', $1)`, [evidencePath]);
    await db.as(by).rpc('inspect_goods_receipt_line', {
      p_line_id: line.id,
      p_accepted_qty: line.received_qty - rejected,
      p_rejected_qty: rejected,
      p_condition_code: rejected ? 'partial_damage' : 'good',
      p_evidence: [evidencePath],
      p_notes: null
    });
  }
  return receiptId;
}

/** Seeds the default catalog and stock so a cashier can sell immediately. */
export async function seedSellableCatalog(db, store, { stock = 20, products = DEFAULT_PRODUCTS } = {}) {
  for (const product of products) await createProduct(db, store, product);
  await receiveStock(db, store, store.variants.map((variant) => ({ variantId: variant.id, qty: stock })));
  return store;
}

export async function openShift(db, store, user = store.users.cashier, openingCash = 100000) {
  return db.as(user).rpc('open_cashier_session', { p_outlet_id: store.outlet.id, p_opening_cash: openingCash, p_opening_note: null });
}

/** Fresh idempotency identities for one checkout attempt (what the POS keeps in memory / localStorage). */
export function newAttempt() {
  return { clientTransactionId: randomUUID(), draftKey: randomUUID(), paymentKey: randomUUID() };
}

/** Raw POS-style calls as a cashier (same RPC names and argument shapes as the POS contract module). */
export const posCalls = {
  draft: (cashier, store, sessionId, attempt, lines) =>
    cashier.rpc('create_sale_draft_pos', {
      p_outlet_id: store.outlet.id,
      p_client_transaction_id: attempt.clientTransactionId,
      p_idempotency_key: attempt.draftKey,
      p_lines: lines.map((line) => ({ variant_id: line.variantId, quantity: line.quantity, discount_amount: 0, discount_approval_id: null })),
      p_cashier_session_id: sessionId
    }),
  cash: (cashier, saleId, amount, attempt) =>
    cashier.rpc('record_sale_payment', {
      p_sale_id: saleId,
      p_tender_type: 'cash',
      p_amount: amount,
      p_status: 'paid',
      p_idempotency_key: attempt.paymentKey,
      p_provider_name: null,
      p_provider_reference: null,
      p_evidence_path: null,
      p_verification_source: 'cashier_recorded'
    }),
  nonCash: (cashier, saleId, tender, amount, attempt, providerReference = null) =>
    cashier.rpc('record_sale_payment', {
      p_sale_id: saleId,
      p_tender_type: tender,
      p_amount: amount,
      p_status: 'unknown',
      p_idempotency_key: attempt.paymentKey,
      p_provider_name: null,
      p_provider_reference: providerReference,
      p_evidence_path: null,
      p_verification_source: null
    }),
  finalize: (cashier, saleId) => cashier.rpc('finalize_paid_sale', { p_sale_id: saleId })
};

/** Draft -> exact cash payment -> finalize, the way a correct POS terminal does it. Returns every step's result. */
export async function sellForCash(cashier, store, sessionId, lines, attempt = newAttempt()) {
  const draft = await posCalls.draft(cashier, store, sessionId, attempt, lines);
  const payment = await posCalls.cash(cashier, draft.sale_id, Number(draft.amount_due), attempt);
  const finalized = await posCalls.finalize(cashier, draft.sale_id);
  return { attempt, draft, payment, finalized };
}
