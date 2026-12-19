#!/usr/bin/env node
// Runs the PostgreSQL-backed integration suite (tests/integration). The suite creates and drops throw-away
// databases and replays every migration, so it needs a DISPOSABLE server: localhost or a CI service container,
// never a hosted Supabase project. See tests/integration/README.md.
import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertDisposableServer } from '../tests/integration/helpers/harness.mjs';

const url = process.env.BCM_TEST_DATABASE_URL;
if (!url) {
  console.error(
    'BCM_TEST_DATABASE_URL is not set.\n' +
      'Point it at a disposable PostgreSQL server (it creates and drops databases named bcm_it_*), for example:\n' +
      '  BCM_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:integration\n' +
      'Never use a hosted Supabase connection string.'
  );
  process.exit(2);
}
try {
  assertDisposableServer(url);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const dir = new URL('../tests/integration/', import.meta.url);
const files = (await readdir(dir)).filter((name) => name.endsWith('.test.mjs')).sort().map((name) => fileURLToPath(new URL(name, dir)));
// One file at a time: every file owns a fresh database, and the cluster-wide role setup is serialized by an advisory lock.
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit', env: process.env });
process.exit(result.status ?? 1);
