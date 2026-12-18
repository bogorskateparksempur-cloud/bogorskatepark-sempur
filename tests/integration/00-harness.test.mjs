// The rest of the integration suite is only worth anything if the harness behaves like Supabase. These tests pin
// that down: real migrations, a non-privileged API role with JWT identity, RLS that actually filters, and the
// PostgREST max-rows cap that makes unpaginated reads unsafe.

import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import {
  MIGRATIONS_DIR,
  assertDisposableServer,
  createTestDatabase,
  openShift,
  seedSellableCatalog,
  seedStore
} from './helpers/index.mjs';

describe('integration harness fidelity', () => {
  let db;
  let store;

  before(async () => {
    db = await createTestDatabase();
    store = await seedStore(db);
    await seedSellableCatalog(db, store, { stock: 10 });
  });
  after(async () => {
    await db?.dispose();
  });

  test('replays every migration file and records each one in the Supabase ledger table', async () => {
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql'));
    assert.equal(db.migrationFiles.length, files.length);
    assert.equal(Number(await db.scalar('select count(*) from supabase_migrations.schema_migrations')), files.length);
  });

  test('the session time zone is UTC like hosted Supabase, not the zone of the machine running the tests', async () => {
    const [row] = await db.as(store.users.cashier).rows(`select current_setting('TimeZone') as zone`);
    assert.equal(row.zone, 'UTC');
  });

  test('refuses servers that are not local or explicitly allow-listed (it creates and drops databases)', () => {
    assert.throws(() => assertDisposableServer('postgres://u:p@db.abcdefgh.supabase.co:5432/postgres'), /hosted Supabase/);
    assert.throws(() => assertDisposableServer('postgres://u:p@aws-0-eu.pooler.supabase.com:6543/postgres'), /hosted Supabase/);
    assert.throws(() => assertDisposableServer('postgres://u:p@db.internal.example:5432/postgres'), /Refusing/);
    assert.doesNotThrow(() => assertDisposableServer('postgres://u:p@127.0.0.1:5432/postgres'));
    assert.doesNotThrow(() => assertDisposableServer('postgres://u:p@postgres:5432/postgres', { BCM_TEST_ALLOW_HOSTS: 'postgres' }));
  });

  test('a session runs as the non-privileged authenticated role with the JWT subject (no superuser, no RLS bypass)', async () => {
    const [row] = await db.as(store.users.cashier).rows(
      `select current_user as role, auth.uid()::text as uid,
              (select rolsuper from pg_roles where rolname = current_user) as superuser,
              (select rolbypassrls from pg_roles where rolname = current_user) as bypass`
    );
    assert.equal(row.role, 'authenticated');
    assert.equal(row.uid, store.users.cashier.id);
    assert.equal(row.superuser, false);
    assert.equal(row.bypass, false);
    const [anon] = await db.as(null).rows(`select current_user as role, auth.uid() as uid`);
    assert.deepEqual(anon, { role: 'anon', uid: null });
  });

  test('RLS filters rows and grants block access: anon sees nothing, owner-only RPCs refuse a cashier', async () => {
    const variant = store.variants[0];
    await assert.rejects(db.as(null).rows('select id from public.sales'), (error) => error.code === '42501');
    const denied = await db.as(store.users.cashier).tryRpc('add_variant_price', {
      p_variant_id: variant.id,
      p_selling_price: 1,
      p_effective_from: new Date(Date.now() + 3600_000).toISOString(),
      p_change_reason: 'cashier must not do this'
    });
    assert.equal(denied.error?.code, '42501');
  });

  test('PostgREST max-rows is reproduced: an unpaginated read is silently truncated, range() pagination is complete', async () => {
    const variant = store.variants[2];
    await db.sql(
      `insert into public.product_prices(organization_id, variant_id, selling_price, effective_from, created_by)
       select $1, $2, 1000 + g, now() - make_interval(hours => g) - interval '1 year', $3 from generate_series(1, 1205) g`,
      [store.org, variant.id, store.users.owner.id]
    );
    const total = Number(await db.scalar('select count(*) from public.product_prices where variant_id = $1', [variant.id]));
    assert.equal(total, 1206);

    const client = db.client(store.users.cashier); // default maxRows = 1000, like Supabase
    const unpaginated = await client.from('product_prices').select('variant_id,selling_price,effective_from').eq('variant_id', variant.id).order('effective_from', { ascending: false });
    assert.equal(unpaginated.error, null);
    assert.equal(unpaginated.data.length, 1000, 'the API returns at most max-rows rows and says nothing about the rest');

    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from('product_prices').select('id').eq('variant_id', variant.id).order('effective_from', { ascending: false }).order('id').range(offset, offset + 499);
      assert.equal(error, null);
      rows.push(...data);
      if (data.length < 500) break;
    }
    assert.equal(rows.length, total);
    assert.equal(new Set(rows.map((row) => row.id)).size, total, 'stable ordering means no duplicates across pages');

    const small = db.client(store.users.cashier, { maxRows: 50 });
    assert.equal((await small.from('product_prices').select('id').limit(500)).data.length, 50, 'an explicit limit above max-rows is still capped');
  });

  test('select(..., { count: "exact" }) reports the full total beyond max-rows; a range past the end is refused with 416', async () => {
    const variant = store.variants[1];
    await db.sql(
      `insert into public.product_prices(organization_id, variant_id, selling_price, effective_from, created_by)
       select $1, $2, 2000 + g, now() - make_interval(hours => g) - interval '2 years', $3 from generate_series(1, 1100) g`,
      [store.org, variant.id, store.users.owner.id]
    );
    const total = Number(await db.scalar('select count(*) from public.product_prices where variant_id = $1', [variant.id]));
    assert.ok(total > 1000, 'the variant must hold more rows than max-rows');

    const client = db.client(store.users.cashier);
    const first = await client.from('product_prices').select('id', { count: 'exact' }).eq('variant_id', variant.id).order('id').range(0, 1499);
    assert.equal(first.error, null);
    assert.equal(first.data.length, 1000, 'max-rows still truncates the page...');
    assert.equal(first.count, total, '...but the exact count is the full total, which is how a client detects truncation');

    assert.equal((await client.from('product_prices').select('id').eq('variant_id', variant.id).limit(1)).count, null, 'no count unless asked for');
    const atEnd = await client.from('product_prices').select('id', { count: 'exact' }).eq('variant_id', variant.id).order('id').range(total, total + 4);
    assert.deepEqual([atEnd.error, atEnd.data, atEnd.count], [null, [], total], 'a range that starts exactly at the end is an empty page');
    const beyond = await client.from('product_prices').select('id', { count: 'exact' }).eq('variant_id', variant.id).order('id').range(total + 5, total + 9);
    assert.equal(beyond.error.code, 'PGRST103');
    assert.equal(beyond.status, 416);
    assert.throws(() => client.from('product_prices').select('id', { count: 'planned' }), /only "exact"/);
  });

  test('rpc() resolves by argument names and returns PostgREST-shaped errors', async () => {
    const client = db.client(store.users.cashier);
    const contract = await client.rpc('get_pos_integration_contract');
    assert.equal(contract.error, null);
    assert.equal(contract.data.contract_id, 'bcm.pos');

    const missing = await client.rpc('finalize_paid_sale', { p_sale_id: '00000000-0000-4000-8000-000000000000' });
    assert.equal(missing.data, null);
    assert.equal(missing.error.message, 'Sale not found');
    assert.equal(missing.error.code, 'P0001');

    const unknown = await client.rpc('finalize_paid_sale', { p_wrong_name: 1 });
    assert.equal(unknown.error.code, 'PGRST202');
    assert.equal((await db.as(null).tryRpc('get_pos_integration_contract')).error.code, '42501', 'anon may not call the POS contract');
  });

  test('single() and maybeSingle() follow PostgREST semantics', async () => {
    const client = db.client(store.users.cashier);
    const outlets = await client.from('outlets').select('id,code').eq('is_active', true);
    assert.equal(outlets.data.length, 1);
    assert.equal((await client.from('outlets').select('id').eq('code', 'MAIN').single()).data.id, store.outlet.id);
    assert.equal((await client.from('outlets').select('id').eq('code', 'NOPE').maybeSingle()).data, null);
    const none = await client.from('outlets').select('id').eq('code', 'NOPE').single();
    assert.equal(none.error.code, 'PGRST116');
    const shiftless = await client.from('cashier_sessions').select('id').eq('status', 'open').maybeSingle();
    assert.equal(shiftless.data, null);
    await openShift(db, store);
    assert.ok((await client.from('cashier_sessions').select('id').eq('status', 'open').maybeSingle()).data.id);
  });
});
