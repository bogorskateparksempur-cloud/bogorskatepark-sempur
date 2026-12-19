/**
 * Pure helpers for reading the Supabase migration ledger (supabase_migrations.schema_migrations).
 * No I/O here so the matching rules can be unit-tested and replayed against a disposable database.
 */

const MIGRATION_FILE = /^(\d{14}|\d{12})_([a-z0-9_]+)\.sql$/;

/** Split "<version>_<short_name>.sql". Versions keep their full 12 or 14 digits. */
export function parseMigrationFile(fileName) {
  const match = MIGRATION_FILE.exec(fileName);
  if (!match) return null;
  return { version: match[1], shortName: match[2], stem: fileName.slice(0, -'.sql'.length) };
}

/**
 * SQL that returns the migration files that have no ledger row, comma separated (empty string = all recorded).
 *
 * A ledger row counts when ANY of these hold:
 *   - its version equals the file prefix (rows written by `supabase db push`), or
 *   - its name equals the file stem, or its name equals the short name (rows written from the Supabase
 *     dashboard or an MCP tool, which stamp a fresh timestamp as the version and keep the name).
 * Only names that passed parseMigrationFile (digits, lowercase letters, underscore) are interpolated.
 */
export function missingLedgerQuery(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('At least one migration entry is required');
  for (const entry of entries) {
    if (!entry || !/^\d{12,14}$/.test(entry.version) || !/^[a-z0-9_]+$/.test(entry.stem) || !/^[a-z0-9_]+$/.test(entry.shortName)) {
      throw new Error(`Refusing to build a ledger query from an unparsed migration entry: ${JSON.stringify(entry)}`);
    }
  }
  const values = entries.map((e) => `('${e.version}','${e.stem}','${e.shortName}')`).join(',');
  return `select coalesce(string_agg(v.stem, ', ' order by v.stem), '') from (values ${values}) as v(version, stem, short_name) where not exists (select 1 from supabase_migrations.schema_migrations m where m.version = v.version or m.name in (v.stem, v.short_name));`;
}
