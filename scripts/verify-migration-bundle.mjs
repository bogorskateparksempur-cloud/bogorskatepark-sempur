import { readdir, readFile, access } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const migrationsDir = join(root, 'supabase', 'migrations');
const testsDir = join(root, 'supabase', 'tests');
const migrations = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
const tests = (await readdir(testsDir)).filter((name) => name.endsWith('.sql')).sort();
const errors = [];

// The chain is 24 sequenced migrations (202612140001..202612140024) followed by migrations recorded from the
// Supabase staging project. Migration 25 records hardening that was already applied to staging: keep its file
// version identical to the staging ledger entry (scripts/run-staging-acceptance.mjs compares them) and rename it
// only together with that ledger entry.
const SEQUENCED_MIGRATIONS = 24;
const RECORDED_STAGING_MIGRATIONS = ['20261215161930_bcm_security_revoke_public_execute_on_trigger_functions.sql'];
const EXPECTED_MIGRATIONS = SEQUENCED_MIGRATIONS + RECORDED_STAGING_MIGRATIONS.length;

if (migrations.length !== EXPECTED_MIGRATIONS) errors.push(`Expected ${EXPECTED_MIGRATIONS} migrations, found ${migrations.length}`);
for (let i = 0; i < migrations.length; i += 1) {
  if (i < SEQUENCED_MIGRATIONS) {
    const expected = String(i + 1).padStart(3, '0');
    if (!migrations[i].startsWith(`202612140${expected}_`)) {
      errors.push(`Migration sequence gap/order error at ${migrations[i]} (expected sequence ${expected})`);
    }
  } else if (migrations[i] !== RECORDED_STAGING_MIGRATIONS[i - SEQUENCED_MIGRATIONS]) {
    errors.push(`Unexpected migration at position ${i + 1}: ${migrations[i]} (expected ${RECORDED_STAGING_MIGRATIONS[i - SEQUENCED_MIGRATIONS] ?? 'no further migration'})`);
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
