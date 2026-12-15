import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('payment idempotency replay rejects any material request payload mismatch', async () => {
  const migration = await read('supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql');
  for (const field of ['tender_type', 'amount', 'status', 'provider_name', 'provider_reference', 'evidence_path', 'verification_source']) {
    assert.match(migration, new RegExp(`v_existing_payment\\.${field} is distinct from`, 'i'), field);
  }
  assert.match(migration, /pg_advisory_xact_lock\(hashtextextended\(v_org::text \\|\\| ':sale-payment-idempotency:'/);
  assert.match(migration, /Payment idempotency key is already bound to a different payment request/);
  assert.match(migration, /using errcode='22023'/);
});

test('matching payment retry is checked before open-session and pending-sale requirements', async () => {
  const migration = await read('supabase/migrations/202612140021_phase8_payment_idempotency_payload_binding.sql');
  const replay = migration.indexOf('if found then');
  const access = migration.indexOf('perform public.assert_cashier_sale_access(p_sale_id)');
  const pending = migration.indexOf("if v_sale.status<>'pending_payment'");
  assert.ok(replay >= 0 && access > replay && pending > access);
  assert.match(migration, /v_sale\.cashier_user_id is distinct from auth\.uid\(\)/);
  assert.match(migration, /Cashier can replay only their own session sale/);
});
