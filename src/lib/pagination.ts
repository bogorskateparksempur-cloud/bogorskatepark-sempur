// Shared server-side pagination for PostgREST reads.
//
// Supabase caps every response at `max-rows` (default 1000) and truncates SILENTLY, so an
// unbounded `select()` on a catalog table eventually returns an incomplete list without any
// error. Every caller MUST pass a query with a deterministic, unique ordering (end the
// `.order()` chain with the primary key) so rows are neither skipped nor duplicated between
// pages while data changes.

/**
 * Reads every page of `query` and returns all rows. Throws on the first error.
 *
 * The loop does not assume the server honours `pageSize`: PostgREST answers with at most `max-rows`
 * rows, which may be fewer than requested (the project setting is a dashboard value that this code
 * cannot see). It therefore advances by the number of rows actually received and stops only on an
 * EMPTY page, so a cap below `pageSize` can never end the read early or skip rows. The price is one
 * extra request per read (the empty page that proves completeness).
 */
export async function fetchAllPages<T>(query: any, pageSize = 500): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; ) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    if (page.length === 0) break;
    rows.push(...page);
    offset += page.length;
  }
  return rows;
}

/** Same as fetchAllPages but returns the supabase-js `{ data, error }` shape. */
export async function fetchAllPagesResult<T>(query: any, pageSize = 500): Promise<{ data: T[] | null; error: any }> {
  try {
    return { data: await fetchAllPages<T>(query, pageSize), error: null };
  } catch (error) {
    return { data: null, error };
  }
}
