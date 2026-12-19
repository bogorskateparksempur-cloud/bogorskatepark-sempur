-- Smoke for migration 029. Read-only; never executes TRUNCATE or DELETE.
do $$
declare v_bad text;
begin
  select string_agg(r.rolname||':'||c.relname||':'||p.priv, ', ' order by c.relname) into v_bad
  from pg_class c
  join pg_namespace n on n.oid=c.relnamespace and n.nspname='public' and c.relkind in ('r','p','v','m','f')
  cross join (values ('anon'),('authenticated')) r(rolname)
  cross join (values ('TRUNCATE'),('TRIGGER'),('REFERENCES')) p(priv)
  where has_table_privilege(r.rolname, c.oid, p.priv);
  if v_bad is not null then
    raise exception 'API roles still hold dangerous table privileges: %', v_bad;
  end if;

  select string_agg(r.rolname||':'||t.name, ', ') into v_bad
  from (values ('anon'),('authenticated')) r(rolname)
  cross join (values ('employees'),('employee_compensation'),('employee_attendance'),('employee_leave_requests'),
                     ('payroll_periods'),('payroll_runs'),('payroll_items')) t(name)
  where has_table_privilege(r.rolname, ('public.'||t.name)::regclass, 'DELETE');
  if v_bad is not null then
    raise exception 'HR/payroll history tables are still deletable through the API: %', v_bad;
  end if;
end $$;
