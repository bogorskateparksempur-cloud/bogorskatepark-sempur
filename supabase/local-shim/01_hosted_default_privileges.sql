-- BCM test-only: default privileges of a hosted Supabase project (optional layer on top of 00_supabase_compat.sql).
--
-- 00_supabase_compat.sql reproduces the OLD Supabase behaviour: every object that role postgres creates in schema
-- public is automatically granted to anon, authenticated and service_role. The BCM hosted project (measured read-only
-- on 2026-12-19) no longer behaves like that:
--   tables    {postgres=arwdDxtm, service_role=Dxtm}   -> anon and authenticated receive nothing automatically
--   functions {postgres=X}                              -> no automatic EXECUTE for anon or authenticated (PostgreSQL's
--                                                          built-in EXECUTE-for-PUBLIC default still applies to new functions)
--   sequences {postgres=rwU}                            -> no automatic privileges for anon or authenticated
-- so on the hosted project only the GRANT statements written in the migrations give the API roles anything.
--
-- It is applied by tests/integration/helpers/harness.mjs when BCM_TEST_DEFAULT_PRIVILEGES=hosted. It proves that the
-- migrations carry every grant the applications need instead of relying on defaults that a fresh or older project
-- may or may not apply. service_role is deliberately not modelled (BCM never uses it; it stays as in the base shim).
--
-- NEVER apply this file to a Supabase project. Test databases only.

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
