import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { splitStatements } from '../scripts/audit-sql-static.mjs';

// ---------------------------------------------------------------------------------------
// Executable specification of the LOCKED BCM revenue rule (docs/PHASE0_DECISIONS_LOCKED.md):
//   brand = 85% and store = 15% of the ORIGINAL selling price; discounts are borne by the
//   brand; store share is never reduced by a discount; internal store allocation is
//   8% + 3.5% + 2.5% + 1% = 15%.
// The production arithmetic lives in PostgreSQL (create_sale_draft, numeric(18,4)). This model
// uses BigInt fixed-point so it is exact and can be compared against a real database later.
// It does NOT prove that the SQL executes correctly — the static guards at the bottom only
// prove the locked constants are still present in every enforcing layer.
//   prices/discounts: BigInt in 0.01 IDR ("sen")   |   brand/store outputs: BigInt in 0.0001 IDR
// ---------------------------------------------------------------------------------------
function allocateLine({ priceSen, qty, discountSen = 0n }) {
  const original = priceSen * BigInt(qty);
  const brandCeiling = original * 85n;
  const discount4 = discountSen * 100n;
  if (discount4 > brandCeiling) throw new Error('Discount exceeds brand entitlement');
  const customer = original - discountSen;
  if (customer <= 0n) throw new Error('Discount leaves no payable amount');
  return { original, customer, brand: brandCeiling - discount4, store: original * 15n };
}
const allocateSale = (lines) => lines.map(allocateLine).reduce((a, l) => ({
  original: a.original + l.original, customer: a.customer + l.customer, brand: a.brand + l.brand, store: a.store + l.store,
}), { original: 0n, customer: 0n, brand: 0n, store: 0n });
const rupiah = (sen) => BigInt(Math.round(Number(sen))); // helper for readable expectations only
const fmt4 = (units4) => { const s = units4.toString().padStart(5, '0'); return `${s.slice(0, -4)}.${s.slice(-4)}`; };
const sen = (idr) => BigInt(Math.round(idr * 100));

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('worked examples: 85/15 on original price, discount borne by brand', () => {
  const noDiscount = allocateLine({ priceSen: sen(100000), qty: 2 });
  assert.equal(fmt4(noDiscount.brand), '170000.0000');
  assert.equal(fmt4(noDiscount.store), '30000.0000');
  const discounted = allocateLine({ priceSen: sen(100000), qty: 2, discountSen: sen(10000) });
  assert.equal(discounted.customer, sen(190000));
  assert.equal(fmt4(discounted.brand), '160000.0000', 'discount reduces ONLY the brand side');
  assert.equal(fmt4(discounted.store), '30000.0000', 'store share stays 15% of the original price');
});

test('discount ceiling is exactly the brand entitlement (85% of original)', () => {
  const price = sen(100000);
  const atCeiling = allocateLine({ priceSen: price, qty: 1, discountSen: sen(85000) });
  assert.equal(atCeiling.brand, 0n);
  assert.equal(fmt4(atCeiling.store), '15000.0000');
  assert.throws(() => allocateLine({ priceSen: price, qty: 1, discountSen: sen(85000) + 1n }), /exceeds brand entitlement/);
});

test('property: for 20,000 random sales brand + store == customer amount and store == 15% of original, exactly', () => {
  const rand = mulberry32(20261215);
  for (let n = 0; n < 20000; n += 1) {
    const lineCount = 1 + Math.floor(rand() * 5);
    const lines = [];
    for (let i = 0; i < lineCount; i += 1) {
      const priceSen = BigInt(1 + Math.floor(rand() * 5_000_000)) * (rand() < 0.5 ? 100n : 1n); // whole rupiah or sen precision
      const qty = 1 + Math.floor(rand() * 100);
      const ceiling = (priceSen * BigInt(qty) * 85n) / 100n; // max discount in sen
      const discountSen = rand() < 0.4 ? BigInt(Math.floor(rand() * Number(ceiling))) : 0n;
      lines.push({ priceSen, qty, discountSen });
    }
    let sale;
    try { sale = allocateSale(lines); } catch { continue; } // customer<=0 can only happen at the ceiling; skipped like the SQL raise
    assert.equal(sale.brand + sale.store, sale.customer * 100n, 'allocation must balance to the customer amount');
    assert.equal(sale.store, sale.original * 15n, 'store share is exactly 15% of original price');
    // internal 15% split (units of 1e-5): 8% + 3.5% + 2.5% + 1% == 15%
    assert.equal(sale.original * 80n + sale.original * 35n + sale.original * 25n + sale.original * 10n, sale.store * 10n);
  }
});

