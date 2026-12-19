// A small, honest PostgREST/supabase-js stand-in for tests.
//
// It exposes the subset of the supabase-js query builder the BCM POS uses (from().select().eq()/in()/gte()/lt()/
// order()/limit()/range()/single()/maybeSingle(), rpc()) and executes it as real SQL through a Session, so every
// read goes through the genuine RLS policies and column grants.
//
// Deliberately reproduced PostgREST behaviour:
//   * `max-rows`: a response never holds more than `maxRows` rows (Supabase's default is 1000), silently, even when
//     the client asked for more or sent no limit. This is what makes unpaginated reads dangerous.
//   * rpc() resolves the function by argument NAMES and converts the JSON body with json_to_record, as PostgREST does.
//   * single()/maybeSingle() raise PGRST116 when the result does not hold exactly one (or at most one) row.
//   * select(columns, { count: 'exact' }) returns the TOTAL number of rows matching the filters (ignoring range/limit and
//     max-rows), exactly like the Content-Range header supabase-js turns into `count`. A range whose first row lies beyond
//     that total is refused with PGRST103 (416), as PostgREST does. count is null when it was not requested.
//   * errors have the supabase-js shape { message, details, hint, code } with the SQLSTATE as code.
//
// What it is NOT: it does not parse resource embedding (a(b)), full-text operators, or JWT verification. Anything
// outside the supported subset throws loudly so a test cannot pass by accident.

const IDENT = /^[a-z_][a-z0-9_]*$/;

export class PostgrestError extends Error {
  constructor({ message, code = null, details = null, hint = null }) {
    super(message);
    this.name = 'PostgrestError';
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

/** Converts a pg error (SQLSTATE in .code) to a PostgrestError; returns null for non-database failures. */
export function toPostgrestError(error) {
  if (error instanceof PostgrestError) return error;
  if (error && typeof error.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code)) {
    return new PostgrestError({ message: error.message, code: error.code, details: error.detail ?? null, hint: error.hint ?? null });
  }
  return null;
}

function ident(name, what) {
  if (typeof name !== 'string' || !IDENT.test(name)) {
    throw new Error(`BCM PostgREST test double: invalid ${what} "${String(name)}"`);
  }
  return `"${name}"`;
}

function parseColumns(columns) {
  const text = String(columns ?? '*').replace(/\s+/g, '');
  if (text === '*' || text === '') return '*';
  if (/[()!:]/.test(text)) {
    throw new Error(`BCM PostgREST test double: embedded resources / casts are not supported in select("${columns}")`);
  }
  return text.split(',').map((column) => ident(column, 'column')).join(', ');
}

class QueryBuilder {
  constructor(session, table, { maxRows, schema }) {
    this.session = session;
    this.table = table;
    this.schema = schema;
    this.maxRows = maxRows;
    this.columns = '*';
    this.filters = [];
    this.orders = [];
    this.limitRows = null;
    this.offsetRows = 0;
    this.mode = 'many';
    this.countMode = null;
  }

  select(columns = '*', { count, head = false } = {}) {
    if (count !== undefined && count !== 'exact') {
      throw new Error(`BCM PostgREST test double: count mode "${String(count)}" is not supported (only "exact")`);
    }
    if (head) throw new Error('BCM PostgREST test double: head: true is not supported');
    this.columns = columns;
    this.countMode = count ?? null;
    return this;
  }

  #filter(column, operator, value) {
    if (value === undefined) throw new Error(`BCM PostgREST test double: filter value for "${column}" is undefined`);
    this.filters.push({ column, operator, value });
    return this;
  }

