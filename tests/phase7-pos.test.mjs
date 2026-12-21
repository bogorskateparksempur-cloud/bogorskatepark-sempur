import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const pos=readFileSync(new URL('../src/features/pos/POSWorkspace.tsx',import.meta.url),'utf8');
const sales=readFileSync(new URL('../src/features/sales/SalesWorkspace.tsx',import.meta.url),'utf8');
const migration=readFileSync(new URL('../supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql',import.meta.url),'utf8');
const salesSql=readFileSync(new URL('../supabase/migrations/202612140008_sales_payment_engine.sql',import.meta.url),'utf8');
const receiptSql=readFileSync(new URL('../supabase/migrations/202612140016_phase7_pos_receipt_audit.sql',import.meta.url),'utf8');
const integration=readFileSync(new URL('../src/lib/posIntegration.ts',import.meta.url),'utf8');
test('Management no longer embeds a duplicate cashier terminal; cashiers retain only the returns workflow here',()=>{
 assert.doesNotMatch(app,/label: 'POS Kasir'/);assert.doesNotMatch(app,/POSWorkspace|active==='POS Kasir'/);assert.match(app,/role==='cashier'\?'Retur & Refund':'Ringkasan'/);assert.match(app,/role==='cashier' \? navItems\.filter\(n=>n\.label==='Retur & Refund'\)/);
});
test('Management Penjualan does not expose cashier shift, offline queue, checkout, or payment-entry controls',()=>{
 assert.match(sales,/role==='cashier'&&<>[\s\S]*CASH DRAWER CONTROL/);
 assert.match(sales,/role==='cashier'&&<>[\s\S]*RESILIENT POS/);
 assert.match(sales,/role==='cashier'&&<>[\s\S]*NEW TRANSACTION/);
 assert.match(sales,/s\.status==='pending_payment'&&role==='cashier'/);
 assert.match(sales,/role==='cashier'&&selectedSale/);
});
test('POS reuses the canonical sales engine instead of duplicating pricing and accounting logic',()=>{
 assert.match(pos,/<SalesWorkspace role="cashier" \/>/);assert.match(pos,/tidak mengurangi stok, menerima pembayaran, atau membuat jurnal/);assert.match(sales,/createPosSaleDraft\(supabase/);assert.match(sales,/recordPosPayment\(supabase/);assert.match(sales,/finalizePosSale\(supabase/);assert.match(integration,/callRpc\(client, 'create_sale_draft_pos'/);assert.match(integration,/callRpc\(client, 'record_sale_payment'/);assert.match(integration,/callRpc\(client, 'finalize_paid_sale'/);assert.doesNotMatch(sales,/post_paid_sale_journal/);
});
test('offline queue stores uncommitted intents with stable idempotency and server revalidation',()=>{
 const queue=readFileSync(new URL('../src/features/pos/offlineQueue.ts',import.meta.url),'utf8');
 assert.match(queue,/idempotencyKey: id/);assert.match(queue,/clientTransactionId: `BCM-\$\{id\}`/);assert.match(queue,/indexedDB\.open/);
 assert.match(sales,/createOfflineSaleIntent\(\{id:idempotencyKey/);assert.match(sales,/idempotencyKey:intent\.idempotencyKey/);assert.match(sales,/createPosSaleDraft\(supabase/);
 assert.match(sales,/state:ambiguous\?'pending':'conflict'/);assert.match(sales,/BELUM TRANSAKSI/);
 assert.doesNotMatch(queue,/localStorage/);
});
test('barcode scan resolves active catalogue barcode and does not write stock directly',()=>{
 assert.match(sales,/select\('id,sku,barcode,variant_name,is_active,product_id,brand_id'\)/);
 assert.match(sales,/function addScannedBarcode/);assert.match(sales,/v\.barcode&&v\.barcode\.trim\(\)/);
 assert.match(sales,/Belum mengurangi stok|belum mengurangi stok/);
});
test('receipts are only loaded for paid sales and require paid payment evidence',()=>{
 assert.match(sales,/sale\.status!=='paid'\|\|sale\.payment_state!=='paid'/);
 assert.match(sales,/\.eq\('status','paid'\)/);assert.match(sales,/Struk ditahan: detail item atau bukti pembayaran paid tidak ditemukan/);
 assert.match(sales,/window\.print\(\)/);assert.match(sales,/rpc\('record_sale_receipt_print'/);assert.match(sales,/Cetak ulang wajib menyertakan alasan/);
});
test('receipt print audit is append-only, permission checked and paid-only',()=>{
 assert.match(receiptSql,/create table if not exists public\.sale_receipt_print_events/);assert.match(receiptSql,/public\.has_permission\('sales\.operate'\)/);assert.match(receiptSql,/v_sale\.status<>'paid' or v_sale\.payment_state<>'paid'/);assert.match(receiptSql,/Verified paid payment evidence is required/);assert.match(receiptSql,/reprint reason of at least 8 characters/i);assert.match(receiptSql,/revoke all on function public\.record_sale_receipt_print/);assert.match(receiptSql,/grant execute on function public\.record_sale_receipt_print/);
});
test('existing cashier session, server allocation and 85\/15 controls remain in place',()=>{
 assert.match(sales,/rpc\('open_cashier_session'/);assert.match(sales,/rpc\('close_cashier_session'/);assert.match(sales,/Buka sesi kasir terlebih dahulu/);assert.match(salesSql,/v_brand_entitlement := \(v_price\*0\.85\*v_qty\)-v_discount_amount/);assert.match(salesSql,/internal_allocation/);assert.match(salesSql,/store_share_percent',15/);
});
test('POS source checkpoint includes only ordered additive migrations',()=>{
 const files=readdirSync(new URL('../supabase/migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort();assert.equal(files.length,32);assert.equal(files.at(-1),'20261221090000_bi_inventory_analytics_readonly.sql');assert.equal(files.at(-2),'20261220100000_api_role_least_privilege_alignment.sql');assert.equal(files.at(-3),'20261219114058_revoke_delete_hr_payroll_from_api_roles.sql');assert.equal(files.at(-4),'20261219113038_harden_revoke_truncate_trigger_references_maintain.sql');assert.equal(files.at(-5),'20261217090000_pos_operational_sales_summary.sql');
});

test('stale close reservation is recovered only after server confirms open',()=>{
 const queue=readFileSync(new URL('../src/features/pos/offlineQueue.ts',import.meta.url),'utf8');
 const sales=readFileSync(new URL('../src/features/sales/SalesWorkspace.tsx',import.meta.url),'utf8');
 assert.match(queue,/recoverOfflineSessionClose\(sessionId: string, serverStatus: 'open' \| 'closed' \| 'unknown'\)/);
 assert.match(queue,/if \(serverStatus !== 'open'\) return/);
 assert.match(queue,/if \(guard\?\.state === 'closing' && Number\.isFinite\(guardAgeMs\) && guardAgeMs >= STALE_CLOSE_GUARD_MS\)/);
 assert.match(queue,/const STALE_CLOSE_GUARD_MS = 5 \* 60 \* 1000/);
 assert.match(sales,/recoverOfflineSessionClose\(sessionData\.id,'open'\)/);
});

test('offline queue and close-session reservation serialize across tabs',()=>{
 const queue=readFileSync(new URL('../src/features/pos/offlineQueue.ts',import.meta.url),'utf8');
 assert.match(queue,/const GUARD_STORE_NAME = 'session-guards'/);
 assert.match(queue,/const DB_VERSION = 3/);
 assert.match(queue,/db\.transaction\(\[STORE_NAME, GUARD_STORE_NAME\], 'readwrite'\)/);
 assert.match(queue,/beginOfflineSessionClose/);
 assert.match(queue,/guard\.state === 'closing' \|\| guard\.state === 'closed'/);
 assert.match(queue,/blockedCount = intents\.map\(validateIntent\)\.filter\(intent => intent\.cashierSessionId === sessionId\)\.length/);
 assert.match(queue,/finalizeOfflineSessionClose/);
 assert.match(queue,/cancelOfflineSessionClose/);
 assert.match(sales,/beginOfflineSessionClose\(cashierSession\.id\)/);
 assert.match(sales,/finalizeOfflineSessionClose\(cashierSession\.id\)/);
 assert.match(sales,/cancelOfflineSessionClose\(cashierSession\.id\)/);
 assert.ok(sales.indexOf('beginOfflineSessionClose(cashierSession.id)')<sales.indexOf("rpc('close_cashier_session'"));
});
