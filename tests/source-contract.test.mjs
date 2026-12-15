import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const read = (file) => readFile(resolve(root, file), 'utf8');

test('all required database migrations are present and ordered', async () => {
  const files = [
    'supabase/migrations/202612140001_foundation.sql',
    'supabase/migrations/202612140002_brand_product.sql',
    'supabase/migrations/202612140003_product_sku_atomic.sql',
    'supabase/migrations/202612140004_catalog_hardening.sql',
    'supabase/migrations/202612140005_rbac_settings_hardening.sql',
    'supabase/migrations/202612140006_inventory_receiving_stocktake.sql',
    'supabase/migrations/202612140007_inventory_returns_exceptions.sql',
    'supabase/migrations/202612140008_sales_payment_engine.sql',
    'supabase/migrations/202612140009_finance_accounting_settlement.sql',
    'supabase/migrations/202612140010_phase0_4_control_fixes.sql',
    'supabase/migrations/202612140011_phase0_4_accounting_completion.sql',
    'supabase/migrations/202612140012_phase0_4_settlement_compensation_and_queue.sql',
  ];
  for (const file of files) assert.ok((await read(file)).length > 100, `${file} missing or unexpectedly small`);
});

test('atomic product creation protects global SKU identity and owner scope', async () => {
  const sql = await read('supabase/migrations/202612140003_product_sku_atomic.sql');
  assert.match(sql, /unique index if not exists product_variants_sku_global_uidx[\s\S]*?on public\.product_variants \(sku\)/i);
  assert.match(sql, /create or replace function public\.create_product_with_variants[\s\S]*?security definer[\s\S]*?set search_path = public, pg_temp/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /public\.is_owner\(\)/i);
  assert.match(sql, /revoke all on function public\.create_product_with_variants\(jsonb\) from public, anon/i);
});

test('catalog hardening supports append-only variant identity and global barcode uniqueness', async () => {
  const sql = await read('supabase/migrations/202612140004_catalog_hardening.sql');
  assert.match(sql, /product_variants_barcode_global_uidx[\s\S]*?upper\(btrim\(barcode\)\)/i);
  assert.match(sql, /brands_sku_prefix_global_uidx/i);
  assert.match(sql, /brand_sku_prefix_registry/i);
  assert.match(sql, /cannot be reused/i);
  assert.match(sql, /create or replace function public\.append_product_variants/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /split_part\(sku, '-', 1\)/i);
  assert.match(sql, /create or replace function public\.update_product_master/i);
  assert.match(sql, /create or replace function public\.update_product_variant_details/i);
  assert.match(sql, /variant_active_prices/i);
});

