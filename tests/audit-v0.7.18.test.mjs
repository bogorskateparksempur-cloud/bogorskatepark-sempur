import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('brand contract management UI exists and never edits locked 85/15 terms', async () => {
  const ui = await read('src/features/master/BrandContracts.tsx');
  const app = await read('src/App.tsx');
  assert.match(ui, /from\('brand_contracts'\)/);
  assert.match(ui, /status: 'draft'/);
  assert.doesNotMatch(ui, /brand_share_percent|store_share_percent|max_consignment_days/);
  assert.match(app, /BrandContractsModal/);
});

test('business dates use local calendar helpers, not UTC slices', async () => {
  for (const f of ['src/features/admin/ReportsSettingsWorkspaces.tsx','src/features/inventory/InventoryWorkspaces.tsx','src/features/hr/HRWorkspace.tsx']) {
    assert.doesNotMatch(await read(f), /toISOString\(\)\.slice/, f);
  }
});

test('role guard keeps views inside the role navigation', async () => {
  const app = await read('src/App.tsx');
  assert.match(app, /visibleNav\.some\(n=>n\.label===requestedView\)/);
  assert.match(app, /allowed\.includes\('Pengaturan'\)/);
});

test('finance and returns menus focus their own section', async () => {
  const app = await read('src/App.tsx');
  assert.match(app, /focus="provider-fees"/);
  assert.match(app, /focus=\{active==='Pengeluaran'/);
  assert.match(await read('src/features/finance/FinanceWorkspace.tsx'), /id="finance-expenses"/);
});
