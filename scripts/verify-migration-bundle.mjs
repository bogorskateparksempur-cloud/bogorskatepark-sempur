import { readdir, readFile, access } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const migrationsDir = join(root, 'supabase', 'migrations');
const testsDir = join(root, 'supabase', 'tests');
const migrations = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
const tests = (await readdir(testsDir)).filter((name) => name.endsWith('.sql')).sort();
const errors = [];

if (migrations.length !== 32) errors.push(`Expected 32 migrations, found ${migrations.length}`);
const expectedPrefixes = [
  ...Array.from({ length: 24 }, (_, i) => `202612140${String(i + 1).padStart(3, '0')}_`),
  '20261215161930_',
  '20261215162000_',
  '20261216100000_',
  '20261217090000_',
  '20261219113038_',
  '20261219114058_',
  '20261220100000_',
  '20261221090000_',
];
for (let i = 0; i < migrations.length; i += 1) {
  if (!migrations[i].startsWith(expectedPrefixes[i] || '\\0')) {
    errors.push(`Migration sequence gap/order error at ${migrations[i]} (expected ${expectedPrefixes[i] || 'no additional migration'})`);
  }
  const sql = await readFile(join(migrationsDir, migrations[i]), 'utf8');
  const dollarTags = [...sql.matchAll(/\$[A-Za-z_][A-Za-z_0-9]*\$|\$\$/g)].map((m) => m[0]);
  const counts = new Map();
  for (const tag of dollarTags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  for (const [tag, count] of counts) if (count % 2 !== 0) errors.push(`${migrations[i]} has unbalanced ${tag} delimiters (${count})`);
  if (/\b(TODO|FIXME|PLACEHOLDER)\b/i.test(sql)) errors.push(`${migrations[i]} contains an unresolved TODO/FIXME/PLACEHOLDER marker`);
}

const requiredTests = [
  'catalog_security_smoke.sql',
  'inventory_security_smoke.sql',
  'sales_security_smoke.sql',
  'finance_security_smoke.sql',
  'phase5_hr_payroll_smoke.sql',
  'phase7_pos_idempotency_scope_smoke.sql',
  'phase7_pos_receipt_audit_smoke.sql',
  'phase7_cashier_checkout_access_smoke.sql',
  'phase8_provider_reference_uniqueness_smoke.sql',
  'phase8_cross_table_provider_reference_smoke.sql',
  'phase8_payment_idempotency_payload_binding_smoke.sql',
  'phase8_provider_reference_update_guard_smoke.sql',
  'pos_integration_contract_smoke.sql',
  'phase8_pos_draft_payload_binding_smoke.sql',
  'single_active_store_security_smoke.sql',
  'pos_payment_evidence_access_smoke.sql',
  'pos_operational_sales_summary_smoke.sql',
  'api_roles_privilege_hardening_smoke.sql',
  'analytics_readonly_smoke.sql',
];
for (const name of requiredTests) {
  if (!tests.includes(name)) errors.push(`Required SQL smoke test missing: ${name}`);
}
for (const name of tests) {
  const sql = await readFile(join(testsDir, name), 'utf8');
  const tags = [...sql.matchAll(/\$[A-Za-z_][A-Za-z_0-9]*\$|\$\$/g)].map((m) => m[0]);
  const counts = new Map();
  for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  for (const [tag, count] of counts) if (count % 2 !== 0) errors.push(`${name} has unbalanced ${tag} delimiters (${count})`);
}

await access(join(root, 'scripts', 'run-staging-acceptance.mjs')).catch(() => errors.push('Staging acceptance runner missing'));
if (errors.length) {
  console.error('Migration bundle verification FAILED');
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(`Migration bundle verification passed: ${migrations.length} ordered migrations, ${tests.length} SQL smoke tests, required test inventory present.`);
}
