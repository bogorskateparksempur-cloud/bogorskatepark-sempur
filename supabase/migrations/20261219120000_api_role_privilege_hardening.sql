-- Migration 029: API-role privilege hardening (data-neutral; REVOKE only).
--
-- 1. TRUNCATE / TRIGGER / REFERENCES / MAINTAIN must never be held by anon or authenticated on public relations.
--    No BCM migration grants them: they come from Supabase's default privileges, so every table created by a
--    migration inherited them. TRUNCATE is NOT subject to RLS, so any signed-in client (and, for organizations,
--    system_settings, user_profiles and two views, even an anonymous one) could empty a table through the API.
--    Applied to production on 2026-12-19 as `harden_revoke_truncate_trigger_references_maintain`; replayed here
--    (REVOKE is idempotent) so a fresh database matches production.
-- 2. HR/payroll tables were granted DELETE to authenticated (migration 015). The application never deletes these
--    rows (no .delete() call exists in src/), and history must stay intact (consignment/payroll audit trail), so the
--    DELETE privilege is removed. Draft corrections go through status transitions / SECURITY DEFINER RPCs.
--
-- Rollback: GRANT the privileges back (not recommended).
-- Limitation: ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin cannot be changed by role postgres (permission
-- denied). Create tables through migrations (role postgres) or REVOKE right after creating them elsewhere.

revoke truncate, trigger, references, maintain on all tables in schema public from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke truncate, trigger, references, maintain on tables from anon, authenticated;

revoke delete on public.employees, public.employee_compensation, public.employee_attendance,
  public.employee_leave_requests, public.payroll_periods, public.payroll_runs, public.payroll_items
  from anon, authenticated;
