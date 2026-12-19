import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('account switch uses local Supabase sign-out and surfaces failures', () => {
  assert.match(app, /supabase\.auth\.signOut\(\{\s*scope:\s*'local'\s*\}\)/);
  assert.match(app, /if \(error\) throw error/);
  assert.match(app, /setSignOutError\(/);
  assert.doesNotMatch(app, /supabase\.auth\.signOut\(\)/);
});
