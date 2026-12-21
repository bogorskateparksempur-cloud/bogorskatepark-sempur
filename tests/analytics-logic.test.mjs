import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BLOCKED_KPI_KEYS,
  KPI_CATALOGUE,
  MAX_RANGE_DAYS,
  addDays,
  analyticsErrorMessage,
  csvCell,
  csvFileName,
  daysBetween,
  formatCount,
  formatDays,
  formatDecimal,
  formatPercent,
  formatRupiah,
  isIsoDate,
  jakartaToday,
  movementClassLabel,
  periodPreset,
  suggestBucket,
  toCsv,
  toNumber,
  validateRange
} from '../src/features/analytics/analyticsLogic.mjs';

const migration = readFileSync(new URL('../supabase/migrations/20261221090000_bi_inventory_analytics_readonly.sql', import.meta.url), 'utf8');

test('the business date is the Jakarta day, not the UTC day', () => {
  // 2026-12-21 17:30 UTC is already 2026-12-22 00:30 in Jakarta.
  assert.equal(jakartaToday(new Date('2026-12-21T17:30:00Z')), '2026-12-22');
  // 2026-12-21 16:59 UTC is still 23:59 on the 21st in Jakarta.
  assert.equal(jakartaToday(new Date('2026-12-21T16:59:00Z')), '2026-12-21');
});

test('date arithmetic is calendar based and handles month ends and leap years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(daysBetween('2026-12-01', '2026-12-31'), 30);
  assert.equal(daysBetween('2026-12-21', '2026-12-21'), 0);
  assert.equal(isIsoDate('2026-02-29'), false, 'not a real calendar day');
  assert.equal(isIsoDate('2028-02-29'), true);
  assert.equal(isIsoDate('21-12-2026'), false);
  assert.equal(isIsoDate(20261221), false);
});

