#!/usr/bin/env node
// Static audit of supabase/migrations/*.sql — dependency-free.
//
// SCOPE AND LIMITS (read before trusting a PASS):
//   * This is a SOURCE-LEVEL analysis. It never executes SQL and cannot prove that a
//     migration replays on PostgreSQL, that an RLS policy is logically correct, or that a
//     function behaves correctly. It catches structural regressions only.
//   * Dynamic SQL is expanded only for the `foreach x in array array[...] loop execute
//     format('...%I...', x)` idiom used in this repository. Other DO blocks are reported
//     as `unexpanded` so a human can review them.
//   * Functions are tracked by NAME (overloads share one privilege record).
//
// Usage: node scripts/audit-sql-static.mjs [--json] [--dir supabase/migrations]
// Exit code 1 when any finding has severity "error".
import { readdir, readFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const newlines = (text) => (text.match(/\n/g) || []).length;

/** Split SQL into statements. Handles comments, '...' strings and $tag$...$tag$ bodies. */
export function splitStatements(sql) {
  const out = [];
  const n = sql.length;
  let i = 0, line = 1, startLine = 1, started = false, masked = '', raw = '';
  const flush = () => {
    const t = masked.trim();
    if (t) out.push({ masked: t, raw: raw.trim(), line: startLine });
    masked = ''; raw = ''; started = false;
  };
  while (i < n) {
    const c = sql[i];
    if (!started && /\s/.test(c)) { if (c === '\n') line += 1; i += 1; continue; }
    if (c === '-' && sql[i + 1] === '-') { const j = sql.indexOf('\n', i); i = j < 0 ? n : j; continue; }
    if (c === '/' && sql[i + 1] === '*') {
      const j = sql.indexOf('*/', i + 2); const end = j < 0 ? n : j + 2;
      line += newlines(sql.slice(i, end)); i = end; continue;
    }
    if (!started) { started = true; startLine = line; }
    if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; }
        if (sql[j] === "'") break;
        j += 1;
      }
      const seg = sql.slice(i, j + 1);
      masked += "'…'"; raw += seg; line += newlines(seg); i = j + 1; continue;
    }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 40));
      if (m) {
        const tag = m[0];
        const j = sql.indexOf(tag, i + tag.length);
        const end = j < 0 ? n : j + tag.length;
        const seg = sql.slice(i, end);
        masked += '$$BODY$$'; raw += seg; line += newlines(seg); i = end; continue;
      }
    }
    if (c === ';') { flush(); i += 1; continue; }
    if (c === '\n') line += 1;
    masked += c; raw += c; i += 1;
  }
  flush();
  return out;
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const stripSchema = (s) => s.replace(/^"?public"?\./, '').replace(/"/g, '');

/** Expand `foreach v in array array['a','b'] loop execute format('tpl %I', v); end loop`. */
export function expandForeachFormat(raw) {
  const out = [];
  const loop = /foreach\s+(\w+)\s+in\s+array\s+array\[(.*?)\]\s+loop(.*?)end\s+loop/gis;
  for (const m of raw.matchAll(loop)) {
    const [, variable, list, body] = m;
    const items = [...list.matchAll(/'((?:[^']|'')*)'/g)].map((x) => x[1]);
    const exec = new RegExp(`execute\\s+format\\(\\s*'((?:[^']|'')*)'\\s*,\\s*${variable}\\s*\\)`, 'gis');
    for (const e of body.matchAll(exec)) {
      const template = e[1].replace(/''/g, "'");
      for (const item of items) out.push(template.replace(/%[ILs]/g, item));
    }
  }
  return out;
}

function firstBody(raw) {
  const m = /\$([A-Za-z_]*)\$([\s\S]*?)\$\1\$/.exec(raw);
  return m ? m[2] : '';
}

