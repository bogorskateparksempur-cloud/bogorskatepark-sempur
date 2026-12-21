import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('staging config and deploy require explicit non-production safeguards', async () => {
  const config = await read('supabase/config.toml');
  const deploy = await read('scripts/deploy-staging.sh');
  assert.match(config, /project_id\s*=/);
  assert.match(deploy, /BCM_STAGING_PROJECT_REF/);
  assert.match(deploy, /BCM_STAGING_BACKUP_VERIFIED/);
  assert.match(deploy, /db push --linked --dry-run/);
  assert.match(deploy, /APPLY_MIGRATIONS_TO_STAGING/);
});

test('RLS matrix covers all four roles and uses authenticated JWT claims', async () => {
  const runner = await read('scripts/run-rls-role-matrix.sh');
  const sql = await read('supabase/tests/rls_role_matrix.sql');
  for (const role of ['owner', 'admin', 'supervisor', 'cashier']) assert.ok(runner.includes(role));
  assert.match(sql, /SET LOCAL ROLE authenticated/);
  assert.match(sql, /request\.jwt\.claims/);
  assert.match(runner, /Outsider fixture must belong to a different organization/);
  assert.match(sql, /finance\.settlement\.manage/);
  assert.match(sql, /sales\.operate/);
});

test('concurrency test exercises the canonical payment RPC with one idempotency key', async () => {
  const script = await read('scripts/run-concurrency-idempotency.sh');
  assert.match(script, /record_sale_payment/);
  assert.match(script, /run_once .* &/);
  assert.match(script, /exactly one payment row/);
  assert.match(script, /amount <= 0/);
});

test('provider reference concurrency harness uses two sales and verifies one database payment row', async () => {
  const script = await read('scripts/run-provider-reference-concurrency.sh');
  assert.match(script, /BCM_TEST_SALE_ID_A/);
  assert.match(script, /BCM_TEST_SALE_ID_B/);
  assert.match(script, /run_once .* &/);
  assert.match(script, /exactly one payment row/);
  assert.match(script, /record_sale_payment/);
});

test('financial reconciliation covers payments, journals, 85/15, stock, returns, refunds and settlements', async () => {
  const sql = await read('supabase/tests/financial_reconciliation_readonly.sql');
  for (const term of ['sale_payments', 'journal_entries', 'brand_share_percent', 'stock_ledger', 'customer_returns', 'customer_refund_payouts', 'brand_settlements', 'provider_fee_adjustments']) assert.ok(sql.includes(term), term);
  assert.match(sql, /BEGIN READ ONLY/);
});

test('backup restore requires distinct targets and validates checksum and restored snapshot', async () => {
  const script = await read('scripts/backup-restore-drill.sh');
  assert.match(script, /BCM_BACKUP_SOURCE_URL/);
  assert.match(script, /BCM_RESTORE_TARGET_URL/);
  assert.match(script, /sha256sum --check/);
  assert.match(script, /cmp -s/);
});

test('browser smoke is explicit about login and responsive checks', async () => {
  const script = await read('scripts/browser-smoke.py');
  assert.match(script, /Selamat datang/);
  assert.match(script, /Retur & Refund/);
  assert.match(script, /scrollWidth/);
});

test('migration replay config still includes exactly 32 ordered migrations', async () => {
  const files = (await readdir(new URL('supabase/migrations/', root))).filter((x) => x.endsWith('.sql')).sort();
  assert.equal(files.length, 32);
  assert.match(files[0], /^202612140001/);
  assert.match(files.at(-8), /^20261215161930/);
  assert.match(files.at(-7), /^20261215162000/);
  assert.match(files.at(-6), /^20261216100000/);
  assert.match(files.at(-5), /^20261217090000/);
  assert.match(files.at(-4), /^20261219113038/);
  assert.match(files.at(-3), /^20261219114058/);
  assert.match(files.at(-2), /^20261220100000/);
  assert.match(files.at(-1), /^20261221090000/);
});

