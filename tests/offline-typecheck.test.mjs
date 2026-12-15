import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// PROXY typecheck only (stub externals). It is skipped — reported as NOT RUN, never PASS — when no
// TypeScript compiler is available or when real dependencies are installed (then `npm run typecheck`
// is the authoritative gate).
const root = fileURLToPath(new URL('../', import.meta.url));
const script = join(root, 'scripts', 'offline-typecheck.mjs');
const run = (extra = []) => spawnSync(process.execPath, [script, '--quiet', ...extra], { cwd: root, encoding: 'utf8' });

function skipReason(status) {
  if (status === 3) return 'NOT RUN: no TypeScript compiler found (set TSC_BIN to enable the proxy typecheck)';
  if (status === 4) return 'NOT RUN here: real dependencies are installed; `npm run typecheck` is the authoritative gate';
  return null;
}

test('proxy typecheck: project sources compile cleanly under the strict project flags (stubbed externals only)', (t) => {
  const r = run();
  const reason = skipReason(r.status);
  if (reason) return t.skip(reason);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test('proxy typecheck negative control: catches the defect classes that shipped in v0.7.16 (unused import, TS2367, TS18047)', (t) => {
  const probe = run();
  const reason = skipReason(probe.status);
  if (reason) return t.skip(reason);
  const dir = mkdtempSync(join(tmpdir(), 'bcm-tsneg-'));
  try {
    cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
    cpSync(join(root, 'tsconfig.app.json'), join(dir, 'tsconfig.app.json'));
    writeFileSync(join(dir, 'src', 'negative_control.ts'), [
      "import { supabase } from './lib/supabase';",
      "import { formatIDR } from './lib/format';",
      "type Mode = 'checking' | 'unavailable';",
      'export function narrowedCompare(access: Mode): boolean {',
      "  if (access === 'unavailable') return access === 'checking';",
      '  return false;',
      '}',
      'export async function closureLosesNarrowing(): Promise<void> {',
      '  if (!supabase) return;',
      '  const run = async (fn: () => Promise<void>): Promise<void> => { await fn(); };',
      '  await run(async () => { await supabase.auth.getUser(); });',
      '}',
      '',
    ].join('\n'));
    const r = spawnSync(process.execPath, [script, '--quiet', '--root', dir], { cwd: root, encoding: 'utf8', env: process.env });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, out);
    for (const code of ['TS6133', 'TS2367', 'TS18047']) assert.match(out, new RegExp(code), `expected ${code} in:\n${out}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