const AUTHZ_MARKERS = /auth\.uid\(\)|has_permission\(|current_user_org_id\(\)|current_user_role\(\)|is_owner\(\)|auth\.role\(\)|current_setting\(/i;
const FINANCIAL_TABLE = /^(sales?(_[a-z_]+)?|journal_[a-z_]+|stock_ledger|inventory_lots|brand_settlement[a-z_]*|brand_transaction_fees|customer_[a-z_]+|payroll_[a-z_]+|expense_requests|audit_logs)$/;

export async function auditMigrations(dir) {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const statements = [];
  for (const file of files) {
    const sql = await readFile(join(dir, file), 'utf8');
    for (const s of splitStatements(sql)) statements.push({ file, ...s });
  }

  const tables = new Map();
  const rls = new Set();
  const policies = [];
  const functions = new Map();     // name -> last definition
  const views = [];
  const triggers = [];
  const uniqueIdx = [];
  const privileges = [];           // {file,line,kind:'grant'|'revoke',text}
  const unexpanded = [];
  const findings = [];
  let expandedCount = 0;
  const add = (rule, severity, file, line, subject, message) =>
    findings.push({ rule, severity, file, line, subject, message });

  const handle = (file, line, masked, raw, dynamic) => {
    const t = norm(masked).toLowerCase();
    let m;
    if ((m = /^create table (?:if not exists )?((?:public\.)?"?[a-z_0-9]+"?)/.exec(t))) {
      const name = stripSchema(m[1]);
      if (!tables.has(name)) tables.set(name, { file, line, text: t });
      if (/on delete cascade/.test(t)) add('fk-cascade', 'error', file, line, name, 'ON DELETE CASCADE can erase historical records; use RESTRICT and an explicit, audited workflow');
      for (const f of t.matchAll(/\b(double precision|real|float\d*)\b/g)) add('money-float', 'error', file, line, name, `floating-point type "${f[1]}" is not allowed for stored values; use numeric`);
    }
    if ((m = /^alter table (?:if exists )?(?:only )?((?:public\.)?"?[a-z_0-9]+"?) (?:enable|force) row level security/.exec(t))) rls.add(stripSchema(m[1]));
    if (/^alter table .* add column .* references .* on delete cascade/.test(t)) add('fk-cascade', 'error', file, line, 'alter table', 'ON DELETE CASCADE added by ALTER TABLE');
    if (/^create policy /.test(t)) policies.push({ file, line, t });
    if ((m = /^create (?:or replace )?function ((?:public\.)?"?[a-z_0-9]+"?)\s*\(/.exec(t))) {
      functions.set(stripSchema(m[1]), { file, line, t, body: firstBody(raw) });
    }
    if (/^create (?:or replace )?(?:materialized )?view /.test(t)) views.push({ file, line, t });
    if ((m = /^create (?:or replace )?trigger (\w+) (before|after|instead of) (.+?) on ((?:public\.)?"?[a-z_0-9]+"?)/.exec(t))) {
      const fn = /execute (?:function|procedure) (?:public\.)?([a-z_0-9]+)/.exec(t);
      triggers.push({ file, line, name: m[1], timing: m[2], events: m[3], table: stripSchema(m[4]), fn: fn ? fn[1] : '' });
    }
    if (/^create unique index /.test(t)) uniqueIdx.push(t);
    if (/^(grant|revoke) /.test(t)) privileges.push({ file, line, kind: t.startsWith('grant') ? 'grant' : 'revoke', text: t });
    if (/^(drop table|drop schema|truncate)\b/.test(t) || /^alter table .* drop column\b/.test(t)) {
      add('destructive-statement', 'error', file, line, t.slice(0, 60), 'destructive DDL in a migration; historical financial data must not be dropped');
    }
    if ((m = /^delete from (?:public\.)?"?([a-z_0-9]+)"?/.exec(t)) && FINANCIAL_TABLE.test(m[1]) && !dynamic) {
      add('destructive-statement', 'error', file, line, m[1], 'DELETE against a financial/audit table inside a migration');
    }
  };

  for (const s of statements) {
    handle(s.file, s.line, s.masked, s.raw, false);
    if (/^do\b/i.test(s.masked)) {
      const expanded = expandForeachFormat(s.raw);
      if (expanded.length) { expandedCount += expanded.length; for (const e of expanded) handle(s.file, s.line, e, e, true); }
      else unexpanded.push({ file: s.file, line: s.line });
    }
  }

  // ---- R1: RLS coverage ----
  for (const [name, def] of tables) {
    if (!rls.has(name)) add('rls-missing', 'error', def.file, def.line, name, 'table in public schema without ENABLE ROW LEVEL SECURITY');
  }

  // ---- R2: permissive policies ----
  for (const p of policies) {
    if (/using\s*\(\s*true\s*\)|with check\s*\(\s*true\s*\)/.test(p.t)) add('policy-permissive', 'error', p.file, p.line, p.t.slice(0, 70), 'policy condition is literally true');
    if (/\bto\s+(?:[a-z_, ]*\b)?(public|anon)\b/.test(p.t)) add('policy-permissive', 'error', p.file, p.line, p.t.slice(0, 70), 'policy applies to public/anon');
  }

  // ---- R3: grants to anon/public ----
  for (const p of privileges) {
    if (p.kind === 'grant' && /\bto\b.*\b(anon|public)\b/.test(p.text)) add('grant-anon', 'error', p.file, p.line, p.text.slice(0, 80), 'privilege granted to anon/public');
  }

  // ---- function privilege model ----
  const revokedPublic = new Set(), revokedAnon = new Set(), grantedAuth = new Set();
  for (const p of privileges) {
    const m = /\bon function (.+?)(?: from | to |$)/.exec(p.text);
    if (!m) continue;
    const names = [...m[1].matchAll(/(?:public\.)?"?([a-z_0-9]+)"?\s*\(/g)].map((x) => x[1]);
    const roles = p.kind === 'revoke' ? (p.text.split(' from ')[1] || '') : (p.text.split(' to ')[1] || '');
    for (const n of names) {
      if (p.kind === 'revoke') { if (/\bpublic\b/.test(roles)) revokedPublic.add(n); if (/\banon\b/.test(roles)) revokedAnon.add(n); }
      else if (/\bauthenticated\b/.test(roles)) grantedAuth.add(n);
    }
  }
  for (const [name, def] of functions) {
    const isSD = /security definer/.test(def.t);
    if (!isSD) continue;
    if (!/set search_path\s*=/.test(def.t)) add('sd-no-search-path', 'error', def.file, def.line, name, 'SECURITY DEFINER without SET search_path (search-path hijack)');
    const isTrigger = /returns trigger/.test(def.t);
    if (!revokedPublic.has(name) || !revokedAnon.has(name)) {
      add(isTrigger ? 'sd-trigger-fn-no-revoke' : 'sd-no-revoke', isTrigger ? 'warn' : 'error', def.file, def.line, name,
        isTrigger ? 'trigger function lacks explicit REVOKE from PUBLIC/anon (not callable via RPC, hygiene only)'
                  : 'RPC-reachable SECURITY DEFINER function lacks explicit REVOKE from PUBLIC and anon');
    }
    if (grantedAuth.has(name) && !AUTHZ_MARKERS.test(def.body)) {
      add('sd-rpc-no-authz', 'error', def.file, def.line, name, 'function granted to authenticated has no auth.uid()/permission/org check in its body');
    }
  }

  // ---- RPC-reachable SECURITY INVOKER functions: an explicit grant to authenticated must come with an explicit REVOKE from
  //      PUBLIC and anon (defence in depth: the default privileges of a project can change, the migration must not depend on them) ----
  for (const [name, def] of functions) {
    if (/security definer/.test(def.t) || /returns trigger/.test(def.t)) continue; // SECURITY DEFINER is covered above
    if (!grantedAuth.has(name)) continue;
    if (!revokedPublic.has(name) || !revokedAnon.has(name)) {
      add('invoker-rpc-no-revoke', 'error', def.file, def.line, name, 'function granted to authenticated lacks an explicit REVOKE from PUBLIC and anon');
    }
  }

  // ---- views must run with the caller's privileges ----
  for (const v of views) {
    if (!/security_invoker\s*=\s*(true|on)/.test(v.t)) add('view-no-security-invoker', 'error', v.file, v.line, v.t.slice(0, 70), 'view without security_invoker bypasses RLS of underlying tables');
  }

  // ---- idempotency keys must be unique ----
  for (const [name, def] of tables) {
    if (!/idempotency_key/.test(def.text)) continue;
    const inline = /unique\s*\([^)]*idempotency_key[^)]*\)/.test(def.text) || /idempotency_key[^,]*\bunique\b/.test(def.text);
    const indexed = uniqueIdx.some((x) => x.includes(` on public.${name}`) && x.includes('idempotency_key'));
    if (!inline && !indexed) add('idempotency-not-unique', 'error', def.file, def.line, name, 'idempotency_key column without a UNIQUE constraint/index');
  }

  // ---- required append-only guards ----
  const guarded = new Map();
  for (const tr of triggers) {
    if (tr.timing === 'before' && /\b(update|delete)\b/.test(tr.events)) {
      guarded.set(tr.table, (guarded.get(tr.table) || new Set()).add(tr.events));
    }
  }
  const REQUIRED_GUARDS = ['stock_ledger', 'journal_entries', 'journal_lines', 'sale_lines', 'sale_events', 'product_prices', 'inventory_lots',
    'brand_settlement_lines', 'brand_transaction_fees', 'system_settings', 'accounting_period_locks'];
  for (const table of REQUIRED_GUARDS) {
    if (!guarded.has(table)) add('append-only-guard-missing', 'error', '(chain)', 0, table, 'expected a BEFORE UPDATE/DELETE guard trigger on this ledger/fact table');
  }

  return {
    summary: {
      migrations: files.length, statements: statements.length, tables: tables.size, tablesWithRls: [...tables.keys()].filter((t) => rls.has(t)).length,
      functions: functions.size, securityDefiner: [...functions.values()].filter((f) => /security definer/.test(f.t)).length,
      policies: policies.length, views: views.length, triggers: triggers.length, dynamicStatementsExpanded: expandedCount,
      unexpandedDoBlocks: unexpanded.length, errors: findings.filter((f) => f.severity === 'error').length, warnings: findings.filter((f) => f.severity === 'warn').length,
    },
    findings, unexpanded,
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2);
  const dirArg = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : 'supabase/migrations';
  const result = await auditMigrations(dirArg);
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const s = result.summary;
    console.log(`Static SQL audit (source-level only; does not execute SQL)\n  ${s.migrations} migrations, ${s.statements} statements, ${s.tables} tables (${s.tablesWithRls} with RLS), ${s.functions} functions (${s.securityDefiner} SECURITY DEFINER), ${s.policies} policies, ${s.views} views, ${s.triggers} triggers`);
    console.log(`  dynamic statements expanded: ${s.dynamicStatementsExpanded}; DO blocks left for manual review: ${s.unexpandedDoBlocks}`);
    for (const f of result.findings) console.log(`  [${f.severity.toUpperCase()}] ${f.rule} — ${f.subject} (${basename(f.file)}:${f.line}) ${f.message}`);
    console.log(`Result: ${s.errors} error(s), ${s.warnings} warning(s)`);
  }
  if (result.summary.errors > 0) process.exitCode = 1;
}
