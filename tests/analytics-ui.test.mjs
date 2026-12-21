import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const workspace = read('src/features/analytics/AnalyticsWorkspace.tsx');
const css = read('src/styles/analytics.css');
const tokens = read('src/styles/tokens.css');
const migration = read('supabase/migrations/20261221090000_bi_inventory_analytics_readonly.sql');

const functionsInMigration = [...migration.matchAll(/create or replace function public\.(\w+)\(/g)].map((match) => match[1]);
const rpcNamesInWorkspace = [...workspace.matchAll(/useRpc<[^>]+>\('([a-z_]+)'/g)].map((match) => match[1]);

test('the Analitik view is routed, grouped under ANALISIS and limited by the existing role filter', () => {
  assert.match(app, /import \{ AnalyticsWorkspace \} from '\.\/features\/analytics\/AnalyticsWorkspace';/);
  assert.match(app, /\{ label: 'Analitik', icon: BarChart3, group: 'ANALISIS' \}/);
  assert.match(app, /active==='Analitik' \? <AnalyticsWorkspace role=\{role\}\/>/);
  // cashier and staff are restricted to one single view each, so neither of them ever sees Analitik
  assert.match(app, /role==='cashier' \? navItems\.filter\(n=>n\.label==='Retur & Refund'\)/);
  assert.match(app, /role==='staff' \? navItems\.filter\(n=>n\.label==='Ringkasan'\)/);
  // admin and supervisor only lose the views that are listed explicitly; Analitik is not one of them
  assert.doesNotMatch(app, /\['Pengaturan','Koreksi Biaya Provider'(?:,[^\]]*)?'Analitik'/);
});

test('the workspace calls only functions that exist in migration 032, and all twelve are used', () => {
  assert.equal(functionsInMigration.length, 12);
  assert.ok(rpcNamesInWorkspace.length >= 11, 'the screen loads its data through useRpc');
  for (const name of rpcNamesInWorkspace) assert.ok(functionsInMigration.includes(name), `${name} exists in the migration`);
  // The general ledger is called with a dynamic account, the others by literal name.
  for (const name of functionsInMigration) assert.ok(workspace.includes(`'${name}'`), `${name} is used by the screen`);
});

test('nothing is aggregated in the browser: only the account list is read from a table', () => {
  const tables = [...workspace.matchAll(/\.from\('([a-z_]+)'\)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(tables)], ['finance_accounts'], 'no .from("sales" / "sale_lines" / "stock_ledger" / journals) in the analytics screen');
  assert.doesNotMatch(workspace, /\.limit\(|\.range\(/, 'no row cap that could turn an aggregate into a partial one');
});

test('the finance views are owner only in the screen, as they are in the database', () => {
  assert.match(workspace, /const canFinance = role === 'owner';/);
  assert.match(workspace, /const activeTab: TabKey = tab === 'finance' && !canFinance \? 'sales' : tab;/);
  assert.match(workspace, /activeTab === 'finance' && canFinance/);
  assert.match(workspace, /\.\.\.\(canFinance \? \[\{ key: 'finance' as const/);
  for (const fn of ['analytics_profit_loss', 'analytics_cash_flow', 'accounting_general_ledger']) {
    const body = migration.slice(migration.indexOf(`create or replace function public.${fn}(`));
    assert.match(body.slice(0, body.indexOf('$$;')), /public\.is_owner\(\)/, `${fn} is owner only in the database too`);
  }
});

test('KPIs that need an unapproved cost basis are never rendered as numbers', () => {
  assert.doesNotMatch(workspace, /<Stat label="(Gross Profit|Gross Margin|GMROI)/i);
  assert.match(workspace, /sengaja tidak dihitung/);
  assert.match(workspace, /keputusan pemilik \(keputusan D1\)|keputusan D1/);
  assert.match(workspace, /Menunggu keputusan pemilik/);
  assert.match(workspace, /payroll\) belum dijurnal/, 'the net profit caveat about payroll is shown on the finance tab');
});

test('the four consignment amounts are labelled separately and never summed together', () => {
  for (const label of ['Omzet', 'Pendapatan toko', 'Hak brand', 'Nilai penjualan bruto']) assert.match(workspace, new RegExp(`<Stat label="${label}"`));
  assert.match(workspace, /tidak boleh dijumlahkan/);
});

test('values are formatted by the shared helpers (dash for missing data) and exports use the shared CSV writer', () => {
  assert.doesNotMatch(workspace, /\.toFixed\(/);
  assert.doesNotMatch(workspace, /\bNaN\b/);
  assert.match(workspace, /toCsv\(headers, rows\)/);
  assert.doesNotMatch(workspace, /\\uFEFF/, 'the BOM and the formula guard live in analyticsLogic only');
  assert.doesNotMatch(workspace, /dangerouslySetInnerHTML|\.innerHTML\s*=/);
});

test('business dates come from the Jakarta helpers, not from the UTC day', () => {
  assert.doesNotMatch(workspace, /toISOString\(\)\.(slice|substring|split)/);
  assert.match(workspace, /periodPreset\('last30'\)/);
  assert.match(workspace, /validateRange\(from, to\)/);
  assert.match(workspace, /timeZone: 'Asia\/Jakarta'/);
});

test('the chart is exposed to assistive technology and has a table with the same data', () => {
  assert.match(workspace, /role="img" aria-label=\{label\}/);
  assert.match(workspace, /<title>\{label\}<\/title>/);
  assert.match(workspace, /title="Data tren"/);
  assert.match(workspace, /role="alert"/);
  assert.match(workspace, /aria-label="Pilih SKU untuk kartu stok"/);
});

test('inventory parameters are validated on screen with the same bounds as the database', () => {
  assert.match(migration, /p_window_days not between 1 and 365/);
  assert.match(migration, /p_target_cover_days not between 1 and 365/);
  assert.match(workspace, /slowPct >= 0 && fastPct <= 100 && slowPct <= fastPct && targetCover >= 1 && targetCover <= 365/);
  assert.match(workspace, /\[7, 14, 30, 60, 90\]/);
});

test('the stylesheet uses theme tokens only, and every token it uses is defined', () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'no hard-coded hex colours in analytics.css');
  assert.doesNotMatch(css, /\brgba?\(/);
  const used = new Set([...css.matchAll(/var\((--[a-z-]+)/g)].map((match) => match[1]));
  assert.ok(used.size >= 8);
  for (const token of used) assert.match(tokens, new RegExp(`${token}:`), `${token} is defined in tokens.css`);
});