test('frontend uses server RPCs and keeps future prices out of active-price selection', async () => {
  const app = await read('src/App.tsx');
  assert.match(app, /rpc\('create_product_with_variants'/);
  assert.match(app, /rpc\('append_product_variants'/);
  assert.match(app, /rpc\('update_product_master'/);
  assert.match(app, /rpc\('update_product_variant_details'/);
  assert.match(app, /rpc\('add_variant_price'/);
  assert.match(app, /new Date\(p\.effective_from\)\.getTime\(\)<=Date\.now\(\)/);
  assert.doesNotMatch(app, /product_prices'\)\.select\([^\n]*\.lte\('effective_from'/);
});

test('frontend and documentation do not contain service-role secrets', async () => {
  const [app, supabase, env] = await Promise.all([
    read('src/App.tsx'), read('src/lib/supabase.ts'), read('.env.example'),
  ]);
  assert.doesNotMatch(`${app}\n${supabase}\n${env}`, /service_role\s*[:=]/i);
  assert.match(env, /VITE_SUPABASE_ANON_KEY/);
});


test('Phase 0 architecture documents required data, flows, risks, and phase gates', async () => {
  const blueprint = await read('docs/PHASE0_ARCHITECTURE_BLUEPRINT.md');
  const roadmap = await read('docs/PHASE_ROADMAP_PHASE0_PHASE8.md');
  const risks = await read('docs/PHASE0_RISK_REGISTER.md');
  for (const term of ['data dictionary', 'Relationship outline', 'Accounting baseline', 'Security and data-integrity baseline', 'API contract principles', 'Test strategy', 'Phase acceptance gates']) {
    assert.ok(blueprint.toLowerCase().includes(term.toLowerCase()), `Blueprint missing ${term}`);
  }
  for (let phase = 0; phase <= 8; phase++) assert.match(roadmap, new RegExp(`Phase ${phase}`));
  for (const id of ['R-01','R-02','R-03','R-04','R-05','R-06','R-07','R-08','R-09','R-10','R-11','R-12']) assert.ok(risks.includes(id));
  assert.match(blueprint, /Not available for inspection[\s\S]*?Sistem_Konsinyasi_FO\.xlsx/);
});

test('Phase 1.2 permissions and settings are server controlled and immutable', async () => {
  const sql = await read('supabase/migrations/202612140005_rbac_settings_hardening.sql');
  assert.match(sql, /create table if not exists public\.permission_catalog/i);
  assert.match(sql, /create table if not exists public\.role_permissions/i);
  assert.match(sql, /create or replace function public\.has_permission/i);
  assert.match(sql, /create or replace function public\.create_system_setting_version/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
  assert.match(sql, /system_settings_immutable/i);
  assert.match(sql, /revoke insert, update, delete on public\.system_settings from anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.create_system_setting_version/i);
});


test('Phase 2 inventory requires inspection before stock, immutable ledger, and one monthly stocktake', async () => {
  const sql = await read('supabase/migrations/202612140006_inventory_receiving_stocktake.sql');
  assert.match(sql, /create table if not exists public\.goods_receipts/i);
  assert.match(sql, /create table if not exists public\.goods_receipt_lines/i);
  assert.match(sql, /create table if not exists public\.inventory_lots/i);
  assert.match(sql, /create table if not exists public\.stock_ledger/i);
  assert.match(sql, /p_accepted_qty::bigint \+ p_rejected_qty::bigint <> v_line\.received_qty/i);
  assert.match(sql, /insert into public\.stock_ledger[\s\S]*?accepted_receipt/i);
  assert.match(sql, /expires_at = accepted_at \+ interval '30 days'/i);
  assert.match(sql, /unique \(organization_id, outlet_id, period_start\)/i);
  assert.match(sql, /record_monthly_stocktake_investigation/i);
  assert.match(sql, /positive discrepancy must first be reconciled through a verified goods receipt/i);
  assert.match(sql, /prevent_inventory_fact_mutation/i);
  assert.match(sql, /inventory-evidence/);
  assert.match(sql, /create policy inventory_evidence_upload/i);
  assert.match(sql, /create policy inventory_evidence_read/i);
  assert.match(sql, /revoke insert, update, delete on public\.goods_receipts[\s\S]*?stock_ledger from anon, authenticated/i);
});


test('inventory UI uses trusted RPCs and private evidence upload rather than direct stock writes', async () => {
  const ui = await read('src/features/inventory/InventoryWorkspaces.tsx');
  const app = await read('src/App.tsx');
  assert.match(ui, /rpc\('create_goods_receipt'/);
  assert.match(ui, /rpc\('inspect_goods_receipt_line'/);
  assert.match(ui, /rpc\('start_monthly_stocktake'/);
  assert.match(ui, /rpc\('record_monthly_stocktake_count'/);
  assert.match(ui, /rpc\('record_monthly_stocktake_investigation'/);
  assert.match(ui, /rpc\('approve_monthly_stocktake'/);
  assert.match(ui, /storage\.from\('inventory-evidence'\)\.upload/);
  assert.doesNotMatch(ui, /from\('stock_ledger'\)\.insert|from\('inventory_lots'\)\.insert/);
  assert.match(app, /active==='Penerimaan Barang' \? <ReceivingWorkspace\/>/);
  assert.match(app, /active==='Persediaan' \? <InventoryWorkspace\/>/);
  assert.match(app, /active==='Stock Opname' \? <StocktakeWorkspace\/>/);
});


test('inventory SQL smoke checks cover RLS, RPC grants, private evidence and ledger immutability', async () => {
  const sql = await read('supabase/tests/inventory_security_smoke.sql');
  assert.match(sql, /goods_receipts/i);
  assert.match(sql, /stock_ledger/i);
  assert.match(sql, /has_function_privilege\('anon'/i);
  assert.match(sql, /inventory-evidence/i);
  assert.match(sql, /stock_ledger_immutable/i);
});


test('Phase 2.3 tracks damage/loss holds, 85 percent compensation, and auditable brand returns', async () => {
  const sql = await read('supabase/migrations/202612140007_inventory_returns_exceptions.sql');
  assert.match(sql, /create table if not exists public\.inventory_exceptions/i);
  assert.match(sql, /investigation_hold/i);
  assert.match(sql, /create table if not exists public\.brand_compensation_liabilities/i);
  assert.match(sql, /round\(v_price \* 0\.85 \* v_case\.quantity,2\)/i);
  assert.match(sql, /create table if not exists public\.brand_returns/i);
  assert.match(sql, /rejected_at_receipt/i);
  assert.match(sql, /investigated_exception/i);
  assert.match(sql, /create or replace function public\.confirm_brand_return_handover/i);
  assert.match(sql, /create trigger inventory_exceptions_no_delete/i);
  assert.match(sql, /create trigger brand_returns_no_delete/i);
  assert.match(sql, /grant execute on function public\.resolve_inventory_exception_case/i);
  assert.match(sql, /agreed_unit_price= v_case\.agreed_unit_price|v_price := v_case\.agreed_unit_price/i);
  assert.match(sql, /confirm_brand_return_handover/i);
});


test('inventory exception SQL smoke checks cover RLS, anonymous denial and history protection', async () => {
  const sql = await read('supabase/tests/inventory_exception_security_smoke.sql');
  assert.match(sql, /inventory_exceptions/i);
  assert.match(sql, /brand_compensation_liabilities/i);
  assert.match(sql, /has_function_privilege\('anon'/i);
  assert.match(sql, /inventory_exceptions_no_delete/i);
  assert.match(sql, /brand_returns_no_delete/i);
});


test('inventory exception security smoke checks cover owner-only resolution and return records', async () => {
  const sql = await read('supabase/tests/inventory_exception_security_smoke.sql');
  assert.match(sql, /create_inventory_exception_case/i);
  assert.match(sql, /resolve_inventory_exception_case/i);
  assert.match(sql, /create_brand_return/i);
  assert.match(sql, /inventory_exceptions_no_delete/i);
});

test('phase 0 reference audit documents workbook conflicts and reference boundaries', async () => {
  const doc = await readFile(new URL('../docs/PHASE0_REFERENCE_SOURCE_AUDIT_2026-12-14.md', import.meta.url), 'utf8');
  assert.match(doc, /85% brand; 15% toko/);
  assert.match(doc, /Diskon seluruhnya ditanggung brand/);
  assert.match(doc, /FIFO valuation tidak boleh diterapkan/);
  assert.match(doc, /tidak melakukan import workbook/);
});


test('Phase 3 sales engine derives 85/15 from original price and protects discount approvals', async () => {
  const sql = await read('supabase/migrations/202612140008_sales_payment_engine.sql');
  assert.match(sql, /create table if not exists public\.brand_discount_approvals/i);
  assert.match(sql, /customer_line_amount numeric\(18,2\) not null check \(customer_line_amount > 0\)/i);
  assert.match(sql, /create or replace function public\.create_brand_discount_approval/i);
  assert.match(sql, /a\.status='approved'[\s\S]*?a\.approved_discount>=v_discount_amount/i);
  assert.match(sql, /Duplicate SKU lines are not allowed; combine quantity/i);
  assert.doesNotMatch(sql, /round\(v_price\*0\.85/i);
  assert.match(sql, /v_brand_entitlement := \(v_price\*0\.85\*v_qty\)-v_discount_amount/i);
  assert.match(sql, /v_line_store := v_price\*0\.15\*v_qty/i);
  assert.match(sql, /'operations_pool_8_percent',v_subtotal\*\.08/i);
  assert.match(sql, /'social_campaign_3_5_percent',v_subtotal\*\.035/i);
  assert.match(sql, /'zakat_2_5_percent',v_subtotal\*\.025/i);
  assert.match(sql, /'bank_collective_1_percent',v_subtotal\*\.01/i);
  assert.match(sql, /'is_cash_expense',false/i);
  assert.match(sql, /v_brand_payable\+v_store_share <> v_subtotal-v_discount/i);
  assert.match(sql, /v_subtotal\*\.08\+v_subtotal\*\.035\+v_subtotal\*\.025\+v_subtotal\*\.01 <> v_store_share/i);
  assert.match(sql, /create or replace view public\.sellable_inventory_balances/i);
  assert.match(sql, /v_snapshots := v_snapshots \|\| jsonb_build_array\(jsonb_build_object\('variant_id',v_variant\.id[\s\S]*?'price',v_price/i);
  assert.match(sql, /v_line->>'price'/i);
  assert.match(sql, /Brand has no active consignment contract/i);
  assert.match(sql, /a\.status='approved'[\s\S]*?a\.approved_discount>=v_discount_amount/i);
  assert.match(sql, /Duplicate SKU lines are not allowed; combine quantity/i);
  assert.doesNotMatch(sql, /round\(v_price\*0\.85/i);
});

test('Phase 3 payment lifecycle is idempotent, reconciles unknown states and posts stock only after paid', async () => {
  const [sql, smoke] = await Promise.all([
    read('supabase/migrations/202612140008_sales_payment_engine.sql'),
    read('supabase/tests/sales_security_smoke.sql'),
  ]);
  assert.match(sql, /unique \(organization_id,idempotency_key\)/i);
  assert.match(sql, /status in \('pending','authorized','paid','failed','expired','unknown','reversed','refund_pending','refunded'\)/i);
  assert.match(sql, /create or replace function public\.reconcile_unknown_sale_payment/i);
  assert.match(sql, /create table if not exists public\.sale_payment_reconciliations/i);
  assert.match(sql, /Unknown payment must be reconciled before another tender/i);
  assert.match(sql, /create or replace function public\.reconcile_unknown_sale_payment/i);
  assert.match(sql, /Unresolved payment attempt must be reconciled before finalization/i);
  assert.match(sql, /Verified tender total must equal sale amount exactly/i);
  assert.match(sql, /case when p_status='paid' and p_tender_type='cash' then coalesce\(nullif\(btrim\(p_verification_source\),''\),'cashier_recorded'\)/i);
  assert.match(sql, /movement_type,quantity_delta[\s\S]*?'sale',-v_take/i);
  assert.match(sql, /order by l\.expires_at asc,l\.accepted_at asc,l\.id/i);
  assert.match(sql, /for update of l/i);
  assert.match(sql, /create trigger stock_ledger_serialize_variant before insert on public\.stock_ledger/i);
  assert.match(sql, /create or replace function public\.cancel_unpaid_sale/i);
  assert.match(sql, /Payment is paid, unresolved, or authorized; reconcile before cancellation/i);
  assert.match(smoke, /has_function_privilege\('anon'/i);
  assert.match(smoke, /sale_events_no_mutation/i);
  assert.match(smoke, /sale_payment_reconciliations_no_mutation/i);
});


test('Phase 3 sales UI calls authoritative RPCs and keeps retry keys stable', async () => {
  const [app,ui,adapter] = await Promise.all([read('src/App.tsx'),read('src/features/sales/SalesWorkspace.tsx'),read('src/lib/posIntegration.ts')]);
  assert.match(app,/active==='POS Kasir' \? <POSWorkspace\/>/);
  assert.match(app,/active==='Penjualan' \? <SalesWorkspace role=\{role==='staff'\?'cashier':role\}\/>/);
  assert.match(ui,/createPosSaleDraft\(supabase/);
  assert.match(adapter,/callRpc\(client, 'create_sale_draft_pos'/);
  assert.match(ui,/rpc\('create_brand_discount_approval'/);
  assert.match(ui,/recordPosPayment\(supabase/);
  assert.match(adapter,/callRpc\(client, 'record_sale_payment'/);
  assert.match(ui,/finalizePosSale\(supabase/);
  assert.match(adapter,/callRpc\(client, 'finalize_paid_sale'/);
  assert.match(ui,/sellable_inventory_balances/);
  assert.match(ui,/draftIdempotencyKey/);
  assert.match(ui,/paymentIdempotencyKey/);
  assert.match(ui,/Pembayaran belum dianggap lunas/);
});


test('Phase 4 finance journals are balanced, sales-derived, and settlement requires approval', async () => {
  const sql = await read('supabase/migrations/202612140009_finance_accounting_settlement.sql');
  assert.match(sql, /create table if not exists public\.finance_accounts/i);
  assert.match(sql, /create table if not exists public\.journal_entries/i);
  assert.match(sql, /create table if not exists public\.journal_lines/i);
  assert.match(sql, /check\(total_debit=total_credit\)/i);
  assert.match(sql, /create or replace function public\.post_paid_sale_journal/i);
  assert.match(sql, /brand_share_percent',85/i);
  assert.match(sql, /store_share_percent',15/i);
  assert.match(sql, /create or replace function public\.approve_brand_settlement/i);
  assert.match(sql, /create table if not exists public\.brand_transaction_fees/i);
  assert.match(sql, /create or replace function public\.record_brand_transaction_fee/i);
  assert.match(sql, /Only closed calendar months can be settled/i);
  assert.match(sql, /Idempotency key is already bound to a different provider fee/i);
  assert.match(sql, /organizations_seed_finance_accounts/i);
  assert.match(sql, /Provider fee exceeds remaining amount for the selected tender/i);
  assert.match(sql, /idempotency_key text not null/i);
  assert.match(sql, /create or replace function public\.create_expense_request[\s\S]*?p_idempotency_key text/i);
  assert.match(sql, /Every paid sale must have a posted sales journal/i);
  assert.match(sql, /status<>'approved'.*Settlement must be approved before payment/i);
  assert.match(sql, /create or replace function public\.create_monthly_brand_settlements/i);
  assert.match(sql, /unique\(organization_id,source_type,source_id\)/i);
  assert.match(sql, /journal_lines_immutable/i);
  assert.match(sql, /brand_transaction_fees_immutable/i);
  assert.match(sql, /brand_settlement_lines_immutable/i);
});

test('Phase 4 finance workspace is connected to navigation and server RPCs', async () => {
  const [app, finance, sales] = await Promise.all([
    read('src/App.tsx'), read('src/features/finance/FinanceWorkspace.tsx'), read('src/features/sales/SalesWorkspace.tsx'),
  ]);
  assert.match(app, /import \{ FinanceWorkspace \}/);
  assert.match(app, /\['Pembayaran','Settlement Brand','Pengeluaran'\]\.includes\(active\)/);
  assert.match(finance, /create_monthly_brand_settlements/);
  assert.match(finance, /approve_brand_settlement/);
  assert.match(finance, /mark_brand_settlement_paid/);
  assert.match(finance, /create_expense_request/);
  assert.match(finance, /post_paid_sale_journal/);
  assert.match(finance, /record_brand_transaction_fee/);
  assert.match(finance, /Biaya ini mengurangi kewajiban settlement brand, bukan hak toko 15%/);
  assert.doesNotMatch(sales, /post_paid_sale_journal/);
  const checkout = await read('supabase/migrations/202612140018_phase7_cashier_checkout_access.sql');
  assert.match(checkout, /perform public\.post_paid_sale_journal\(p_sale_id\)/);
});


test('Phase 0-4 corrective guardrails keep non-cash payments unknown until official reconciliation', async () => {
  const migration = await read('supabase/migrations/202612140010_phase0_4_control_fixes.sql');
  const salesUi = await read('src/features/sales/SalesWorkspace.tsx');
  const smoke = await read('supabase/tests/phase0_4_control_fixes_smoke.sql');
  assert.match(migration, /new\.tender_type <> 'cash' and new\.status = 'paid'/);
  assert.match(migration, /merchant_dashboard.*bank_statement.*edc_terminal_batch.*bank_confirmation/s);
  assert.match(migration, /v_due := \(v_start \+ interval '1 month'\)::date \+ 4/);
  assert.match(salesUi, /status:tender==='cash'\?'paid':'unknown'/);
  assert.match(salesUi, /reconcile_unknown_sale_payment/);
  assert.match(salesUi, /PAYMENT RECONCILIATION/);
  assert.match(smoke, /sale_payment_verification_guard/);
  assert.match(smoke, /payment_reconciliation_source_guard/);
});


test('Phase 0-4 completion fixes reconciled non-cash journals, private evidence, bank holidays and period locks', async () => {
  const [migration, smoke, evidence, salesUi, financeUi, bootstrap] = await Promise.all([
    read('supabase/migrations/202612140011_phase0_4_accounting_completion.sql'),
    read('supabase/tests/phase0_4_completion_smoke.sql'),
    read('src/lib/evidence.ts'),
    read('src/features/sales/SalesWorkspace.tsx'),
    read('src/features/finance/FinanceWorkspace.tsx'),
    read('docs/OWNER_BOOTSTRAP.sql'),
  ]);
  assert.match(migration, /sale_verified_tender_totals/);
  assert.match(migration, /r\.resolution_status='paid'/);
  assert.match(migration, /record_brand_transaction_fee[\s\S]*?sale_verified_tender_totals/);
  assert.match(migration, /bank_holidays/);
  assert.match(migration, /accounting_period_locks/);
  assert.match(migration, /journal_period_lock_guard/);
  assert.match(migration, /journal_header_balance_check/);
  assert.match(migration, /deferrable initially deferred/);
  assert.match(migration, /pg_advisory_xact_lock[\s\S]*?accounting-period/);
  assert.match(migration, /journal_line_count|line_count/);
  assert.match(migration, /Existing journal history contains unbalanced or incomplete entries/);
  const salesBase = await read('supabase/migrations/202612140008_sales_payment_engine.sql');
  assert.match(salesBase, /bc\.starts_on<=\(now\(\) at time zone 'Asia\/Jakarta'\)::date/);
  assert.match(migration, /accounting_trial_balance/);
  assert.match(migration, /accounting_profit_loss/);
  assert.match(migration, /accounting_balance_sheet/);
  assert.match(migration, /accounting_cash_movements/);
  assert.match(migration, /consignment_expiry_alerts[\s\S]*?interval '7 days'/);
  assert.match(migration, /financial-evidence/);
  assert.match(evidence, /upload\(path, file, \{ upsert: false/);
  assert.match(salesUi, /uploadFinancialEvidence\(approvalEvidence,'discount-approval'\)/);
  assert.match(salesUi, /uploadFinancialEvidence\(reconcileEvidence,'payment-reconciliation'\)/);
  assert.match(financeUi, /close_accounting_period/);
  assert.match(financeUi, /add_bank_holiday/);
  assert.match(financeUi, /uploadFinancialEvidence\(file,'settlement'\)/);
  assert.match(financeUi, /accounting_trial_balance/);
  assert.match(smoke, /journal_period_lock_guard/);
  assert.match(bootstrap, /one-time only/);
  assert.match(bootstrap, /REPLACE-WITH-OWNER-EMAIL/);
});

test('Phase 0-4 compensation is journaled separately and paid with the monthly brand settlement', async () => {
  const [migration, smoke, financeUi] = await Promise.all([
    read('supabase/migrations/202612140012_phase0_4_settlement_compensation_and_queue.sql'),
    read('supabase/tests/phase0_4_compensation_and_queue_smoke.sql'),
    read('src/features/finance/FinanceWorkspace.tsx'),
  ]);
  assert.match(migration, /brand_settlement_compensation_lines/);
  assert.match(migration, /compensation_payable/);
  assert.match(migration, /'2020','Utang Kompensasi Brand'/);
  assert.match(migration, /'5030','Beban Kompensasi Kerusakan\/Kehilangan'/);
  assert.match(migration, /post_compensation_liability_journal/);
  assert.match(migration, /brand_compensation_liabilities l set status='settled'/);
  assert.match(migration, /sync_brand_settlement_compensation/);
  assert.match(migration, /Unassigned pending compensation exists for this brand/);
  assert.match(migration, /public\.unresolved_sale_payment_attempts/);
  assert.match(migration, /Financial evidence must exist in the private financial-evidence bucket/);
  assert.match(financeUi, /compensation_payable/);
  assert.match(financeUi, /rpc\('sync_brand_settlement_compensation'/);
  assert.match(financeUi, /type="file" accept="image\/jpeg,image\/png,image\/webp,application\/pdf" onChange=\{e=>setFeeEvidence/);
  assert.match(smoke, /compensation_payable/);
});

test('sales reconciliation queue excludes already reconciled UNKNOWN payment attempts', async () => {
  const [migration, ui] = await Promise.all([
    read('supabase/migrations/202612140012_phase0_4_settlement_compensation_and_queue.sql'),
    read('src/features/sales/SalesWorkspace.tsx'),
  ]);
  assert.match(migration, /where sp\.status='unknown'[\s\S]*?not exists\(select 1 from public\.sale_payment_reconciliations/);
  assert.match(ui, /from\('unresolved_sale_payment_attempts'\)/);
  assert.doesNotMatch(ui, /from\('sale_payments'\)\.select\('id,sale_id,tender_type,amount,provider_reference,created_at'\)\.eq\('status','unknown'\)/);
});

test('Phase 0-4 deep audit explicitly gates customer reversals and late provider fee settlement adjustments', async () => {
  const audit = await read('docs/PHASE0_4_DEEP_AUDIT_v0.4.5.md');
  const status = await read('docs/PHASE_STATUS_v0.4.5.md');
  const finance = await read('supabase/migrations/202612140011_phase0_4_accounting_completion.sql');
  const compensation = await read('supabase/migrations/202612140012_phase0_4_settlement_compensation_and_queue.sql');
  assert.match(audit, /Customer returns\/refunds\/reversals are not implemented end-to-end/);
  assert.match(audit, /Late provider fees after a settlement draft are blocked/);
  assert.match(audit, /do not bypass the guard/);
  assert.match(status, /NOT ACCEPTED|In progress/);
  assert.match(finance, /Settlement already exists for this period; use an approved adjustment workflow/);
  assert.match(compensation, /sync_brand_settlement_compensation/);
  assert.doesNotMatch(compensation, /sync_brand_settlement_provider_fees/);
});

test('cashier sessions are server-enforced, auditable, and reconciled before closing', async () => {
  const [sql, ui, smoke] = await Promise.all([
    read('supabase/migrations/202612140013_cashier_session_control.sql'),
    read('src/features/sales/SalesWorkspace.tsx'),
    read('supabase/tests/cashier_session_security_smoke.sql'),
  ]);
  assert.match(sql, /create table if not exists public\.cashier_sessions/i);
  assert.match(sql, /cashier_one_open_session_per_user_outlet/i);
  assert.match(sql, /create or replace function public\.open_cashier_session/i);
  assert.match(sql, /create or replace function public\.close_cashier_session/i);
  assert.match(sql, /status='pending_payment'[\s\S]*?Cannot close session while sales are awaiting payment/i);
  assert.match(sql, /cashier_sessions_audit/i);
  assert.match(sql, /sales_require_open_cashier_session/i);
  assert.match(sql, /sale_payments_require_open_cashier_session/i);
  assert.match(sql, /cashier_user_id=auth\.uid\(\)[\s\S]*?status='open' for update/i);
  assert.match(ui, /rpc\('open_cashier_session'/);
  assert.match(ui, /rpc\('close_cashier_session'/);
  assert.match(ui, /cashierSessionId:cashierSession\.id/);
  assert.match(ui, /!cashierSession/);
  assert.match(smoke, /has_function_privilege\('anon'/i);
});

test('Phase 0-4 continuation adds audited customer returns, refund payout journals and exchange guardrails', async () => {
  const sql = await read('supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql');
  const ui = await read('src/features/sales/ReturnsAndAdjustmentsWorkspace.tsx');
  assert.match(sql,/create table if not exists public\.customer_returns/i);
  assert.match(sql,/create table if not exists public\.customer_return_lines/i);
  assert.match(sql,/create table if not exists public\.customer_refund_payouts/i);
  assert.match(sql,/create or replace function public\.request_customer_return/i);
  assert.match(sql,/create or replace function public\.approve_customer_return/i);
  assert.match(sql,/create or replace function public\.record_customer_refund_payout/i);
  assert.match(sql,/sale_return/i);
  assert.match(sql,/refund_payout/i);
  assert.match(sql,/financial-evidence/i);
  assert.match(ui,/request_customer_return/);
  assert.match(ui,/approve_customer_return/);
  assert.match(ui,/record_customer_refund_payout/);
  assert.match(sql,/apply_brand_return_adjustment_to_settlement/);
  assert.match(sql,/finance_account_id\('1070'\)/);
});

test('post-settlement provider fee adjustment never mutates paid historical settlements', async () => {
  const sql = await read('supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql');
  const ui = await read('src/features/sales/ReturnsAndAdjustmentsWorkspace.tsx');
  assert.match(sql,/create table if not exists public\.provider_fee_adjustments/i);
  assert.match(sql,/create or replace function public\.record_post_settlement_provider_fee/i);
  assert.match(sql,/create or replace function public\.apply_provider_fee_adjustment_to_settlement/i);
  assert.match(sql,/status='paid'/i);
  assert.match(sql,/post_settlement_fee_adjustments/i);
  assert.match(sql,/finance\.provider_fee\.adjust/i);
  assert.match(ui,/record_post_settlement_provider_fee/);
  assert.match(ui,/apply_provider_fee_adjustment_to_settlement/);
});

test('scheduled consignment notifications are deduplicated, user-scoped and scheduled server-side', async () => {
  const sql = await read('supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql');
  const app = await read('src/App.tsx');
  assert.match(sql,/create table if not exists public\.operational_notifications/i);
  assert.match(sql,/create or replace function public\.enqueue_consignment_expiry_notifications/i);
  assert.match(sql,/cron\.schedule/i);
  assert.match(sql,/unique\(organization_id,recipient_user_id,notification_type,entity_id,alert_bucket,scheduled_for\)/i);
  assert.match(sql,/grant update\(read_at\)/i);
  assert.match(app,/operational_notifications/);
  assert.match(app,/markNotificationRead/);
});

test('cashier access is multi-user, session-bound, role-aware and not owner-only', async () => {
  const sql = await read('supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql');
  const app = await read('src/App.tsx');
  const salesUi = await read('src/features/sales/SalesWorkspace.tsx');
  assert.match(sql,/has_permission\('sales\.operate'\)/);
  assert.match(sql,/cashier_user_id=auth\.uid\(\)/);
  assert.match(sql,/sales_scoped_read/);
  assert.match(sql,/sale_lines_scoped_read/);
  assert.match(sql,/set_organization_user_access/);
  assert.match(app,/profileRole==='owner'.*profileRole==='cashier'/s);
  assert.match(app,/role==='cashier'/);
  assert.match(salesUi,/role==='owner'/);
});

test('backup and restore tooling verifies archive integrity and protects production restore', async () => {
  const backup = await read('scripts/backup-db.sh');
  const restore = await read('scripts/restore-db.sh');
  const docs = await read('docs/BACKUP_RESTORE_RUNBOOK.md');
  assert.match(backup,/pg_dump/);
  assert.match(backup,/pg_restore --list/);
  assert.match(backup,/sha256sum/);
  assert.match(restore,/RESTORE_TO_ISOLATED_TARGET/);
  assert.match(restore,/ALLOW_PRODUCTION_RESTORE/);
  assert.match(restore,/Production restore is intentionally unsupported/);
  assert.match(restore,/TARGET_TABLES/);
  assert.match(docs,/Post-restore checks/);
});

test('customer return journals reverse the returned item allocation and brand receivables reconcile through later settlements', async () => {
  const sql = await read('supabase/migrations/202612140014_returns_fees_notifications_multicashier.sql');
  const ui = await read('src/features/sales/ReturnsAndAdjustmentsWorkspace.tsx');
  assert.match(sql,/brand_receivable_reversal/);
  assert.match(sql,/finance_account_id\('1070'\)/);
  assert.match(sql,/create table if not exists public\.brand_return_adjustments/i);
  assert.match(sql,/create table if not exists public\.brand_settlement_return_adjustment_lines/i);
  assert.match(sql,/applied_amount/);
  assert.match(sql,/return_adjustments=return_adjustments\+v_apply/);
  assert.match(sql,/v_set\.period_start<=v_source\.period_end/);
  assert.match(ui,/apply_brand_return_adjustment_to_settlement/);
});
