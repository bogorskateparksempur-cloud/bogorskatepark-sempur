import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
test('final audit does not falsely declare Phase 0-4 accepted and enumerates concrete gaps',()=>{
 const d=fs.readFileSync(path.join(root,'docs/PHASE0_4_FINAL_ACCEPTANCE_GAP_AUDIT_v0.4.6.md'),'utf8');
 for(const s of ['NOT accepted','ModulePlaceholder','customer-return/refund/exchange','Cashier-session lifecycle','backup and restore','85%','15%','BLOCKED']) assert.ok(d.includes(s),`missing ${s}`);
});
test('release version and migration count remain consistent with audited source',()=>{
 const p=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 assert.match(p.version,/^\d+\.\d+\.\d+$/);
 const migrations=fs.readdirSync(path.join(root,'supabase/migrations')).filter(x=>x.endsWith('.sql')).sort();
 assert.equal(migrations.length,32);
 assert.equal(migrations[0],'202612140001_foundation.sql');
 assert.equal(migrations.at(-1),'20261221090000_bi_inventory_analytics_readonly.sql');assert.equal(migrations.at(-2),'20261220100000_api_role_least_privilege_alignment.sql');assert.equal(migrations.at(-3),'20261219114058_revoke_delete_hr_payroll_from_api_roles.sql');assert.equal(migrations.at(-4),'20261219113038_harden_revoke_truncate_trigger_references_maintain.sql');assert.equal(migrations.at(-5),'20261217090000_pos_operational_sales_summary.sql');
});
