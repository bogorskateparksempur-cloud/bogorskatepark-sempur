import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

const connectionString = process.env.BCM_STAGING_DATABASE_URL;
if (!connectionString) {
  console.error('Blocked: set BCM_STAGING_DATABASE_URL to the already-migrated STAGING database connection string.');
  process.exit(2);
}
if (process.env.BCM_STAGING_CONFIRM !== 'YES') {
  console.error('Blocked: set BCM_STAGING_CONFIRM=YES after confirming this is a non-production staging database. This runner performs read-only checks.');
  process.exit(2);
}

let parsed;
try { parsed = new URL(connectionString); } catch {
  console.error('Blocked: BCM_STAGING_DATABASE_URL is not a valid PostgreSQL URL.');
  process.exit(2);
}
if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
  console.error('Blocked: only PostgreSQL connection URLs are supported.');
  process.exit(2);
}
const env = {
  ...process.env,
  PGHOST: parsed.hostname,
  PGPORT: parsed.port || '5432',
  PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
  PGUSER: decodeURIComponent(parsed.username),
  PGPASSWORD: decodeURIComponent(parsed.password),
  PGSSLMODE: parsed.searchParams.get('sslmode') || process.env.PGSSLMODE || 'require',
};
delete env.BCM_STAGING_DATABASE_URL;
delete env.BCM_STAGING_CONFIRM;
if (!env.PGDATABASE || !env.PGUSER) {
  console.error('Blocked: database name and username are required in BCM_STAGING_DATABASE_URL.');
  process.exit(2);
}

const psql = (args, label, capture = false) => {
  console.log(`\n[STAGING] ${label}`);
  const result = spawnSync('psql', ['--no-psqlrc', '--set', 'ON_ERROR_STOP=1', ...args], {
    cwd: process.cwd(), env, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });
  if (result.error) {
    console.error(`Unable to start psql: ${result.error.message}`);
    process.exit(2);
  }
  if (result.status !== 0) {
    if (capture && result.stderr) console.error(result.stderr);
    console.error(`[STAGING] FAILED: ${label} (exit ${result.status ?? 'unknown'})`);
    process.exit(result.status || 1);
  }
  return capture ? result.stdout.trim() : '';
};

const migrationsDir = join(process.cwd(), 'supabase', 'migrations');
const testsDir = join(process.cwd(), 'supabase', 'tests');
const migrations = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
const smokeTests = (await readdir(testsDir)).filter((name) => name.endsWith('.sql') && !['rls_role_matrix.sql','financial_reconciliation_snapshot.sql'].includes(name)).sort();
if (migrations.length !== 25) {
  console.error(`Blocked: expected exactly 25 migrations in this checkpoint, found ${migrations.length}.`);
  process.exit(2);
}
// The ledger version is the file name up to the first underscore, as the Supabase CLI parses it: 12 digits for the
// sequenced migrations, 14 for migration 25, which keeps the timestamp version it was applied under on staging.
const versions = migrations.map((name) => name.split('_')[0]);
const values = versions.map((version) => `('${version}')`).join(',');
const missingQuery = `select coalesce(string_agg(v.version, ', ' order by v.version), '') from (values ${values}) as v(version) where not exists (select 1 from supabase_migrations.schema_migrations m where m.version=v.version);`;
psql(['--command', "select current_database(), current_user, current_setting('server_version');"], 'Confirm staging database identity');
const missing = psql(['--tuples-only', '--no-align', '--command', missingQuery], 'Verify all 25 Supabase migration ledger entries', true);
if (missing) {
  console.error(`[STAGING] Blocked: migrations are not recorded as applied: ${missing}`);
  console.error('[STAGING] Apply them to this staging project with the Supabase CLI first; this acceptance runner does not modify schema.');
  process.exit(2);
}
for (const file of smokeTests) psql(['--file', join(testsDir, file)], `Run ${file}`);
console.log(`\n[STAGING] PASS: all ${migrations.length} migrations are recorded and ${smokeTests.length} read-only SQL smoke scripts passed.`);
console.log('[STAGING] This is read-only SQL smoke coverage. Parameterized JWT/RLS, concurrency, backup/restore, browser and physical device acceptance run through their dedicated scripts.');
