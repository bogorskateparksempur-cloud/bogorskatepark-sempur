-- BCM schema signature (READ-ONLY: one SELECT, writes nothing).
--
-- One row per object of the `public` schema: (kind, name, sig) where sig is an md5 of the object's definition. Run it on
--   * a throw-away database that replayed the migrations (node scripts/dump-schema-signature.mjs <out.json>), and
--   * the project you want to check (Supabase SQL editor, or: psql "$DATABASE_URL" -At -f scripts/schema-signature.sql > live.txt),
-- then compare the two outputs with: node scripts/compare-schema-signature.mjs <replay.json> <live.json|live.txt>
--
-- Covered: tables/views/sequences (owner, RLS flags, options), columns (type, nullability, default, identity, generation),
-- constraints, indexes, triggers, RLS policies, functions/procedures (owner + full definition), view definitions, enums and
-- installed extensions (informational). Privileges (GRANT/REVOKE) are NOT included: they are checked by
-- supabase/tests/api_roles_privilege_hardening_smoke.sql. Line endings (CRLF vs LF) inside function and view definitions are
-- normalised, because a definition pasted from a Windows editor is still the same definition.
with
t as (
  select c.oid, c.relname, c.relkind
    from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
   where c.relkind in ('r','p','v','m','S','f')
     and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
)
select 'table' as kind, t.relname as name,
       md5(concat_ws('|', pg_get_userbyid(c.relowner), c.relkind::text, c.relrowsecurity::text, c.relforcerowsecurity::text, coalesce(c.reloptions::text,''), c.relpersistence::text)) as sig
  from t join pg_class c on c.oid = t.oid
union all
select 'columns', t.relname,
       md5(string_agg(concat_ws(':', a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull::text, coalesce(pg_get_expr(d.adbin, d.adrelid),''), a.attidentity::text, a.attgenerated::text), ',' order by a.attname))
  from t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
 where t.relkind in ('r','p','v','m','f')
 group by t.relname
union all
select 'constraints', t.relname, md5(string_agg(c.conname || ':' || pg_get_constraintdef(c.oid), '|' order by c.conname))
  from t join pg_constraint c on c.conrelid = t.oid group by t.relname
union all
select 'indexes', t.relname, md5(string_agg(pg_get_indexdef(i.indexrelid), '|' order by pg_get_indexdef(i.indexrelid)))
  from t join pg_index i on i.indrelid = t.oid group by t.relname
union all
select 'triggers', t.relname, md5(string_agg(pg_get_triggerdef(g.oid), '|' order by g.tgname))
  from t join pg_trigger g on g.tgrelid = t.oid and not g.tgisinternal group by t.relname
union all
select 'policies', p.tablename::text, md5(string_agg(concat_ws(':', p.policyname, p.cmd, p.permissive, p.roles::text, coalesce(p.qual,''), coalesce(p.with_check,'')), '|' order by p.policyname))
  from pg_policies p where p.schemaname = 'public' group by p.tablename
union all
select 'function', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
       md5(pg_get_userbyid(p.proowner) || '|' || replace(pg_get_functiondef(p.oid), E'\r\n', E'\n'))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
 where p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
union all
select 'view', t.relname, md5(replace(pg_get_viewdef(t.oid, true), E'\r\n', E'\n')) from t where t.relkind in ('v','m')
union all
select 'enum', ty.typname::text, md5(string_agg(e.enumlabel, ',' order by e.enumsortorder))
  from pg_type ty join pg_namespace n on n.oid = ty.typnamespace and n.nspname = 'public' join pg_enum e on e.enumtypid = ty.oid group by ty.typname
union all
select 'extension', e.extname::text, md5(n.nspname::text) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
order by 1, 2
