import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('versioned POS adapter validates backend schema, required capabilities and immutable 85:15 rule', async () => {
  const adapter = await read('src/lib/posIntegration.ts');
  const migration = await read('supabase/migrations/20261215162000_single_active_store_invariant.sql');
  assert.match(adapter, /BCM_POS_CONTRACT_VERSION = 1/);
  assert.match(adapter, /BCM_POS_MIN_SCHEMA_REVISION = 25/);
  assert.match(adapter, /BCM_BUSINESS_RULE_MISMATCH/);
  assert.match(adapter, /single_active_store_per_organization/);
  assert.match(adapter, /sale_draft_idempotency_payload_binding/);
  assert.match(adapter, /cross_table_provider_reference_guard/);
  assert.match(adapter, /provider_reference_update_guard/);
  assert.match(adapter, /BCM_READ_MODEL_MISMATCH/);
  assert.match(adapter, /BCM_ENUM_MISMATCH/);
  assert.match(migration, /'schema_revision',25/);
  assert.match(migration, /outlets_one_active_per_organization/);
  assert.match(migration, /single_active_store_per_organization/);
  assert.match(migration, /'brand_share_percent',85/);
  assert.match(migration, /'store_share_percent',15/);
  assert.match(migration, /finalization_replay_after_session_close/);
});

test('POS draft retry binds the key to exact normalized sale lines and permits safe replay', async () => {
  const migration = await read('supabase/migrations/202612140024_phase8_pos_draft_payload_binding.sql');
  assert.match(migration, /v_existing_lines is distinct from v_requested_lines/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /cashier_session_id is distinct from p_cashier_session_id/);
  assert.match(migration, /status='open'/);
});

test('finalization exact replay is checked before requiring an open cashier session', async () => {
  const migration = await read('supabase/migrations/202612140024_phase8_pos_draft_payload_binding.sql');
  const replay = migration.lastIndexOf("if v_sale.status='paid' then");
  const access = migration.lastIndexOf('perform public.assert_cashier_sale_access(p_sale_id)');
  assert.ok(replay >= 0 && access > replay);
  assert.match(migration, /Cashier can replay only their own finalized sale/);
});

test('provider-reference guard is attached to INSERT and UPDATE on both tables', async () => {
  const migration = await read('supabase/migrations/202612140023_phase8_provider_reference_update_guard.sql');
  assert.equal((migration.match(/before insert or update on public\./g) || []).length, 2);
});

