// Source-level guards for the integration harness default-privilege modes. No database is needed here; the database
// behaviour itself is proven by `npm run test:integration` (legacy mode) and BCM_TEST_DEFAULT_PRIVILEGES=hosted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { HOSTED_DEFAULTS_FILE, SHIM_FILE, defaultPrivilegeMode } from './integration/helpers/harness.mjs';

test('default-privilege mode is "legacy" unless "hosted" is requested, and anything else is rejected', () => {
  assert.equal(defaultPrivilegeMode({}), 'legacy');
  assert.equal(defaultPrivilegeMode({ BCM_TEST_DEFAULT_PRIVILEGES: '' }), 'legacy');
  assert.equal(defaultPrivilegeMode({ BCM_TEST_DEFAULT_PRIVILEGES: ' Hosted ' }), 'hosted');
  assert.equal(defaultPrivilegeMode({ BCM_TEST_DEFAULT_PRIVILEGES: 'legacy' }), 'legacy');
  assert.throws(() => defaultPrivilegeMode({ BCM_TEST_DEFAULT_PRIVILEGES: 'none' }), /"legacy" or "hosted"/);
});

test('the hosted-defaults layer only revokes, never grants, and is test-only', async () => {
  const sql = await readFile(HOSTED_DEFAULTS_FILE, 'utf8');
  const statements = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--') && line.trim())
    .join(' ')
    .split(';')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  assert.equal(statements.length, 3, 'tables, sequences and functions');
  for (const statement of statements) {
    assert.match(statement, /^alter default privileges for role postgres in schema public revoke /);
    assert.doesNotMatch(statement, /\bgrant\b/);
  }
  assert.match(sql, /NEVER apply this file to a Supabase project/);
});

test('the base shim keeps the old default privileges, so legacy mode still proves the migrations carry their own grants', async () => {
  const sql = await readFile(SHIM_FILE, 'utf8');
  assert.match(sql, /alter default privileges for role postgres in schema public grant all on tables to postgres, anon, authenticated, service_role/);
  assert.match(sql, /refuses to run when the server already has Supabase's own admin role|Refusing to run the BCM test shim/);
});
