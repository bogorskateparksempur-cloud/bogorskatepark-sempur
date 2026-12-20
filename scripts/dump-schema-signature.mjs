#!/usr/bin/env node
// Replays every migration into a THROW-AWAY PostgreSQL database and writes its schema signature
// (scripts/schema-signature.sql) as JSON. Needs a disposable server (localhost or a CI service container), never a hosted
// Supabase project. Compare the output with the signature of a real project using scripts/compare-schema-signature.mjs.
//
//   BCM_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres node scripts/dump-schema-signature.mjs replay.json
import { readFile, writeFile } from 'node:fs/promises';
import { createTestDatabase, assertDisposableServer } from '../tests/integration/helpers/harness.mjs';

const output = process.argv[2];
const url = process.env.BCM_TEST_DATABASE_URL;
if (!output || !url) {
  console.error('Usage: BCM_TEST_DATABASE_URL=<disposable postgres url> node scripts/dump-schema-signature.mjs <output.json>');
  process.exit(2);
}
try {
  assertDisposableServer(url);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const sql = await readFile(new URL('./schema-signature.sql', import.meta.url), 'utf8');
const db = await createTestDatabase();
try {
  const rows = (await db.sql(sql)).map(({ kind, name, sig }) => ({ kind, name, sig }));
  await writeFile(output, `${JSON.stringify(rows, null, 1)}\n`);
  const server = await db.scalar(`select current_setting('server_version')`);
  console.log(`wrote ${output}: ${rows.length} objects (PostgreSQL ${server}, ${db.migrationFiles.length} migrations replayed)`);
} finally {
  await db.dispose();
}
