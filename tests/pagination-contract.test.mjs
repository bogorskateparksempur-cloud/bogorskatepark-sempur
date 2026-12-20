import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fetchAllPages, fetchAllPagesResult } from '../src/lib/pagination.ts';

// Fake PostgREST: stable ordered rows, response capped at maxRows like Supabase's db-max-rows.
const fakeQuery = (total, maxRows = 1000) => ({
  range: async (from, to) => {
    const n = Math.max(0, Math.min(to - from + 1, maxRows, total - from));
    return { data: Array.from({ length: n }, (_, i) => ({ id: from + i })), error: null };
  },
});

test('fetchAllPages returns every row with no gaps or duplicates across page boundaries', async () => {
  for (const total of [0, 1, 499, 500, 501, 1000, 2503]) {
    const rows = await fetchAllPages(fakeQuery(total));
    assert.equal(rows.length, total);
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: total }, (_, i) => i));
  }
});

test('fetchAllPages stays correct when the API caps responses below the page size', async () => {
  assert.equal((await fetchAllPages(fakeQuery(1800, 1000), 500)).length, 1800);
  // A project whose PostgREST max-rows is LOWER than the page size must not end paging early or skip rows.
  for (const [total, maxRows, pageSize] of [[1800, 100, 500], [250, 1, 500], [999, 7, 50], [500, 500, 500], [0, 10, 500]]) {
    const rows = await fetchAllPages(fakeQuery(total, maxRows), pageSize);
    assert.equal(rows.length, total, `total ${total} maxRows ${maxRows} pageSize ${pageSize}`);
    assert.deepEqual(rows.map((r) => r.id), Array.from({ length: total }, (_, i) => i));
  }
});

test('fetchAllPages makes one request per page plus a single empty confirmation request', async () => {
  let calls = 0;
  const q = { range: async (from, to) => { calls += 1; const n = Math.max(0, Math.min(to - from + 1, 1000, 1200 - from)); return { data: Array.from({ length: n }, (_, i) => ({ id: from + i })), error: null }; } };
  assert.equal((await fetchAllPages(q, 500)).length, 1200);
  assert.equal(calls, 4); // 500 + 500 + 200 + empty
});

test('fetchAllPagesResult surfaces errors in the supabase-js shape instead of throwing', async () => {
  const res = await fetchAllPagesResult({ range: async () => ({ data: null, error: new Error('boom') }) });
  assert.equal(res.data, null);
  assert.equal(res.error.message, 'boom');
});

test('catalog and stock reads in the workspaces are paginated with a unique tiebreak order', async () => {
  const sales = await readFile(new URL('../src/features/sales/SalesWorkspace.tsx', import.meta.url), 'utf8');
  const inv = await readFile(new URL('../src/features/inventory/InventoryWorkspaces.tsx', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  for (const t of ['products', 'product_variants', 'product_prices', 'sellable_inventory_balances']) {
    assert.match(sales, new RegExp(`fetchAllPagesResult<any>\\(supabase\\.from\\('${t}'\\)`), `SalesWorkspace ${t}`);
  }
  for (const t of ['products', 'product_variants', 'inventory_balances']) {
    assert.match(inv, new RegExp(`fetchAllPagesResult<any>\\(supabase\\.from\\('${t}'\\)`), `Inventory ${t}`);
  }
  for (const t of ['products', 'product_variants', 'product_prices']) {
    assert.match(app, new RegExp(`fetchAllPagesResult<any>\\(supabase\\.from\\('${t}'\\)`), `App catalog ${t}`);
  }
  assert.doesNotMatch(sales, /supabase\.from\('product_prices'\)\.select\([^)]*\)\.order\('effective_from',\{ascending:false\}\),/);
});

test('no list read of a growing table is left unpaginated anywhere in src', async () => {
  const { readdir } = await import('node:fs/promises');
  const growing = ['products', 'product_variants', 'product_prices', 'brands', 'brand_owners', 'brand_contracts', 'employees',
    'payroll_periods', 'payroll_runs', 'payroll_items', 'user_profiles', 'outlets', 'inventory_balances',
    'sellable_inventory_balances', 'consignment_expiry_alerts', 'accounting_period_locks', 'bank_holidays'];
  const files = [];
  const walk = async (dir) => { for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) await walk(p); else if (/\.tsx?$/.test(e.name)) files.push(p); } };
  await walk(new URL('../src/', import.meta.url));
  const offenders = [];
  for (const f of files) {
    const s = await readFile(f, 'utf8');
    for (const m of s.matchAll(/(?:supabase|db)\.from\('([a-z_]+)'\)\.select\(/g)) {
      if (!growing.includes(m[1])) continue;
      const before = s.slice(Math.max(0, m.index - 40), m.index);
      const stmt = s.slice(m.index, m.index + 600).split(/\);\s*\n|\),\s*\n|\]\);/)[0];
      const bounded = /fetchAllPages(Result)?<any>\($/.test(before) || /\.limit\(|\.range\(|head:\s*true|maybeSingle\(|\.single\(|\.eq\('(id|user_id|sale_id|return_id)'/.test(stmt);
      if (!bounded) offenders.push(`${f.pathname.split('/src/')[1]} ${m[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
});
