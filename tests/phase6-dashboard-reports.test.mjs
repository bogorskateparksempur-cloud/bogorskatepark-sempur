import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const reports=readFileSync(new URL('../src/features/admin/ReportsSettingsWorkspaces.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/styles/app.css',import.meta.url),'utf8');
test('Phase 6 dashboard trend is derived from paid sales and exposes bounded period choices',()=>{
 assert.match(app,/periodSales\)/);assert.match(app,/\.eq\('status','paid'\)/);assert.match(app,/fetchAllPages<any>\(supabase\.from\('sales'/);assert.match(app,/7 hari terakhir/);assert.match(app,/Tahun ini/);assert.doesNotMatch(app,/Grafik akan aktif setelah transaksi POS terhubung/);
});
test('Phase 6 reports export only loaded reconciled rows and label row caps',()=>{
 assert.match(reports,/downloadCsv/);assert.match(reports,/CSV penjualan/);assert.match(reports,/CSV settlement/);assert.match(reports,/CSV jurnal/);assert.match(reports,/maks\. 500 penjualan dan 250 baris settlement\/jurnal/);
});
test('Phase 6 document center supports printable operational and settlement documents',()=>{
 assert.match(reports,/DOCUMENT CENTER/);assert.match(reports,/Cetak laporan periode/);assert.match(reports,/Cetak lembar settlement/);assert.match(reports,/window\.print\(\)/);assert.match(reports,/bukan bukti transfer bank/);assert.match(css,/@media print/);
});
