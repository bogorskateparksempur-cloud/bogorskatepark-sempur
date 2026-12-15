#!/usr/bin/env node
// PROXY typecheck for environments without registry access. NOT a substitute for `npm run typecheck`.
// See tools/offline-typecheck/README.md for what it can and cannot detect.
//
// Usage: node scripts/offline-typecheck.mjs [--root <dir>] [--tsc <path>] [--quiet]
// Exit:  0 clean | 1 type errors | 3 no TypeScript compiler found | 4 real dependencies installed
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, delimiter, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const quiet = args.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(opt('--root') ?? join(here, '..'));
const toPosix = (p) => p.replaceAll('\\', '/');

const realDeps = ['react', '@supabase/supabase-js', 'lucide-react'].map((d) => existsSync(join(root, 'node_modules', d, 'package.json')));
if (realDeps.every(Boolean)) {
  log('Real dependencies are installed. Use `npm run typecheck` (authoritative) instead of the proxy.');
  process.exit(4);
}
if (realDeps.some(Boolean)) {
  console.error('node_modules is partially installed; run `npm ci` before type-checking.');
  process.exit(2);
}

function findTsc() {
  const candidates = [opt('--tsc'), process.env.TSC_BIN, join(root, 'node_modules', 'typescript', 'bin', 'tsc')];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) for (const n of ['tsc', 'tsc.cmd']) candidates.push(join(dir, n));
  return candidates.find((c) => c && existsSync(c) && statSync(c).isFile());
}
const tsc = findTsc();
if (!tsc) {
  console.error('No TypeScript compiler found (set TSC_BIN or install typescript). Proxy typecheck NOT RUN.');
  process.exit(3);
}

function collectIcons(dir, acc = new Set()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) collectIcons(p, acc);
    else if (['.ts', '.tsx'].includes(extname(entry.name))) {
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)) {
        for (const part of m[1].split(',')) { const name = part.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, ''); if (name) acc.add(name); }
      }
    }
  }
  return acc;
}

const tmp = mkdtempSync(join(tmpdir(), 'bcm-tsproxy-'));
try {
  const stubs = join(tmp, 'stubs');
  mkdirSync(join(tmp, 'typeroots', 'vite', 'client'), { recursive: true });
  mkdirSync(stubs, { recursive: true });
  const src = join(here, '..', 'tools', 'offline-typecheck', 'stubs');
  copyFileSync(join(src, 'react.d.ts'), join(stubs, 'react.d.ts'));
  copyFileSync(join(src, 'supabase.d.ts'), join(stubs, 'supabase.d.ts'));
  copyFileSync(join(src, 'vite-client', 'index.d.ts'), join(tmp, 'typeroots', 'vite', 'client', 'index.d.ts'));
  const icons = [...collectIcons(join(root, 'src'))].sort();
  writeFileSync(join(stubs, 'lucide.d.ts'), [
    "declare module 'lucide-react' {",
    '  export interface IconProps { size?: number | string; className?: string; strokeWidth?: number; [k: string]: unknown }',
    ...icons.map((i) => `  export const ${i}: (props: IconProps) => JSX.Element;`),
    '}', '',
  ].join('\n'));
  writeFileSync(join(tmp, 'tsconfig.json'), JSON.stringify({
    extends: toPosix(join(root, 'tsconfig.app.json')),
    compilerOptions: { tsBuildInfoFile: toPosix(join(tmp, '.tsbuildinfo')), incremental: true, noEmit: true, typeRoots: [toPosix(join(tmp, 'typeroots'))], types: [] },
    include: [toPosix(join(root, 'src')), `${toPosix(stubs)}/*.d.ts`],
  }, null, 2));

  const head = readFileSync(tsc, 'utf8').slice(0, 64);
  const viaNode = extname(tsc) === '.js' || head.startsWith('#!') || /typescript[\\/]bin[\\/]tsc$/.test(tsc);
  const run = (a) => (viaNode ? spawnSync(process.execPath, [tsc, ...a], { cwd: root, encoding: 'utf8' }) : spawnSync(tsc, a, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' }));
  const version = (run(['--version']).stdout || 'unknown').trim();
  log('PROXY TYPECHECK — project sources vs. loose stub declarations. NOT a substitute for `npm run typecheck`.');
  log(`  compiler: ${version} (project pins typescript 5.7.x) | stubbed externals: react, @supabase/supabase-js, lucide-react (${icons.length} icons), vite/client`);
  const result = run(['-p', join(tmp, 'tsconfig.json'), '--pretty', 'false']);
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  const diagnostics = output.split('\n').filter((l) => /error TS\d+/.test(l));
  if (output) console.log(output.replaceAll(toPosix(root) + '/', ''));
  log(result.status === 0 ? '  result: 0 diagnostics (stubbed-external scope only)' : `  result: ${diagnostics.length} diagnostic(s)`);
  process.exitCode = result.status === 0 ? 0 : 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
