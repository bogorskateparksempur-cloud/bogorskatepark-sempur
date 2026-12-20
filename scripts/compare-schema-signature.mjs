#!/usr/bin/env node
// Compares two schema signatures (scripts/schema-signature.sql): `expected` (normally the replay of the repository
// migrations) and `actual` (a real project). Each file is either a JSON array of {kind,name,sig} or the text produced by
// `psql -At` (one `kind|name|sig` per line). Exit code 0 = no structural drift, 1 = drift, 2 = usage or parse error.
// Installed extensions are informational: a hosted project always has platform extensions the replay does not.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function parseSignature(text) {
  const trimmed = text.trim();
  const rows = trimmed.startsWith('[')
    ? JSON.parse(trimmed)
    : trimmed
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => {
          const first = line.indexOf('|');
          const last = line.lastIndexOf('|');
          if (first < 0 || first === last) throw new Error(`not a "kind|name|sig" line: ${line.slice(0, 80)}`);
          return { kind: line.slice(0, first), name: line.slice(first + 1, last), sig: line.slice(last + 1) };
        });
  const map = new Map();
  for (const row of rows) {
    if (!row || typeof row.kind !== 'string' || typeof row.name !== 'string' || typeof row.sig !== 'string') throw new Error('every row needs string kind, name and sig');
    map.set(`${row.kind} ${row.name}`, row.sig);
  }
  return map;
}

export function compareSignatures(expected, actual) {
  const result = { identical: 0, different: [], onlyExpected: [], onlyActual: [], extensionsOnlyActual: [], extensionsOnlyExpected: [] };
  for (const [key, sig] of expected) {
    const isExtension = key.startsWith('extension ');
    if (!actual.has(key)) (isExtension ? result.extensionsOnlyExpected : result.onlyExpected).push(key);
    else if (isExtension) result.identical += actual.get(key) === sig ? 1 : 0;
    else if (actual.get(key) === sig) result.identical += 1;
    else result.different.push(key);
  }
  for (const key of actual.keys()) {
    if (expected.has(key)) continue;
    (key.startsWith('extension ') ? result.extensionsOnlyActual : result.onlyActual).push(key);
  }
  result.drift = result.different.length + result.onlyExpected.length + result.onlyActual.length > 0;
  return result;
}

export function formatReport(result, labels = ['expected', 'actual']) {
  const list = (title, keys) => (keys.length ? [`${title} (${keys.length}):`, ...keys.sort().map((key) => `  ${key}`)] : []);
  return [
    `identical: ${result.identical}`,
    ...list(`DIFFERENT definition in ${labels[0]} and ${labels[1]}`, result.different),
    ...list(`only in ${labels[0]} (missing from ${labels[1]})`, result.onlyExpected),
    ...list(`only in ${labels[1]} (not in ${labels[0]})`, result.onlyActual),
    ...list(`extensions only in ${labels[1]} (informational)`, result.extensionsOnlyActual),
    ...list(`extensions only in ${labels[0]} (informational)`, result.extensionsOnlyExpected),
    `RESULT: ${result.drift ? 'DRIFT' : 'PASS (no structural drift)'}`
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [expectedFile, actualFile] = process.argv.slice(2);
  if (!expectedFile || !actualFile) {
    console.error('Usage: node scripts/compare-schema-signature.mjs <expected: replay.json> <actual: live.json|live.txt>');
    process.exit(2);
  }
  try {
    const result = compareSignatures(parseSignature(await readFile(expectedFile, 'utf8')), parseSignature(await readFile(actualFile, 'utf8')));
    console.log(formatReport(result, [expectedFile, actualFile]));
    process.exit(result.drift ? 1 : 0);
  } catch (error) {
    console.error(`cannot compare: ${error.message}`);
    process.exit(2);
  }
}
