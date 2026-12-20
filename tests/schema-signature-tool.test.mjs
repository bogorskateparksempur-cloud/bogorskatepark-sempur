import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareSignatures, formatReport, parseSignature } from '../scripts/compare-schema-signature.mjs';

const root = new URL('..', import.meta.url);
const sqlText = readFileSync(new URL('scripts/schema-signature.sql', root), 'utf8');

test('the schema signature query is a single read-only SELECT', () => {
  const code = sqlText.replace(/--.*$/gm, '').trim();
  assert.match(code, /^with\b[\s\S]*\bselect\b/i);
  assert.equal(code.split(';').filter((part) => part.trim()).length, 1, 'exactly one statement');
  assert.doesNotMatch(code, /\b(insert|update|delete|truncate|drop|alter|create|grant|revoke|copy|call|do|set|reset|vacuum|analyze)\b/i);
  // definitions are compared independent of CRLF vs LF
  assert.match(code, /replace\(pg_get_functiondef\(p\.oid\), E'\\r\\n', E'\\n'\)/);
  assert.match(code, /replace\(pg_get_viewdef\(t\.oid, true\), E'\\r\\n', E'\\n'\)/);
});

test('parseSignature reads both the JSON export and psql -At output', () => {
  const json = parseSignature(JSON.stringify([{ kind: 'function', name: 'f(a integer, b text)', sig: 'aaa' }, { kind: 'table', name: 't', sig: 'bbb' }]));
  const text = parseSignature('function|f(a integer, b text)|aaa\n\ntable|t|bbb\n');
  assert.deepEqual([...json], [...text]);
  assert.throws(() => parseSignature('no-delimiter-here'), /kind\|name\|sig/);
  assert.throws(() => parseSignature('[{"kind":"x"}]'), /string kind, name and sig/);
});

test('compareSignatures separates identical, different, missing and extra objects; extensions are informational', () => {
  const expected = parseSignature('table|a|1\ntable|b|2\nfunction|f()|3\nextension|plpgsql|9');
  const same = compareSignatures(expected, parseSignature('table|a|1\ntable|b|2\nfunction|f()|3\nextension|plpgsql|9\nextension|pg_cron|7'));
  assert.equal(same.drift, false);
  assert.equal(same.identical, 4);
  assert.deepEqual(same.extensionsOnlyActual, ['extension pg_cron']);
  assert.match(formatReport(same), /RESULT: PASS/);

  const drift = compareSignatures(expected, parseSignature('table|a|1\ntable|b|CHANGED\ntable|extra|5'));
  assert.equal(drift.drift, true);
  assert.deepEqual(drift.different, ['table b']);
  assert.deepEqual(drift.onlyExpected, ['function f()']);
  assert.deepEqual(drift.onlyActual, ['table extra']);
  assert.match(formatReport(drift), /RESULT: DRIFT/);
});

test('the compare command exits 0 on a match, 1 on drift and 2 on bad input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bcm-sig-'));
  const write = (name, body) => { const path = join(dir, name); writeFileSync(path, body); return path; };
  const script = new URL('scripts/compare-schema-signature.mjs', root).pathname;
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const a = write('a.txt', 'table|t|1\nfunction|f()|2\n');
  assert.equal(run(a, write('b.txt', 'table|t|1\nfunction|f()|2\n')).status, 0);
  const drifted = run(a, write('c.txt', 'table|t|1\nfunction|f()|CHANGED\n'));
  assert.equal(drifted.status, 1);
  assert.match(drifted.stdout, /function f\(\)/);
  assert.equal(run(a).status, 2);
  assert.equal(run(a, write('d.txt', 'garbage')).status, 2);
});

test('the dump command refuses to start without an explicit disposable database', () => {
  const env = { ...process.env };
  delete env.BCM_TEST_DATABASE_URL;
  const result = spawnSync(process.execPath, [new URL('scripts/dump-schema-signature.mjs', root).pathname, '/tmp/never-written.json'], { env, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /BCM_TEST_DATABASE_URL/);
});
