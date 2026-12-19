import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { jakartaDayRange, jakartaPeriodRange, jakartaDateKey } from '../src/lib/jakartaDateRange.mjs';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('Management dashboard uses Jakarta day boundaries and the same paid-state filter as POS', () => {
  assert.match(app, /jakartaDayRange\(\)/);
  assert.match(app, /activeOutletRes\.data\.length!==1/);
  assert.match(app, /laporan tidak berbeda dari POS/);
  assert.match(app, /\.eq\('status','paid'\)\.eq\('payment_state','paid'\)/);
  assert.match(app, /\.eq\('outlet_id',activeOutletId\)\.eq\('status','paid'\)/);
  assert.match(app, /\.gte\('paid_at',todayRange\.start\)\.lt\('paid_at',todayRange\.end\)/);
});

test('Management sales and settlement dashboard queries paginate instead of silently truncating', () => {
  assert.match(app, /fetchAllPages<any>\(supabase\.from\('sales'/);
  assert.match(app, /fetchAllPages<any>\(supabase\.from\('brand_settlements'/);
  assert.doesNotMatch(app, /DASHBOARD_ROW_LIMIT|\.limit\(5000\)/);
});

test('Jakarta calendar grouping is used for dashboard trend buckets', () => {
  assert.match(app, /jakartaDateKey\(row\.paid_at\)/);
  const instant = new Date('2026-12-15T17:30:00.000Z');
  assert.equal(jakartaDayRange(instant).startDate, '2026-12-16');
  assert.equal(jakartaPeriodRange('month', instant).startDate, '2026-12-01');
  assert.equal(jakartaDateKey(instant), '2026-12-16');
});


test('Dashboard Brand and SKU performance uses paid sale IDs and immutable sale-line snapshots', () => {
  assert.match(app, /select\('id,paid_at,amount_due'\)/);
  assert.match(app, /from\('sale_lines'\)\.select\('id,sale_id,brand_id,sku_snapshot,product_snapshot,quantity,customer_line_amount'\)/);
  assert.match(app, /\.in\('sale_id',chunk\)/);
  assert.match(app, /PERFORMA BRAND/);
  assert.match(app, /PERFORMA SKU/);
  assert.match(app, /formatIDR\(x\.sales\)/);
  assert.match(app, /sort\(\(a,b\)=>b\.units-a\.units\)/);
  assert.match(app, /from\('customer_returns'\)/);
  assert.match(app, /from\('customer_return_lines'\)/);
  assert.match(app, /\['refunded','exchanged'\]/);
  assert.match(app, /reversedByLine/);
  assert.match(app, /Unit dan nilai sudah dikurangi retur\/refund yang selesai/);
});

test('Dashboard consignment aging is read from the authoritative remaining-stock expiry view', () => {
  assert.match(app, /from\('consignment_expiry_alerts'\)/);
  assert.match(app, /Masa titip \/ stok/i);
  assert.match(app, /expires_at/);
  assert.match(app, /remaining_qty/);
});
