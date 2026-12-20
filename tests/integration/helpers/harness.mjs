// Disposable PostgreSQL harness for the BCM CORE <-> POS integration tests.
//
// What it does
//   1. Connects to a THROWAWAY PostgreSQL server (BCM_TEST_DATABASE_URL, superuser) and creates a fresh database.
//   2. Applies supabase/local-shim/00_supabase_compat.sql (API roles, auth/storage stand-ins) and, when
//      BCM_TEST_DEFAULT_PRIVILEGES=hosted, 01_hosted_default_privileges.sql (no automatic grants, like the hosted project).
//   3. Replays every file in supabase/migrations/ in order, one transaction per file, like `supabase db reset`.
//   4. Hands out "sessions" that run SQL exactly the way PostgREST does: one transaction per request,
//      `SET LOCAL ROLE <jwt role>` and the JWT claims in request.jwt.claims, so RLS policies, column grants,
//      SECURITY DEFINER functions and auth.uid() behave as they do for a real browser client.
//
// It never touches a hosted Supabase project: the server host must be local (or explicitly allow-listed), and it
// only ever drops databases it created itself (name prefix bcm_it_).

import { readdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { callRpc, createPostgrestClient, PostgrestError, toPostgrestError } from './postgrest.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CORE_ROOT = path.resolve(here, '..', '..', '..');
export const MIGRATIONS_DIR = path.join(CORE_ROOT, 'supabase', 'migrations');
export const SHIM_FILE = path.join(CORE_ROOT, 'supabase', 'local-shim', '00_supabase_compat.sql');
export const HOSTED_DEFAULTS_FILE = path.join(CORE_ROOT, 'supabase', 'local-shim', '01_hosted_default_privileges.sql');

const DB_PREFIX = 'bcm_it_';
const CLUSTER_LOCK_KEY = 7435901; // serialises role/database creation when test files run in parallel
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const API_ROLES = new Set(['anon', 'authenticated', 'service_role']);

export { PostgrestError };

/**
 * Which default privileges the test database starts with: 'legacy' (old Supabase behaviour: new objects are granted to
 * the API roles automatically) or 'hosted' (what the BCM hosted project does today: nothing is granted automatically).
 */
export function defaultPrivilegeMode(env = process.env) {
  const mode = String(env.BCM_TEST_DEFAULT_PRIVILEGES ?? 'legacy').trim().toLowerCase() || 'legacy';
  if (mode !== 'legacy' && mode !== 'hosted') {
    throw new Error(`BCM_TEST_DEFAULT_PRIVILEGES must be "legacy" or "hosted", got "${mode}".`);
  }
  return mode;
}

export function integrationDatabaseUrl(env = process.env) {
  return String(env.BCM_TEST_DATABASE_URL ?? '').trim();
}

export function requireDatabaseUrl(env = process.env) {
  const url = integrationDatabaseUrl(env);
  if (!url) {
    throw new Error(
      'BCM_TEST_DATABASE_URL is required for the integration tests. Point it at a throwaway local PostgreSQL ' +
        'server (superuser), e.g. postgres://postgres:postgres@127.0.0.1:5432/postgres. See tests/integration/README.md.'
    );
  }
  return url;
}

/** Throws unless the URL points at a local (or explicitly allow-listed) PostgreSQL server. Returns the parsed URL. */
export function assertDisposableServer(urlString, env = process.env) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new Error('BCM_TEST_DATABASE_URL is not a valid URL.');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error('BCM_TEST_DATABASE_URL must be a postgres:// URL.');
  const host = url.hostname.toLowerCase();
  const allowed = new Set([
    ...LOCAL_HOSTS,
    ...String(env.BCM_TEST_ALLOW_HOSTS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  ]);
  if (/supabase\.(co|com|net|red)$/.test(host) || host.includes('pooler')) {
    throw new Error(`Refusing to run integration tests against "${host}": that looks like a hosted Supabase database.`);
  }
  if (!allowed.has(host)) {
    throw new Error(
      `Refusing to run integration tests against host "${host}". The harness creates and drops databases, so it only ` +
        'accepts localhost unless the host is listed in BCM_TEST_ALLOW_HOSTS (comma separated).'
    );
  }
  return url;
}

function withDatabase(url, database) {
  const copy = new URL(url.toString());
  copy.pathname = `/${database}`;
  return copy.toString();
}

/**
 * Creates a fresh database with the shim and all migrations applied.
 * @param {{url?: string, migrationsDir?: string, poolSize?: number}} [options]
 */
export async function createTestDatabase(options = {}) {
  const serverUrl = assertDisposableServer(options.url ?? requireDatabaseUrl());
  const migrationsDir = options.migrationsDir ?? MIGRATIONS_DIR;
  const name = `${DB_PREFIX}${randomBytes(6).toString('hex')}`;

  const admin = new pg.Client({ connectionString: withDatabase(serverUrl, 'postgres') });
  await admin.connect();
  try {
    // Roles are cluster-wide, so only one process may create them at a time.
    await admin.query('select pg_advisory_lock($1)', [CLUSTER_LOCK_KEY]);
    await admin.query(`create database "${name}"`);
    const setup = new pg.Client({ connectionString: withDatabase(serverUrl, name) });
    await setup.connect();
    try {
      await setup.query(await readFile(SHIM_FILE, 'utf8'));
      if (defaultPrivilegeMode() === 'hosted') await setup.query(await readFile(HOSTED_DEFAULTS_FILE, 'utf8'));
    } finally {
      await setup.end();
    }
  } finally {
    await admin.query('select pg_advisory_unlock($1)', [CLUSTER_LOCK_KEY]).catch(() => {});
    await admin.end().catch(() => {});
  }

  const pool = new pg.Pool({
    connectionString: withDatabase(serverUrl, name),
    max: options.poolSize ?? 12
  });
  // An idle client that loses its backend must not crash the whole test process with an unhandled 'error' event;
  // the next query on a dead client reports the failure where the test can see it.
  pool.on('error', () => {});
  const db = new TestDatabase({ name, serverUrl, pool });
  try {
    await db.replayMigrations(migrationsDir);
  } catch (error) {
    await db.dispose().catch(() => {});
    throw error;
  }
  return db;
}

export class TestDatabase {
  constructor({ name, serverUrl, pool }) {
    this.name = name;
    this.serverUrl = serverUrl;
    this.pool = pool;
    this.disposed = false;
  }

  /** Applies every migration file in order (one transaction each) and records it in the Supabase ledger table. */
  async replayMigrations(dir = MIGRATIONS_DIR) {
    const files = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
    if (!files.length) throw new Error(`No migrations found in ${dir}`);
    for (const file of files) {
      const sql = await readFile(path.join(dir, file), 'utf8');
      const stem = file.slice(0, -4);
      const version = stem.split('_')[0];
      const shortName = stem.slice(version.length + 1);
      const client = await this.pool.connect();
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query('insert into supabase_migrations.schema_migrations(version, name) values ($1, $2)', [version, shortName]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => {});
        error.message = `Migration ${file} failed: ${error.message}`;
        throw error;
      } finally {
        client.release();
      }
    }
    this.migrationFiles = files;
  }

  /** Superuser query (fixtures, assertions that must see every row). Returns the rows. */
  async sql(text, params = []) {
    return (await this.pool.query(text, params)).rows;
  }

  async one(text, params = []) {
    const rows = await this.sql(text, params);
    if (rows.length !== 1) throw new Error(`Expected exactly one row, got ${rows.length}: ${text.slice(0, 120)}`);
    return rows[0];
  }

  async scalar(text, params = []) {
    const row = await this.one(text, params);
    return Object.values(row)[0];
  }

  /** A session that behaves like a PostgREST request authenticated as `user` (or anon when user is null). */
  as(user) {
    return new Session(this, user);
  }

  /** supabase-js-shaped client (from/rpc) for running real client code against this database. */
  client(user, options = {}) {
    return createPostgrestClient(this.as(user), options);
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    await this.pool.end().catch(() => {});
    if (!this.name.startsWith(DB_PREFIX)) throw new Error('Refusing to drop a database this harness did not create.');
    const admin = new pg.Client({ connectionString: withDatabase(this.serverUrl, 'postgres') });
    admin.on('error', () => {});
    await admin.connect();
    try {
      // pool.end() resolves once the clients have been told to leave, not once their backends are gone. Dropping the
      // database while one is still attached would kill it and surface as an unhandled 'error' event, so wait first.
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const { rows } = await admin.query('select count(*)::int as n from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [this.name]);
        if (rows[0].n === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await admin.query(`drop database if exists "${this.name}" with (force)`);
    } finally {
      await admin.end().catch(() => {});
    }
  }
}

export class Session {
  constructor(db, user) {
    this.db = db;
    this.user = user ?? null;
    this.role = user ? user.dbRole ?? 'authenticated' : 'anon';
    if (!API_ROLES.has(this.role)) throw new Error(`Unsupported database role "${this.role}"`);
    this.claims = user
      ? { aud: 'authenticated', role: this.role, sub: user.id, email: user.email ?? '', app_metadata: {}, user_metadata: {} }
      : { role: 'anon' };
  }

  /**
   * Runs `fn(client)` inside one transaction with the request role and JWT claims applied, the way PostgREST does.
   * Commits on success and rolls back when `fn` throws.
   */
  async request(fn, { readOnly = false } = {}) {
    const client = await this.db.pool.connect();
    try {
      await client.query(readOnly ? 'begin read only' : 'begin');
      await client.query(`set local role ${this.role}`);
      if (this.role !== 'service_role') {
        // Same limits as the real project: anon 3s, authenticated 8s statement_timeout; the API gateway role adds lock_timeout 8s.
        await client.query(`set local statement_timeout = '${this.role === 'anon' ? 3000 : 8000}ms'`);
        await client.query(`set local lock_timeout = '8000ms'`);
      }
      await client.query(
        `select set_config('request.jwt.claims', $1, true),
                set_config('request.jwt.claim.sub', $2, true),
                set_config('request.jwt.claim.role', $3, true),
                set_config('request.jwt.claim.email', $4, true)`,
        [JSON.stringify(this.claims), this.claims.sub ?? '', this.role, this.claims.email ?? '']
      );
      const out = await fn(client);
      await client.query('commit');
      return out;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Raw SQL under this identity. Throws the original pg error (SQLSTATE in .code). */
  async query(text, params = [], options = {}) {
    return this.request((client) => client.query(text, params), options);
  }

  async rows(text, params = [], options = {}) {
    return (await this.query(text, params, options)).rows;
  }

  /** RPC like POST /rest/v1/rpc/<name>: returns the data or throws a PostgrestError. */
  async rpc(name, args = {}) {
    return callRpc(this, name, args);
  }

  /** Like rpc(), but returns the error instead of throwing (for negative tests). */
  async tryRpc(name, args = {}) {
    try {
      return { data: await callRpc(this, name, args), error: null };
    } catch (error) {
      const converted = toPostgrestError(error);
      if (converted) return { data: null, error: converted };
      throw error;
    }
  }
}
