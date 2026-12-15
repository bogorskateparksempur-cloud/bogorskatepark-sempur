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
 assert.equal(migrations.length,25);
 assert.equal(migrations[0],'202612140001_foundation.sql');
 assert.equal(migrations[23],'202612140024_phase8_pos_draft_payload_binding.sql');
 assert.equal(migrations.at(-1),'20261215161930_bcm_security_revoke_public_execute_on_trigger_functions.sql');
});