  eq(column, value) { return this.#filter(column, '=', value); }
  neq(column, value) { return this.#filter(column, '<>', value); }
  gt(column, value) { return this.#filter(column, '>', value); }
  gte(column, value) { return this.#filter(column, '>=', value); }
  lt(column, value) { return this.#filter(column, '<', value); }
  lte(column, value) { return this.#filter(column, '<=', value); }
  in(column, values) {
    if (!Array.isArray(values)) throw new Error('BCM PostgREST test double: in() needs an array');
    return this.#filter(column, 'in', values);
  }
  is(column, value) {
    if (!(value === null || value === true || value === false)) throw new Error('BCM PostgREST test double: is() supports null/true/false');
    return this.#filter(column, 'is', value);
  }

  order(column, { ascending = true, nullsFirst } = {}) {
    this.orders.push({ column, ascending, nullsFirst });
    return this;
  }

  limit(count) {
    if (!Number.isInteger(count) || count < 0) throw new Error('BCM PostgREST test double: limit() needs a non-negative integer');
    this.limitRows = count;
    return this;
  }

  range(from, to) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) throw new Error('BCM PostgREST test double: invalid range()');
    this.offsetRows = from;
    this.limitRows = to - from + 1;
    return this;
  }

  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }

  then(resolve, reject) {
    return this.#run().then(resolve, reject);
  }

  async #run() {
    try {
      const params = [];
      const bind = (value) => {
        params.push(typeof value === 'boolean' ? String(value) : value);
        return `$${params.length}`;
      };
      const where = this.filters.map(({ column, operator, value }) => {
        const col = ident(column, 'column');
        if (operator === 'in') return value.length ? `${col} in (${value.map(bind).join(', ')})` : 'false';
        if (operator === 'is') return `${col} is ${value === null ? 'null' : value ? 'true' : 'false'}`;
        return `${col} ${operator} ${bind(value)}`;
      });
      const order = this.orders.map(({ column, ascending, nullsFirst }) => {
        const nulls = nullsFirst === undefined ? '' : nullsFirst ? ' nulls first' : ' nulls last';
        return `${ident(column, 'column')} ${ascending ? 'asc' : 'desc'}${nulls}`;
      });
      const effectiveLimit = Math.min(this.limitRows ?? Number.POSITIVE_INFINITY, this.maxRows);
      const inner =
        `select ${parseColumns(this.columns)} from ${ident(this.schema, 'schema')}.${ident(this.table, 'table')}` +
        (where.length ? ` where ${where.join(' and ')}` : '') +
        (order.length ? ` order by ${order.join(', ')}` : '') +
        ` limit ${effectiveLimit}` +
        (this.offsetRows ? ` offset ${this.offsetRows}` : '');
      const countSql =
        `select count(*)::bigint as n from ${ident(this.schema, 'schema')}.${ident(this.table, 'table')}` +
        (where.length ? ` where ${where.join(' and ')}` : '');
      // Rows and count are read in ONE read-only transaction, like PostgREST's single statement.
      const { rows, count } = await this.session.request(
        async (client) => {
          const body = (await client.query(`select coalesce(json_agg(row_to_json(q)), '[]'::json) as body from (${inner}) q`, params)).rows[0].body;
          const total = this.countMode === 'exact' ? Number((await client.query(countSql, params)).rows[0].n) : null;
          return { rows: body, count: total };
        },
        { readOnly: true }
      );
      if (count !== null && this.offsetRows > count) {
        return {
          data: null,
          count: null,
          error: new PostgrestError({ code: 'PGRST103', message: 'Requested range not satisfiable', details: `An offset of ${this.offsetRows} was requested, but there are only ${count} rows` }),
          status: 416
        };
      }
      if (this.mode === 'many') return { data: rows, error: null, count, status: 200 };
      if (this.mode === 'maybe' && rows.length === 0) return { data: null, error: null, count, status: 200 };
      if (rows.length !== 1) {
        return {
          data: null,
          count: null,
          error: new PostgrestError({
            code: 'PGRST116',
            message: 'JSON object requested, multiple (or no) rows returned',
            details: `The result contains ${rows.length} rows`
          }),
          status: 406
        };
      }
      return { data: rows[0], error: null, count, status: 200 };
    } catch (error) {
      const converted = toPostgrestError(error);
      if (converted) return { data: null, count: null, error: converted, status: 400 };
      throw error;
    }
  }
}

/** Calls public.<name> like POST /rest/v1/rpc/<name>. Returns the data; throws PostgrestError on a database error. */
export async function callRpc(session, name, args = {}, { schema = 'public' } = {}) {
  ident(schema, 'schema');
  ident(name, 'function');
  const keys = Object.keys(args);
  keys.forEach((key) => ident(key, 'argument'));

  const { rows: candidates } = await session.db.pool.query(
    `select p.proargnames as names,
            (select coalesce(array_agg(format_type(t, null) order by ord), '{}') from unnest(p.proargtypes::oid[]) with ordinality u(t, ord)) as types,
            p.pronargs, p.pronargdefaults, p.proretset, format_type(p.prorettype, null) as rettype
       from pg_proc p
      where p.pronamespace = $1::regnamespace and p.proname = $2`,
    [schema, name]
  );
  const usable = candidates.filter((fn) => {
    const names = fn.names ?? [];
    const required = names.slice(0, fn.pronargs - fn.pronargdefaults);
    return keys.every((key) => names.includes(key)) && required.every((key) => keys.includes(key));
  });
  if (usable.length === 0) {
    throw new PostgrestError({
      code: 'PGRST202',
      message: `Could not find the function ${schema}.${name}(${keys.join(', ')}) in the schema cache`,
      hint: 'Perhaps you meant to call a different function or pass different parameters.'
    });
  }
  if (usable.length > 1) {
    throw new PostgrestError({ code: 'PGRST203', message: `Could not choose the best candidate function between: ${schema}.${name}` });
  }
  const fn = usable[0];
  const typeOf = (key) => fn.types[fn.names.indexOf(key)];

  const record = keys.map((key) => `${ident(key, 'argument')} ${typeOf(key)}`).join(', ');
  const call = `${ident(schema, 'schema')}.${ident(name, 'function')}(${keys.map((key) => `${ident(key, 'argument')} := _args.${ident(key, 'argument')}`).join(', ')})`;
  const source = keys.length ? `json_to_record($1::json) as _args(${record})` : '(select 1) as _args';
  let sql;
  if (fn.proretset) {
    sql = `select coalesce(json_agg(to_json(r)), '[]'::json) as body from ${source} cross join lateral ${call} as r`;
  } else if (fn.rettype === 'void') {
    sql = `select null::json as body from (select ${call} from ${source}) s`;
  } else {
    sql = `select to_json(r) as body from (select ${call} as r from ${source}) s`;
  }
  try {
    return await session.request(async (client) => (await client.query(sql, keys.length ? [JSON.stringify(args)] : [])).rows[0]?.body ?? null);
  } catch (error) {
    const converted = toPostgrestError(error);
    if (converted) throw converted;
    throw error;
  }
}

/**
 * supabase-js-shaped client backed by a Session. `maxRows` mirrors PostgREST's db-max-rows (Supabase default 1000).
 * It only implements what the POS needs; auth/storage/realtime are intentionally absent or inert.
 */
export function createPostgrestClient(session, { maxRows = 1000, schema = 'public' } = {}) {
  return {
    session,
    maxRows,
    from(table) {
      return new QueryBuilder(session, table, { maxRows, schema });
    },
    async rpc(name, args = {}) {
      try {
        return { data: await callRpc(session, name, args, { schema }), error: null, status: 200 };
      } catch (error) {
        const converted = toPostgrestError(error);
        if (converted) return { data: null, error: converted, status: 400 };
        throw error;
      }
    },
    // Realtime is not provided by this double; the stubs let client code subscribe without crashing.
    channel() {
      const channel = { on: () => channel, subscribe: () => channel };
      return channel;
    },
    async removeChannel() {}
  };
}