test('staging migration ledger preserves full timestamps for follow-on migrations', async () => {
  const runner = await read('scripts/run-staging-acceptance.mjs');
  const helper = await read('scripts/lib/migration-ledger.mjs');
  assert.match(runner, /parseMigrationFile\(name\)/);
  assert.match(runner, /missingLedgerQuery\(entries\)/);
  assert.match(helper, /\\d\{14\}\|\\d\{12\}/);
});

test('staging ledger check accepts CLI-style and dashboard/MCP-style ledger rows', async () => {
  const { parseMigrationFile, missingLedgerQuery } = await import('../scripts/lib/migration-ledger.mjs');
  const files = (await readdir(new URL('../supabase/migrations/', import.meta.url))).filter((name) => name.endsWith('.sql')).sort();
  const entries = files.map((name) => {
    const entry = parseMigrationFile(name);
    assert.ok(entry, `migration file name must parse: ${name}`);
    return entry;
  });
  // 12-digit sequenced files and 14-digit timestamp files keep their full version.
  assert.equal(entries[0].version, '202612140001');
  assert.equal(entries[0].stem, '202612140001_foundation');
  assert.equal(entries[0].shortName, 'foundation');
  assert.equal(entries.find((entry) => entry.stem.startsWith('20261215161930_'))?.version, '20261215161930');
  // The two hardening migrations keep exactly the version and name recorded in the hosted ledger on 2026-12-19, so the
  // staging runner finds them there instead of reporting them as unapplied.
  assert.equal(entries.find((entry) => entry.version === '20261219113038')?.shortName, 'harden_revoke_truncate_trigger_references_maintain');
  assert.equal(entries.find((entry) => entry.version === '20261219114058')?.shortName, 'revoke_delete_hr_payroll_from_api_roles');
  assert.equal(new Set(entries.map((entry) => entry.version)).size, files.length);

  const query = missingLedgerQuery(entries);
  // A row matches by version (supabase db push) OR by name (dashboard/MCP stamped a new version).
  assert.match(query, /m\.version = v\.version or m\.name in \(v\.stem, v\.short_name\)/);
  assert.equal((query.match(/\('\d{12,14}','/g) || []).length, files.length);
  assert.equal(parseMigrationFile('bad name; drop table x.sql'), null);
  assert.throws(() => missingLedgerQuery([{ version: '1', stem: "x'", shortName: 'x' }]), /Refusing to build/);
});

test('PostgreSQL URL wrapper keeps credentials out of client command arguments', async () => {
  const wrapper = await read('scripts/pg-run.py');
  assert.match(wrapper, /PGPASSWORD/);
  assert.match(wrapper, /env.pop\(name, None\)/);
  assert.match(wrapper, /@PGDATABASE@/);
});

test('backup/restore drill rejects URL aliases that resolve to the same database', async () => {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync('python3', ['scripts/assert-distinct-postgres-targets.py', 'SOURCE_URL', 'TARGET_URL'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, SOURCE_URL: 'postgresql://alice:first@DB.EXAMPLE.com/bcm?sslmode=require', TARGET_URL: 'postgres://bob:second@db.example.com:5432/bcm' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /same PostgreSQL host, port and database/);
  assert.doesNotMatch(result.stderr, /first|second/);
});

test('restore target guards cover all non-system schemas, not only public', async () => {
  const [drill, restore] = await Promise.all([read('scripts/backup-restore-drill.sh'), read('scripts/restore-db.sh')]);
  for (const script of [drill, restore]) {
    assert.match(script, /table_schema not in \('pg_catalog','information_schema'\)/);
    assert.match(script, /table_schema not like 'pg_toast%'/);
    assert.match(script, /non-system base tables/);
  }
  assert.match(drill, /assert-distinct-postgres-targets\.py BCM_BACKUP_SOURCE_URL BCM_RESTORE_TARGET_URL/);
});
