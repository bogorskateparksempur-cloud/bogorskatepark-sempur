// Shared server-side pagination for PostgREST reads.
//
// Supabase caps every response at `max-rows` (default 1000) and truncates SILENTLY, so an
// unbounded `select()` on a catalog table eventually returns an incomplete list without any
// error. Every caller MUST pass a query with a deterministic, unique ordering (end the
// `.order()` chain with the primary key) so rows are neither skipped nor duplicated between
// pages while data changes.

/** Reads every page of `query` and returns all rows. Throws on the first error. */
export async function fetchAllPages<T>(query: any, pageSize = 500): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) break;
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
