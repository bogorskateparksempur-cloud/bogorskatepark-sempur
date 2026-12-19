import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const migration = await readFile(new URL('supabase/migrations/20261216100000_pos_cashier_payment_evidence_access.sql', root), 'utf8');
const smoke = await readFile(new URL('supabase/tests/pos_payment_evidence_access_smoke.sql', root), 'utf8');

test('cashier payment evidence Storage access is scoped to own organization and sale', () => {
  assert.match(migration, /bucket_id\s*=\s*'financial-evidence'/);
  assert.match(migration, /storage\.foldername\(name\)\)\[1\]\s*=\s*public\.current_user_org_id\(\)::text/);
  assert.match(migration, /storage\.foldername\(name\)\)\[2\]\s*=\s*'sale-payment'/);
  assert.match(migration, /public\.has_permission\('sales\.operate'\)/);
  assert.match(migration, /s\.cashier_user_id\s*=\s*auth\.uid\(\)\s+OR\s+public\.is_owner\(\)/);
});

test('payment evidence access does not grant payment verification or mutable storage rights', () => {
  assert.match(migration, /does not grant payment verification/i);
  assert.doesNotMatch(migration, /CREATE POLICY[\s\S]*FOR UPDATE/i);
  assert.doesNotMatch(migration, /CREATE POLICY[\s\S]*FOR DELETE/i);
  assert.match(smoke, /financial_evidence_pos_payment_upload/);
  assert.match(smoke, /financial_evidence_pos_payment_read/);
  assert.match(smoke, /cashier_user_id/);
});
