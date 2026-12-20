-- Migration 031: API-role least privilege (data-neutral; REVOKE only) — aligns every environment with the hosted project.
--
-- Why this exists
--   The hosted BCM project was hardened on 2026-12-19 further than the two ledger migrations 029 and 030 record: measured
--   read-only afterwards, `anon` holds no privilege on any public relation, `authenticated` holds no DELETE anywhere and
--   only SELECT on views, cannot EXECUTE the internal functions listed below, and the default privileges of role postgres
--   in schema public hand nothing to the API roles.
--   A database built only from migrations 001-030 on an environment that still applies the OLD Supabase default
--   privileges (every new public object granted to anon, authenticated and service_role: `supabase start`,
--   `supabase db reset`, a project created from an older template) keeps privileges the hosted project does not have:
--     * anon: SELECT on organizations, system_settings, user_profiles; full DML on the views
--       consignment_expiry_alerts and inventory_balances;
--     * authenticated: DELETE on brands, brand_contracts, brand_owners, brand_settlement_accounts, outlets;
--       INSERT/UPDATE/DELETE on the nine read-only views; EXECUTE on five internal functions;
--     * default privileges that would grant SELECT/INSERT/UPDATE/DELETE and EXECUTE to the API roles on every object
--       created by a later migration, so a forgotten ENABLE ROW LEVEL SECURITY would be exposed at once.
--   Row Level Security still filters rows, but BCM has no anonymous access and no screen that deletes these rows
--   (the application issues no .delete() call and no direct write to a view), and the migrations already GRANT every
--   privilege the applications need explicitly. Removing the rest is least privilege and defence in depth.
--
-- Effect on the hosted project
--   None: those privileges are already absent there (REVOKE is idempotent), so applying this file there only records it
--   in the migration ledger. Verified by comparing the privileges of a fresh replay (with the hosted default
--   privileges) against the live ones: identical (see docs/AUDIT_KEAMANAN_INTEGRITAS_BCM_2026-12-20.md).
--
-- What stays
--   SELECT/INSERT/UPDATE (and column-level UPDATE(read_at) on operational_notifications) granted by earlier migrations,
--   every RLS policy, trigger, function and row of data. service_role is not touched (BCM does not use it).
--
-- Rollback: GRANT the privileges back (not recommended).
-- Limitations
--   * ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin cannot be changed by role postgres (permission denied); create
--     objects through migrations (role postgres) or REVOKE right after creating them with another role.
--   * A schema-level default privilege cannot remove PostgreSQL's built-in EXECUTE-for-PUBLIC default on new functions,
--     so every new function still needs its own `revoke all on function ... from public, anon` (the static SQL audit
--     enforces this for SECURITY DEFINER functions).

-- 1. The anonymous role has no business with any BCM relation (the static audit already forbids granting to anon).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon, authenticated;

-- 2. Signed-in users never delete through the API: master data is deactivated and history is append-only.
revoke delete on all tables in schema public from authenticated;

-- 3. Views are read-only for the API roles (they are security_invoker read models; SELECT is granted explicitly).
revoke insert, update, delete on
  public.accounting_balance_sheet, public.accounting_cash_movements, public.accounting_profit_loss,
  public.accounting_trial_balance, public.consignment_expiry_alerts, public.inventory_balances,
  public.sellable_inventory_balances, public.unresolved_sale_payment_attempts, public.variant_active_prices
  from anon, authenticated;

-- 4. Internal functions are not RPC endpoints: four trigger functions and one SECURITY DEFINER helper that earlier
--    migrations revoked from PUBLIC and anon only. Trigger functions need no EXECUTE privilege when a trigger fires.
revoke all on function public.audit_row_change() from public, anon, authenticated;
revoke all on function public.enforce_open_cashier_session_for_cash_payment() from public, anon, authenticated;
revoke all on function public.enforce_open_cashier_session_for_sale() from public, anon, authenticated;
revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
revoke all on function public.finance_account_id(text) from public, anon, authenticated;

-- 5. Objects created by later migrations start with nothing for the API roles; every GRANT must be explicit.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