test('period presets are inclusive Jakarta ranges', () => {
  const now = new Date('2026-12-21T17:30:00Z'); // 2026-12-22 in Jakarta
  assert.deepEqual(periodPreset('today', now), { from: '2026-12-22', to: '2026-12-22' });
  assert.deepEqual(periodPreset('last7', now), { from: '2026-12-16', to: '2026-12-22' });
  assert.equal(daysBetween(periodPreset('last7', now).from, periodPreset('last7', now).to) + 1, 7);
  assert.deepEqual(periodPreset('last30', now), { from: '2026-11-23', to: '2026-12-22' });
  assert.equal(daysBetween(periodPreset('last30', now).from, periodPreset('last30', now).to) + 1, 30);
  assert.deepEqual(periodPreset('thisMonth', now), { from: '2026-12-01', to: '2026-12-22' });
  assert.deepEqual(periodPreset('lastMonth', now), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(periodPreset('thisYear', now), { from: '2026-01-01', to: '2026-12-22' });
});

test('last month rolls over the year boundary and respects leap years', () => {
  assert.deepEqual(periodPreset('lastMonth', new Date('2027-01-05T05:00:00Z')), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(periodPreset('lastMonth', new Date('2028-03-02T05:00:00Z')), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(periodPreset('lastMonth', new Date('2027-03-02T05:00:00Z')), { from: '2027-02-01', to: '2027-02-28' });
  assert.throws(() => periodPreset('nope'), RangeError);
});

test('every preset passes the same validation the database applies', () => {
  for (const key of ['today', 'last7', 'last30', 'thisMonth', 'lastMonth', 'thisYear']) {
    const range = periodPreset(key, new Date('2026-12-21T05:00:00Z'));
    assert.equal(validateRange(range.from, range.to).ok, true, key);
  }
});

test('range validation mirrors the SQL guard (22023)', () => {
  assert.equal(validateRange('2026-12-01', '2026-12-31').ok, true);
  assert.equal(validateRange('2026-12-31', '2026-12-01').ok, false, 'reversed');
  assert.equal(validateRange('', '2026-12-01').ok, false, 'missing');
  assert.equal(validateRange('2026-13-01', '2026-12-01').ok, false, 'impossible date');
  assert.equal(validateRange('2023-12-01', addDays('2023-12-01', MAX_RANGE_DAYS)).ok, true, 'exactly the maximum span');
  assert.equal(validateRange('2023-12-01', addDays('2023-12-01', MAX_RANGE_DAYS + 1)).ok, false, 'one day more');
  assert.match(migration, /p_to - p_from > 1100/, 'the screen limit equals the database limit');
  assert.equal(MAX_RANGE_DAYS, 1100);
});

test('bucket suggestion follows the span (days up to 62, weeks up to 270, months beyond)', () => {
  assert.equal(suggestBucket('2026-12-01', '2026-12-01'), 'day');
  assert.equal(suggestBucket('2026-11-01', '2026-12-31'), 'day', '61 days');
  assert.equal(suggestBucket('2026-10-31', '2026-12-31'), 'day', '62 days is still daily');
  assert.equal(suggestBucket('2026-10-30', '2026-12-31'), 'week', '63 days');
  assert.equal(suggestBucket('2026-01-01', '2026-09-27'), 'week', '270 days is still weekly');
  assert.equal(suggestBucket('2026-01-01', '2026-09-28'), 'month', '271 days');
  assert.equal(suggestBucket('2026-01-01', '2026-12-31'), 'month');
});

test('missing values are dashes, never 0, NaN or Infinity', () => {
  assert.equal(toNumber(null), null);
  assert.equal(toNumber(undefined), null);
  assert.equal(toNumber(''), null);
  assert.equal(toNumber('abc'), null);
  assert.equal(toNumber(Infinity), null);
  assert.equal(toNumber('12.5'), 12.5);
  for (const format of [formatCount, formatDecimal, formatPercent, formatDays, formatRupiah]) {
    assert.equal(format(null), '—');
    assert.equal(format(undefined), '—');
    assert.equal(format(NaN), '—');
  }
  assert.equal(formatCount(0), '0', 'a real zero stays a zero');
  assert.equal(formatPercent(0), '0,0%');
});

test('Indonesian number formats', () => {
  assert.equal(formatCount(1234567), '1.234.567');
  assert.equal(formatDecimal(12.345, 2), '12,35');
  assert.equal(formatPercent(16.667, 2), '16,67%');
  assert.equal(formatDays(3.2), '3,2 hari');
  assert.match(formatRupiah(85000), /Rp\s?85\.000/);
  assert.match(formatRupiah(-5000), /-\s?Rp\s?5\.000|Rp\s?-5\.000/);
});

test('movement classes have a label and unknown classes do not crash', () => {
  assert.equal(movementClassLabel('fast'), 'Cepat laku');
  assert.equal(movementClassLabel('dead'), 'Tidak bergerak');
  assert.equal(movementClassLabel('anomaly'), 'Anomali stok');
  assert.equal(movementClassLabel('weird'), 'Tidak diketahui');
  assert.equal(movementClassLabel(null), 'Tidak diketahui');
  for (const cls of ['fast', 'normal', 'slow', 'dead', 'anomaly']) {
    assert.ok(migration.includes(`'${cls}'`), `the database really returns "${cls}"`);
  }
});

test('database errors become readable messages', () => {
  assert.match(analyticsErrorMessage({ code: '42501', message: 'x' }), /Akses ditolak/);
  assert.match(analyticsErrorMessage({ code: '22023' }), /1100 hari/);
  assert.match(analyticsErrorMessage({ code: 'P0002' }), /Outlet/);
  assert.match(analyticsErrorMessage({ code: 'PGRST202' }), /migrasi 032 belum diterapkan/);
  assert.equal(analyticsErrorMessage({ message: 'boom' }), 'boom');
  assert.match(analyticsErrorMessage(null), /belum dapat dimuat/);
  assert.match(analyticsErrorMessage(undefined), /belum dapat dimuat/);
});

test('CSV: formulas are neutralised, quotes escaped, numbers stay numbers', () => {
  assert.equal(csvCell('=SUM(A1:A9)'), `"'=SUM(A1:A9)"`);
  assert.equal(csvCell('+62812'), `"'+62812"`);
  assert.equal(csvCell('-5000'), `"'-5000"`, 'a text that merely looks negative is neutralised');
  assert.equal(csvCell('@cmd'), `"'@cmd"`);
  assert.equal(csvCell('\tTAB'), `"'\tTAB"`);
  assert.equal(csvCell(-5000), '"-5000"', 'a real negative number is not altered');
  assert.equal(csvCell(0), '"0"');
  assert.equal(csvCell('Kaos "Hitam"'), '"Kaos ""Hitam"""');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(undefined), '""');
  const csv = toCsv(['A', 'B'], [[1, 'x'], [null, '=1+1']]);
  assert.equal(csv, `\uFEFF"A","B"\r\n"1","x"\r\n"","'=1+1"`);
});

test('CSV file names are safe and describe the period', () => {
  assert.equal(csvFileName('Kinerja Brand', '2026-12-01', '2026-12-21'), 'bcm-kinerja-brand-2026-12-01_2026-12-21.csv');
  assert.equal(csvFileName('Posisi persediaan', '2026-12-21'), 'bcm-posisi-persediaan-2026-12-21.csv');
  assert.equal(csvFileName('../../etc/passwd', '2026-12-21', '2026-12-21'), 'bcm-etc-passwd-2026-12-21.csv');
  assert.equal(csvFileName('***', '2026-12-21'), 'bcm-laporan-2026-12-21.csv');
});

test('KPI catalogue: the twenty requested KPIs, each fully described', () => {
  assert.equal(KPI_CATALOGUE.length, 20);
  assert.equal(new Set(KPI_CATALOGUE.map((kpi) => kpi.key)).size, 20, 'unique keys');
  assert.equal(new Set(KPI_CATALOGUE.map((kpi) => kpi.label)).size, 20, 'unique labels');
  for (const kpi of KPI_CATALOGUE) {
    for (const field of ['definition', 'formula', 'period', 'aggregation', 'emptyData', 'consignment']) {
      assert.ok(typeof kpi[field] === 'string' && kpi[field].length > 0, `${kpi.key}.${field}`);
    }
    assert.ok(['sales', 'inventory', 'finance'].includes(kpi.tab), `${kpi.key}.tab`);
  }
  const wanted = [
    'Omzet', 'Gross Profit', 'Net Profit', 'Gross Margin', 'Inventory Turnover', 'Days of Inventory', 'Sell-through', 'Stock Cover',
    'GMROI', 'Inventory Aging', 'Shrinkage', 'Dead Stock', 'Fast Moving', 'Slow Moving', 'Brand Performance', 'Category Performance',
    'Outlet Performance', 'Sales Trend', 'Profitability Analysis', 'Cash Flow Analysis'
  ];
  for (const name of wanted) assert.ok(KPI_CATALOGUE.some((kpi) => kpi.label.startsWith(name)), `${name} is in the catalogue`);
});

test('KPIs that need a cost basis are blocked, never computed with an assumption', () => {
  assert.deepEqual([...BLOCKED_KPI_KEYS].sort(), ['gmroi', 'gross_margin', 'gross_profit']);
  for (const kpi of KPI_CATALOGUE.filter((entry) => entry.status === 'blocked')) {
    assert.equal(kpi.source, null, `${kpi.key} has no data source`);
    assert.match(kpi.blockedReason, /keputusan pemilik D1/);
    assert.match(kpi.blockedReason, /Tidak dihitung dengan asumsi/);
  }
  // No database function computes a cost, a margin or a GMROI (comments are ignored: the header explains why).
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\b(cogs|hpp|gmroi|gross_profit|gross_margin|unit_cost|cost_price|cost_basis)\b/i);
});

test('every computed KPI points at a function that exists in migration 032', () => {
  for (const kpi of KPI_CATALOGUE.filter((entry) => entry.status === 'computed')) {
    assert.ok(kpi.source, `${kpi.key} has a source`);
    assert.match(migration, new RegExp(`create or replace function public\\.${kpi.source}\\(`), `${kpi.key} -> ${kpi.source}`);
  }
});

test('every analytics function of the migration is used by at least one KPI (no orphan report)', () => {
  const defined = [...migration.matchAll(/create or replace function public\.(\w+)\(/g)].map((match) => match[1]);
  assert.equal(defined.length, 12);
  const used = new Set(KPI_CATALOGUE.map((kpi) => kpi.source).filter(Boolean));
  // The stock card and the general ledger are drill-downs, not KPIs.
  for (const name of defined.filter((fn) => !['analytics_stock_card', 'accounting_general_ledger'].includes(fn))) {
    assert.ok(used.has(name), `${name} backs a KPI`);
  }
});
