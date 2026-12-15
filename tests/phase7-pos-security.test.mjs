import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const migration=fs.readFileSync(path.join(root,'supabase/migrations/202612140017_phase7_pos_idempotency_scope.sql'),'utf8');
const sales=fs.readFileSync(path.join(root,'src/features/sales/SalesWorkspace.tsx'),'utf8');
const integration=fs.readFileSync(path.join(root,'src/lib/posIntegration.ts'),'utf8');

test('POS draft idempotency replay is scoped to the same authenticated cashier and open session',()=>{
  assert.match(migration,/cashier_user_id=auth\.uid\(\)/);
  assert.match(migration,/cashier_session_id is distinct from p_cashier_session_id/);
  assert.match(migration,/status='open'/);
  assert.match(migration,/v_existing\.outlet_id is distinct from p_outlet_id/);
  assert.match(migration,/public\.create_sale_draft\(/);
});

test('authenticated clients can only call the scoped POS draft entry point',()=>{
  assert.match(migration,/revoke all on function public\.create_sale_draft\(uuid,text,text,jsonb,uuid\) from public,anon,authenticated/);
  assert.match(migration,/grant execute on function public\.create_sale_draft_pos\(uuid,text,text,jsonb,uuid\) to authenticated/);
  assert.match(integration,/callRpc\(client, 'create_sale_draft_pos'/);
  assert.match(sales,/createPosSaleDraft\(supabase/);
  assert.doesNotMatch(sales,/rpc\('create_sale_draft(_pos)?'/);
});

const checkout=fs.readFileSync(path.join(root,'supabase/migrations/202612140018_phase7_cashier_checkout_access.sql'),'utf8');

test('cashier checkout payment, finalization and journal are limited to own open session sales',()=>{
  assert.equal((checkout.match(/perform public\.assert_cashier_sale_access\(p_sale_id\)/g)||[]).length,3);
  assert.match(checkout,/v_sale\.cashier_user_id is distinct from auth\.uid\(\)/);
  assert.match(checkout,/cashier_user_id=auth\.uid\(\) and status='open'/);
  assert.match(checkout,/public\.has_permission\('sales\.operate'\)/);
});

test('cashier and non-owner manager cannot self-verify non-cash payments',()=>{
  assert.match(checkout,/p_status='paid' and p_tender_type<>'cash' and not public\.is_owner\(\)/);
  assert.match(checkout,/Non-cash payments require owner-controlled trusted reconciliation/);
});

test('receipt print audit visibility is scoped to cashier sale or authorized manager',()=>{
  assert.match(checkout,/drop policy if exists sale_receipt_print_events_read/);
  assert.match(checkout,/s\.cashier_user_id=auth\.uid\(\) or public\.is_owner\(\)/);
  assert.match(checkout,/public\.current_user_role\(\) in \('admin','supervisor'\)/);
});

test('sale finalization posts the balanced journal atomically with paid status and stock',()=>{
  const finalize=checkout.slice(checkout.indexOf('create or replace function public.finalize_paid_sale'),checkout.indexOf('create or replace function public.post_paid_sale_journal'));
  assert.match(finalize,/perform public\.post_paid_sale_journal\(p_sale_id\)/);
});
