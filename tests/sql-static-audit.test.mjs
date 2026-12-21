import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditMigrations, splitStatements, expandForeachFormat } from '../scripts/audit-sql-static.mjs';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));

// Trigger-only SECURITY DEFINER functions are explicitly revoked from PUBLIC/anon
// by migration 025. Keep unexpected future warnings visible.
const ACCEPTED_WARNINGS = new Set([
  'audit_row_change',
  'handle_new_auth_user',
  'enforce_open_cashier_session_for_sale',
  'enforce_open_cashier_session_for_cash_payment',
]);

test('shipped migrations: zero structural security/integrity errors (source-level only)', async () => {
  const result = await auditMigrations(MIGRATIONS);
  const errors = result.findings.filter((f) => f.severity === 'error');
  assert.deepEqual(errors, [], `Static audit errors:\n${errors.map((e) => `${e.rule} ${e.subject} ${e.file}:${e.line}`).join('\n')}`);
  const unexpected = result.findings.filter((f) => f.severity === 'warn' && !ACCEPTED_WARNINGS.has(f.subject));
  assert.deepEqual(unexpected, [], 'New warnings must be fixed or consciously accepted in this test');
});

test('auditor actually parsed the schema (guards against a vacuous PASS)', async () => {
  const { summary } = await auditMigrations(MIGRATIONS);
  assert.equal(summary.migrations, 32);
  assert.ok(summary.tables >= 60, `tables parsed: ${summary.tables}`);
  assert.equal(summary.tablesWithRls, summary.tables, 'every public table must have RLS enabled');
  assert.ok(summary.securityDefiner >= 72, `security definer functions parsed: ${summary.securityDefiner}`);
  assert.ok(summary.policies >= 79, `policies parsed: ${summary.policies}`);
  assert.ok(summary.views >= 10, `views parsed: ${summary.views}`);
  assert.ok(summary.dynamicStatementsExpanded >= 45, 'foreach/format DO blocks must be expanded (HR tables enable RLS this way)');
  assert.ok(summary.unexpandedDoBlocks <= 10, 'the new single-store preflight DO block is counted and must remain reviewed');
});

test('negative control: every rule fires on deliberately bad SQL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bcm-audit-'));
  try {
    await writeFile(join(dir, '202699990001_bad.sql'), `
create table public.leaky (id uuid primary key, amount double precision, parent uuid references public.leaky(id) on delete cascade, idempotency_key text);
create policy open_read on public.leaky for select using (true);
create policy anon_read on public.leaky for select to anon using (id is not null);
grant select on public.leaky to anon;
create or replace function public.bad_rpc() returns void language plpgsql security definer as $$ begin perform 1; end; $$;
grant execute on function public.bad_rpc() to authenticated;
create or replace function public.bad_invoker_rpc() returns integer language sql stable set search_path = public as $$ select 1 $$;
grant execute on function public.bad_invoker_rpc() to authenticated;
create view public.leaky_view as select * from public.leaky;
drop table public.leaky;
delete from public.journal_lines;
`);
    const { findings } = await auditMigrations(dir);
    const rules = new Set(findings.map((f) => f.rule));
    for (const expected of ['rls-missing', 'money-float', 'fk-cascade', 'idempotency-not-unique', 'policy-permissive', 'grant-anon',
      'sd-no-search-path', 'sd-no-revoke', 'invoker-rpc-no-revoke', 'sd-rpc-no-authz', 'view-no-security-invoker', 'destructive-statement', 'append-only-guard-missing']) {
      assert.ok(rules.has(expected), `rule "${expected}" did not fire; fired: ${[...rules].join(', ')}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('negative control: a compliant migration produces no errors', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bcm-audit-ok-'));
  try {
    const guards = ['stock_ledger', 'journal_entries', 'journal_lines', 'sale_lines', 'sale_events', 'product_prices', 'inventory_lots',
      'brand_settlement_lines', 'brand_transaction_fees', 'system_settings', 'accounting_period_locks'];
    const sql = [
      'create table public.ok_table (id uuid primary key, amount numeric(18,2) not null, idempotency_key text not null, unique (idempotency_key));',
      'alter table public.ok_table enable row level security;',
      'create policy ok_read on public.ok_table for select to authenticated using (auth.uid() is not null);',
      `create or replace function public.ok_rpc() returns void language plpgsql security definer set search_path = public, pg_temp as $$ begin if auth.uid() is null then raise exception 'x'; end if; end; $$;`,
      'revoke all on function public.ok_rpc() from public, anon;',
      'grant execute on function public.ok_rpc() to authenticated;',
      `create or replace function public.ok_invoker_rpc() returns integer language sql stable set search_path = public, pg_temp as $$ select 1 $$;`,
      'revoke all on function public.ok_invoker_rpc() from public, anon;',
      'grant execute on function public.ok_invoker_rpc() to authenticated;',
      'create view public.ok_view with (security_invoker=true) as select id from public.ok_table;',
      ...guards.map((g) => `create trigger ${g}_guard before update or delete on public.${g} for each row execute function public.guard_fn();`),
    ].join('\n');
    await writeFile(join(dir, '202699990002_ok.sql'), sql);
    const { findings } = await auditMigrations(dir);
    assert.deepEqual(findings.filter((f) => f.severity === 'error'), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('tokenizer: semicolons and quotes inside $$ bodies, strings and comments do not split statements', () => {
  const sql = `-- it's a comment; with a quote
create function public.f() returns void language plpgsql as $$ begin raise notice 'a;b'; end; $$;
/* block; comment ' */ select 'it''s; fine';
select 1;`;
  const stmts = splitStatements(sql);
  assert.equal(stmts.length, 3);
  assert.match(stmts[0].masked, /create function public\.f\(\)/);
  assert.equal(stmts[0].line, 2);
});

test('foreach/format expansion reproduces the per-table statements used by the HR migration', () => {
  const raw = `do $$ declare t text; begin foreach t in array array['a','b'] loop execute format('alter table public.%I enable row level security',t); end loop; end $$`;
  assert.deepEqual(expandForeachFormat(raw), [
    'alter table public.a enable row level security',
    'alter table public.b enable row level security',
  ]);
});
