import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('Phase 8 provider reference uniqueness is enforced by a database unique index', async () => {
  const migration = await read('supabase/migrations/202612140019_phase8_provider_reference_uniqueness.sql');
  const smoke = await read('supabase/tests/phase8_provider_reference_uniqueness_smoke.sql');
  assert.match(migration, /create unique index if not exists sale_payments_provider_reference_uidx/i);
  assert.match(migration, /organization_id[\s\S]*?tender_type[\s\S]*?lower\(btrim\(provider_reference\)\)/i);
  assert.match(migration, /having count\(\*\) > 1[\s\S]*?raise exception/i);
  assert.match(migration, /never deletes, merges, or rewrites historical payment rows/i);
  assert.match(smoke, /pg_get_indexdef/);
  assert.match(smoke, /UNIQUE/);
});

test('provider reference uniqueness is partial and ignores absent/blank references', async () => {
  const migration = await read('supabase/migrations/202612140019_phase8_provider_reference_uniqueness.sql');
  assert.match(migration, /where provider_reference is not null\s+and btrim\(provider_reference\) <> ''/i);
});

test('Phase 8 migration 020 protects provider references across payment and reconciliation tables', async () => {
  const migration = await read('supabase/migrations/202612140020_phase8_cross_table_provider_reference_guard.sql');
  const smoke = await read('supabase/tests/phase8_cross_table_provider_reference_smoke.sql');
  assert.match(migration, /sale_payment_reconciliations[\s\S]*?sale_payments/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
  assert.match(migration, /before insert on public\.sale_payments/i);
  assert.match(migration, /before insert on public\.sale_payment_reconciliations/i);
  assert.match(migration, /payment_id<>v_payment_id/i);
  assert.match(migration, /using errcode='23505'/i);
  assert.match(smoke, /guard_cross_table_provider_reference/i);
  assert.match(smoke, /pg_trigger/i);
});

test('Phase 8 cross-table provider-reference migration preflights historical collisions without rewriting rows', async () => {
  const migration = await read('supabase/migrations/202612140020_phase8_cross_table_provider_reference_guard.sql');
  assert.match(migration, /count\(distinct payment_id\) > 1/i);
  assert.match(migration, /raise exception[\s\S]*?retrying migration/i);
  assert.doesNotMatch(migration, /\b(delete\s+from|update\s+public\.(sale_payments|sale_payment_reconciliations))\b/i);
});
