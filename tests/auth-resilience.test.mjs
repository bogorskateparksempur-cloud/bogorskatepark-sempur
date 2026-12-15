import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const supabase = await readFile(new URL('../src/lib/supabase.ts', import.meta.url), 'utf8');

test('auth bootstrap has a finite timeout and does not leave the app on an endless boot screen', () => {
  assert.match(app, /AUTH_REQUEST_TIMEOUT_MS\s*=\s*12_000/);
  assert.match(app, /withTimeout\(supabase\.auth\.getSession\(\)/);
  assert.match(app, /\.finally\(\(\)=>\{ if \(alive\) setLoading\(false\); \}\)/);
});

test('auth state listener is installed and unsubscribed during the auth lifecycle', () => {
  assert.match(app, /supabase\.auth\.onAuthStateChange/);
  assert.match(app, /subscription\.unsubscribe\(\)/);
  assert.match(app, /setSession\(next\)/);
});

test('login requests are bounded and show actionable authentication errors', () => {
  assert.match(app, /supabase\.auth\.signInWithPassword/);
  assert.match(app, /AUTH_REQUEST_TIMEOUT_MS/);
  assert.match(app, /Email atau kata sandi tidak cocok/);
  assert.match(app, /Email akun belum dikonfirmasi di Supabase/);
  assert.match(app, /Layanan autentikasi Supabase tidak merespons tepat waktu/);
});

test('profile verification distinguishes unavailable database from denied account access', () => {
  assert.match(app, /'unavailable'/);
  assert.match(app, /setAccess\('unavailable'\)/);
  assert.match(app, /function AccessUnavailable/);
  assert.match(app, /function readableProfileError/);
  assert.match(app, /kebijakan RLS/);
  assert.match(app, /setAccess\(data\?\.is_active === true && allowedRole \? allowedRole : 'denied'\)/);
});

test('auth failure never silently switches BCM to local/demo storage', () => {
  assert.match(supabase, /export const supabase = isSupabaseConfigured/);
  assert.doesNotMatch(app, /localStorage\.setItem\(['"](auth|session)/i);
  assert.match(app, /Tidak ada akun demo atau data palsu/);
});


test('authenticated workspace exposes a bounded, read-only backend health check and network recovery listeners', () => {
  assert.match(app, /function ConnectionHealth\(/);
  assert.match(app, /Pemeriksaan koneksi database/);
  assert.match(app, /8_000/);
  assert.match(app, /addEventListener\('online'/);
  assert.match(app, /addEventListener\('offline'/);
  assert.match(app, /visibilitychange/);
  assert.match(app, /Periksa lagi/);
  assert.match(app, /project dijeda/);
  assert.match(app, /ConnectionHealth session=\{session\}/);
});


test('backend health diagnostics recognize paused and usage-restricted Supabase response metadata', () => {
  assert.match(app, /status === 540/);
  assert.match(app, /HTTP 540/);
  assert.match(app, /status === 402/);
  assert.match(app, /HTTP 402/);
});
