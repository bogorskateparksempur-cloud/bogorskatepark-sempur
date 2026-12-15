-- Run after migrations 001-015 on a disposable Supabase project with owner/admin identities.
-- This is a catalog/permission smoke test; full RLS assertions require authenticated JWT fixtures.
do $$
begin
  if to_regclass('public.employees') is null or to_regclass('public.employee_compensation') is null
     or to_regclass('public.employee_attendance') is null or to_regclass('public.employee_leave_requests') is null
     or to_regclass('public.payroll_periods') is null or to_regclass('public.payroll_runs') is null
     or to_regclass('public.payroll_items') is null then raise exception 'Phase 5 HR tables missing'; end if;
  if not (select relrowsecurity from pg_class where oid='public.employees'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.employee_compensation'::regclass)
     or not (select relrowsecurity from pg_class where oid='public.payroll_items'::regclass) then raise exception 'HR/payroll RLS not enabled'; end if;
  if not exists(select 1 from public.permission_catalog where permission_key='hr.payroll.manage')
     or not exists(select 1 from public.permission_catalog where permission_key='hr.payroll.read')
     or not exists(select 1 from public.permission_catalog where permission_key='hr.leave.approve') then raise exception 'Phase 5 permissions missing'; end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='employees' and column_name in ('base_salary','bank_account_number')) then raise exception 'Sensitive compensation fields leaked into employee directory'; end if;
end $$;