test('cashier UI uses canonical adapters and does not post the journal a second time', async () => {
  const sales = await read('src/features/sales/SalesWorkspace.tsx');
  assert.match(sales, /getPosIntegrationContract\(supabase\)/);
  assert.match(sales, /createPosSaleDraft\(supabase/);
  assert.match(sales, /recordPosPayment\(supabase/);
  assert.match(sales, /finalizePosSale\(supabase/);
  assert.doesNotMatch(sales, /rpc\('post_paid_sale_journal'/);
});

test('offline queue validates persisted records, refuses payload overwrite and broadcasts cross-tab changes', async () => {
  const queue = await read('src/features/pos/offlineQueue.ts');
  assert.match(queue, /const DB_VERSION = 3/);
  assert.match(queue, /function validateIntent/);
  assert.match(queue, /immutablePayload\(sameId\) !== immutablePayload\(intent\)/);
  assert.match(queue, /subscribeOfflineQueue/);
  assert.match(queue, /createOfflineQueueBackup/);
  assert.match(queue, /restoreOfflineQueueBackup/);
  assert.match(queue, /Export raw records even if one is unreadable/);
  assert.match(queue, /cursor\.update\(\{ \.\.\.current, schemaVersion: 1 \}\)/);
});

test('integration guide requires shared backend, authenticated RPCs and exact retry semantics', async () => {
  const guide = await read('docs/BCM_POS_INTEGRATION_CONTRACT_v1.md');
  assert.match(guide, /same Supabase project and BCM database/);
  assert.match(guide, /Never place a `service_role` key/);
  assert.match(guide, /Never generate a replacement key/);
  assert.match(guide, /Offline mode stores \*\*draft intent only\*\*/);
  assert.match(guide, /Brand receives 85% and Store receives 15%/);
});

test('single-store invariant is database-enforced and advertised before POS writes', async () => {
  const migration = await read('supabase/migrations/20261215162000_single_active_store_invariant.sql');
  const smoke = await read('supabase/tests/single_active_store_security_smoke.sql');
  const adapter = await read('src/lib/posIntegration.ts');
  assert.match(migration, /group by organization_id\s+having count\(\*\) > 1/);
  assert.match(migration, /create unique index if not exists outlets_one_active_per_organization/);
  assert.match(migration, /'single_active_store_per_organization'/);
  assert.match(adapter, /BCM_POS_MIN_SCHEMA_REVISION = 25/);
  assert.match(adapter, /'single_active_store_per_organization'/);
  assert.match(smoke, /outlets_one_active_per_organization/);
});

test('revision 26 adds a server-computed operational summary built on the canonical verified-tender rule', async () => {
  const migration = await read('supabase/migrations/20261217090000_pos_operational_sales_summary.sql');
  const smoke = await read('supabase/tests/pos_operational_sales_summary_smoke.sql');
  const guide = await read('docs/BCM_POS_INTEGRATION_CONTRACT_v1.md');
  assert.match(migration, /create or replace function public\.get_pos_operational_sales_summary\(/);
  assert.match(migration, /security definer/);
  assert.match(migration, /public\.sale_verified_tender_totals\(v\.id\)/);
  assert.match(migration, /'Asia\/Jakarta'/);
  assert.match(migration, /'schema_revision',26/);
  assert.match(migration, /'minimum_schema_revision',26/);
  assert.match(migration, /'operational_sales_summary_rpc'/);
  assert.match(migration, /'get_pos_operational_sales_summary'/);
  // Everything a cashier terminal reads must be a published, versioned read model (no undeclared dependencies).
  assert.match(migration, /'variant_active_prices',jsonb_build_array\('variant_id','selling_price','effective_from'\)/);
  assert.match(migration, /'brands',jsonb_build_array\('id','name','brand_code','is_active'\)/);
  assert.match(migration, /'brand_contracts',jsonb_build_array\('id','brand_id','status','starts_on','ends_on'\)/);
  assert.match(migration, /revoke all on function public\.get_pos_operational_sales_summary\(uuid, date\) from public, anon;/);
  assert.match(migration, /grant execute on function public\.get_pos_operational_sales_summary\(uuid, date\) to authenticated;/);
  assert.doesNotMatch(migration, /\b(insert|update|delete)\s+(into|from)?\s*public\./i, 'the summary RPC must stay read-only');
  assert.match(smoke, /sale_verified_tender_totals/);
  assert.match(guide, /Required database schema revision: `26`/);
  assert.match(guide, /get_pos_operational_sales_summary/);
  assert.match(guide, /amount to collect is the server's `amount_due`/);
});

test('the contract names the Core release that last changed it and never one newer than this package', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const names = (await readdir(new URL('../supabase/migrations/', import.meta.url))).filter((name) => name.endsWith('.sql')).sort();
  let latest = null;
  for (const name of names) {
    const text = await read(`supabase/migrations/${name}`);
    if (/create or replace function public\.get_pos_integration_contract\(\)/i.test(text)) latest = { name, text };
  }
  assert.ok(latest, 'a migration defines get_pos_integration_contract()');
  const release = latest.text.match(/'server_release','([^']+)'/)?.[1];
  assert.match(release ?? '', /^\d+\.\d+\.\d+$/, `${latest.name} must advertise a semantic server_release`);
  const parse = (version) => version.split('.').map(Number);
  const [a, b] = [parse(release), parse(pkg.version)];
  const difference = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  assert.ok(difference <= 0, `${latest.name} advertises server_release ${release}, newer than package ${pkg.version}`);
  // revision 26 shipped with 0.7.23; an older number there would mean the release label was forgotten.
  assert.ok(parse(release)[1] > 7 || parse(release)[2] >= 23, `${latest.name} still advertises ${release}`);
});
