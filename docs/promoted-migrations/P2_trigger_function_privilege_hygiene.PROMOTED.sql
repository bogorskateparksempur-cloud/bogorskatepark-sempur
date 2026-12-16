-- PROPOSED (NOT IN THE MIGRATION CHAIN) — P2: explicit REVOKE on four SECURITY DEFINER trigger functions
-- Status: UNVERIFIED against PostgreSQL. Severity: INFO (hygiene). Optional.
--
-- Finding: scripts/audit-sql-static.mjs reports four SECURITY DEFINER trigger functions without an explicit
-- REVOKE from PUBLIC/anon. They cannot be invoked as RPC (PostgreSQL rejects direct calls to trigger
-- functions), so exposure is nil; this only silences Supabase Security Advisor style findings.
--
-- RISK / PRECONDITION: handle_new_auth_user() is attached to auth.users. PostgreSQL checks EXECUTE on a trigger
-- function when the trigger is CREATED, not when it fires, so this should not affect sign-up — but that must be
-- demonstrated on a disposable Supabase project (create an Auth user and confirm the profile row is created,
-- then insert/update a brand as owner and confirm an audit_logs row appears) BEFORE any production use.
revoke all on function public.audit_row_change() from public, anon, authenticated;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.enforce_open_cashier_session_for_sale() from public, anon, authenticated;
revoke all on function public.enforce_open_cashier_session_for_cash_payment() from public, anon, authenticated;