test('characterization (open item #3): stored amounts are exact to 4 decimals, so whole-rupiah rounding is a settlement-time policy decision', () => {
  const l = allocateLine({ priceSen: sen(29990), qty: 1 });
  assert.equal(fmt4(l.brand), '25491.5000');
  assert.equal(fmt4(l.store), '4498.5000'); // half-rupiah values exist with realistic retail prices
  // Rounding per line and rounding the total disagree by 1 IDR -> the policy must name ONE rounding boundary.
  const lines = [1, 2, 3].map(() => ({ priceSen: sen(10010), qty: 1 }));
  const perLine = lines.map(allocateLine).map((x) => (x.store + 5000n) / 10000n).reduce((a, b) => a + b, 0n); // half-up per line
  const total = (allocateSale(lines).store + 5000n) / 10000n;                                              // half-up on total
  assert.equal(perLine, 4506n);
  assert.equal(total, 4505n);
  assert.notEqual(perLine, total);
});

// ---------------------- static guards: the locked constants must remain in every enforcing layer ----------------------
const root = new URL('../', import.meta.url);
const migrationsDir = fileURLToPath(new URL('supabase/migrations/', root));
async function latestFunction(name) {
  let latest = null;
  for (const file of (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort()) {
    for (const s of splitStatements(await readFile(`${migrationsDir}/${file}`, 'utf8'))) {
      if (new RegExp(`^create (or replace )?function public\\.${name}\\s*\\(`, 'i').test(s.masked.replace(/\s+/g, ' '))) latest = { file, raw: s.raw };
    }
  }
  assert.ok(latest, `function ${name} not found`);
  return latest;
}

test('latest create_sale_draft still enforces exact 85/15, the internal 8+3.5+2.5+1 split and both balance guards', async () => {
  const { raw } = await latestFunction('create_sale_draft');
  for (const needle of ['0.85', '0.15', '.08', '.035', '.025', '.01', "'brand_share_percent',85", "'store_share_percent',15",
    'Discount exceeds brand entitlement', 'Brand/store allocation does not balance', 'reconcile to 15 percent']) {
    assert.ok(raw.includes(needle), `create_sale_draft lost locked element: ${needle}`);
  }
  assert.doesNotMatch(raw, /round\s*\(/i, 'allocation must stay exact; rounding is an owner-approved policy decision (open item #3)');
});

test('latest post_paid_sale_journal records the locked rule and posts brand payable vs store revenue', async () => {
  const { raw } = await latestFunction('post_paid_sale_journal');
  assert.match(raw, /'brand_share_percent',85/);
  assert.match(raw, /'store_share_percent',15/);
  assert.match(raw, /finance_account_id\('2010'\)/, 'brand share must credit 2010 Utang Brand Konsinyasi');
  assert.match(raw, /finance_account_id\('4010'\)/, 'store share must credit 4010 Pendapatan Bagi Hasil Toko');
  assert.match(raw, /Journal lines are unbalanced/);
});

test('brand_contracts CHECK constraints lock 85.00 / 15.00 / 100.00 at the database level', async () => {
  const sql = await readFile(`${migrationsDir}/202612140002_brand_product.sql`, 'utf8');
  assert.match(sql, /brand_share_percent numeric\(5,2\) not null default 85\.00 check \(brand_share_percent = 85\.00\)/);
  assert.match(sql, /store_share_percent numeric\(5,2\) not null default 15\.00 check \(store_share_percent = 15\.00\)/);
  assert.match(sql, /check \(brand_share_percent \+ store_share_percent = 100\.00\)/);
});

test('POS handshake in the TypeScript client rejects any backend whose rules are not 85/15', async () => {
  const ts = await readFile(new URL('src/lib/posIntegration.ts', root), 'utf8');
  assert.match(ts, /brand_share_percent'\) !== 85/);
  assert.match(ts, /store_share_percent'\) !== 15/);
});

test('no application code path recomputes the split on the client (server is the only authority)', async () => {
  const dirs = ['src/App.tsx', 'src/features/sales/SalesWorkspace.tsx', 'src/features/pos/POSWorkspace.tsx', 'src/features/pos/offlineQueue.ts'];
  for (const rel of dirs) {
    const code = await readFile(new URL(rel, root), 'utf8');
    assert.doesNotMatch(code, /\*\s*0?\.85\b|\*\s*0?\.15\b|\*\s*85\s*\/\s*100|\*\s*15\s*\/\s*100/, `${rel} must not compute brand/store shares`);
  }
});
