import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const run = (script, env = {}) => spawnSync(process.execPath, [script], {
  cwd: process.cwd(), env: { ...process.env, ...env }, encoding: 'utf8',
});

test('migration bundle has a complete ordered inventory and required SQL smoke coverage', () => {
  const result = run('scripts/verify-migration-bundle.mjs');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /24 ordered migrations/);
});

test('staging runner refuses to run without an explicit staging database URL', () => {
  const result = run('scripts/run-staging-acceptance.mjs', {
    BCM_STAGING_DATABASE_URL: '',
    BCM_STAGING_CONFIRM: '',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /BCM_STAGING_DATABASE_URL/);
});

test('staging runner requires explicit staging confirmation', () => {
  const result = run('scripts/run-staging-acceptance.mjs', {
    BCM_STAGING_DATABASE_URL: 'postgresql://tester:secret@127.0.0.1:5432/bcm_staging?sslmode=disable',
    BCM_STAGING_CONFIRM: '',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /BCM_STAGING_CONFIRM=YES/);
  assert.doesNotMatch(result.stderr, /secret/);
});

test('staging runner rejects non-PostgreSQL URLs before invoking psql', () => {
  const result = run('scripts/run-staging-acceptance.mjs', {
    BCM_STAGING_DATABASE_URL: 'https://example.invalid',
    BCM_STAGING_CONFIRM: 'YES',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /only PostgreSQL connection URLs/);
});
