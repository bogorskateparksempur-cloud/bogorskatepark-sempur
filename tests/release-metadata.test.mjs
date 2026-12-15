import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), 'utf8');
const esc = (s) => s.replaceAll('.', '\\.');
const pkg = JSON.parse(await read('package.json'));
const version = pkg.version;
const app = await read('src/App.tsx');

test('the displayed version has one in-app source and it equals package.json', async () => {
  assert.match(await read('src/lib/version.ts'), new RegExp(`APP_VERSION = '${esc(version)}'`));
  assert.match(app, /import \{ APP_VERSION \} from '\.\/lib\/version'/);
});

test('sidebar and footer render APP_VERSION; no hard-coded release number or stale phase claim remains', () => {
  assert.match(app, /BCM MANAGEMENT <span>v\{APP_VERSION\}<\/span>/);
  assert.doesNotMatch(app, /BCM MANAGEMENT <span>v\d/);
  assert.doesNotMatch(app, /PHASE 6 <span>v0\.6\.0<\/span>/);
  assert.doesNotMatch(app, /Phase 0–4 belum accepted/);
  assert.doesNotMatch(app, /PHASE 1 · FOUNDATION/);
});

test('README, CHANGELOG and the release/audit reports all carry the package version', async () => {
  assert.match((await read('README.md')).split('\n')[0], new RegExp(`v${esc(version)}`));
  assert.match(await read('CHANGELOG.md'), new RegExp(`^## \\[${esc(version)}\\]`, 'm'));
  for (const doc of [`docs/RELEASE_REPORT_v${version}.md`, `docs/AUDIT_v${version}_FORENSIC.md`, `docs/TEST_EXECUTION_v${version}.md`, `docs/OWNER_DECISIONS_v${version}.md`]) {
    await assert.doesNotReject(access(new URL(`../${doc}`, import.meta.url)), `${doc} is missing`);
  }
});

test('dashboard does not describe the implemented POS as a future phase', () => {
  assert.match(app, /POS &amp; sesi kasir/);
  assert.match(app, /Terintegrasi · perlu uji staging/);
  assert.doesNotMatch(app, /POS terpisah[\s\S]{0,100}Phase 7/);
});

test('dashboard never presents a silently truncated headline total as complete', () => {
  assert.match(app, /const DASHBOARD_ROW_LIMIT = 1000;/);
  assert.doesNotMatch(app, /\.limit\(1000\)/);
  assert.match(app, /const rowsTruncated=/);
  assert.match(app, /rowsTruncated\?'Peringatan: kueri mencapai batas 1\.000 baris/);
});

test('required runtime tooling stays declared', () => {
  for (const script of ['test', 'typecheck', 'build', 'verify:migrations', 'audit:sql', 'typecheck:offline']) assert.ok(pkg.scripts[script], `missing npm script ${script}`);
});
