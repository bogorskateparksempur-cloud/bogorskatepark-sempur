-- Migration 030: API-role privilege hardening, part 2 (data-neutral; REVOKE only).
--
-- Why this exists
--   Migration 015 granted DELETE on the HR and payroll tables to authenticated. The application never deletes these
--   rows (there is no `.delete()` call on them anywhere in src/), and their history must stay intact for the
--   consignment/payroll audit trail. Draft corrections go through status transitions and SECURITY DEFINER RPCs, so the
--   DELETE privilege is removed from the API roles. SELECT, INSERT and UPDATE are unchanged.
--
-- Relationship to the hosted project
--   Applied to the hosted project on 2026-12-19 11:40:58 UTC as `revoke_delete_hr_payroll_from_api_roles` (same version
--   and name as the migration ledger), with exactly the statement below. REVOKE is idempotent, so replaying it is safe.
--
-- Rollback: GRANT DELETE back on the listed tables to authenticated (not recommended; history would become erasable).

revoke delete on public.employees, public.employee_compensation, public.employee_attendance,
  public.employee_leave_requests, public.payroll_periods, public.payroll_runs, public.payroll_items
  from anon, authenticated;
