import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditMigrations, splitStatements } from '../scripts/audit-sql-static.mjs';

const root = new URL('../', import.meta.url);
const migrationsDir = fileURLToPath(new URL('supabase/migrations/', root));
const proposedDir = fileURLToPath(new URL('docs/proposed-migrations/', root));
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const proposals = (await readdir(proposedDir)).filter((f) => /^P\d+_.*\.sql$/.test(f)).sort();

test('proposals exist, are labelled UNVERIFIED and are NOT part of the migration chain', async () => {
  assert.deepEqual(proposals.map((f) => f.slice(0, 2)), ['P1', 'P3']);
  const chain = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql'));
  assert.equal(chain.length, 32, 'the shipped chain includes 32 ordered migrations; the read-only analytics layer, POS payment evidence access, the POS operational summary and the three API-role privilege migrations (hardening x2, least privilege) are promoted');
  for (const f of proposals) {
    const sql = await readFile(join(proposedDir, f), 'utf8');
    assert.match(sql, /UNVERIFIED/);
    assert.match(sql, /PROPOSED \(NOT IN THE MIGRATION CHAIN\)/);
    const tags = [...sql.matchAll(/\$[A-Za-z_]*\$/g)].map((m) => m[0]);
    assert.equal(tags.length % 2, 0, `${f} has unbalanced dollar-quote delimiters`);
  }
});

test('P1 is byte-identical (modulo whitespace) to the live finalize_paid_sale except for the ORDER BY clause', async () => {
  let live = null;
  for (const file of (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort()) {
    for (const s of splitStatements(await readFile(join(migrationsDir, file), 'utf8'))) {
      if (/^create or replace function public\.finalize_paid_sale\s*\(/i.test(flat(s.masked))) live = s.raw;
    }
  }
  assert.ok(live, 'live finalize_paid_sale not found');
  const p1 = splitStatements(await readFile(join(proposedDir, proposals[0]), 'utf8'))
    .find((s) => /^create or replace function public\.finalize_paid_sale\s*\(/i.test(flat(s.masked)));
  assert.ok(p1, 'P1 function statement not found');
  const before = 'for v_line in select * from public.sale_lines where organization_id=v_org and sale_id=p_sale_id loop';
  const after = 'for v_line in select * from public.sale_lines where organization_id=v_org and sale_id=p_sale_id order by variant_id, id loop';
  assert.equal(flat(live).split(flat(before)).length, 2, 'live definition must contain the loop header exactly once');
  assert.equal(flat(p1.raw), flat(live).replace(flat(before), flat(after)));
});

test('each proposal passes the static auditor (excluding whole-chain rules that need the full schema)', async () => {
  for (const f of proposals) {
    const dir = await mkdtemp(join(tmpdir(), 'bcm-proposal-'));
    try {
      await cp(join(proposedDir, f), join(dir, '202699990001_candidate.sql'));
      const { findings } = await auditMigrations(dir);
      const relevant = findings.filter((x) => x.severity === 'error' && x.rule !== 'append-only-guard-missing');
      assert.deepEqual(relevant, [], `${f}: ${JSON.stringify(relevant)}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
