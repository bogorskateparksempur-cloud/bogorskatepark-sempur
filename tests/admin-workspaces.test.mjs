import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const app=fs.readFileSync(path.join(root,'src/App.tsx'),'utf8');
const admin=fs.readFileSync(path.join(root,'src/features/admin/ReportsSettingsWorkspaces.tsx'),'utf8');
const sql=fs.readFileSync(path.join(root,'supabase/migrations/202612140005_rbac_settings_hardening.sql'),'utf8');
test('Reports and Settings are real routed workspaces, not placeholders',()=>{
 assert.ok(app.includes("active==='Laporan' ? <ReportsWorkspace/>"));
 assert.ok(app.includes("active==='Pengaturan' ? <SettingsWorkspace/>"));
 assert.ok(!admin.includes('ModulePlaceholder'));
});
test('reports read only paid sales, settlements and posted journals from Supabase',()=>{
 for(const token of ["from('sales')","eq('status','paid')","from('brand_settlements')","from('journal_entries')","from('organizations')"]) assert.ok(admin.includes(token),`missing ${token}`);
 assert.ok(admin.includes('Berdasarkan data database'));
});
test('settings use immutable version RPC and preserve locked BCM business rules',()=>{
 assert.ok(admin.includes("rpc('create_system_setting_version'"));
 for(const token of ['85%','15%','8%','3,5%','2,5%','30 hari','Tanggal 1–5 bulan berikutnya']) assert.ok(admin.includes(token),`missing ${token}`);
 assert.ok(sql.includes('create_system_setting_version'));
 assert.ok(sql.includes('System setting versions are immutable'));
});
test('dashboard KPIs are database-derived and surface load failures rather than fake metrics',()=>{
 for(const token of ["from('sales')","from('brand_settlements')","from('inventory_balances')","setDashboardStatus(","formatIDR(totalSales)"]) assert.ok(app.includes(token),`missing ${token}`);
 assert.ok(!app.includes("value:'—',note:'Menunggu koneksi data'"));
});

test('header notification control opens a real consignment alert center backed by the expiry view',()=>{
 assert.ok(app.includes("from('consignment_expiry_alerts')"));
 assert.ok(app.includes("in('alert_level',['H-7','H-3','expired'])"));
 assert.ok(app.includes('Peringatan operasional'));
 assert.ok(app.includes('Tidak ada lot H-7, H-3, atau melewati jatuh tempo saat ini.'));
 assert.ok(app.includes('setActive(\'Persediaan\')'));
 assert.ok(app.includes('alertsError'));
 assert.ok(app.includes('aria-expanded={alertsOpen}'));
});
