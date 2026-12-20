-- Migration 029: API-role privilege hardening, part 1 (data-neutral; REVOKE only).
--
-- Why this exists
--   TRUNCATE, TRIGGER, REFERENCES and (PostgreSQL 17+) MAINTAIN must never be held by anon or authenticated on public
--   relations. No BCM migration grants them: they come from Supabase's default privileges, so every table created by
--   a migration inherited them (authenticated on 28 tables; anon on organizations, system_settings, user_profiles).
--   TRUNCATE is NOT subject to Row Level Security and is not covered by the append-only triggers (those guard UPDATE
--   and DELETE only), so a role that holds it can empty a table without any policy being evaluated. PostgREST does
--   not expose TRUNCATE as an HTTP operation, so this is not a one-request attack through the REST API; it is a
--   privilege that must not exist for client-facing roles (defence in depth against any path that executes SQL under
--   these roles, e.g. a future function with dynamic SQL or a direct connection that switches to the role).
--
-- Relationship to the hosted project
--   Applied to the hosted project on 2026-12-19 11:30:38 UTC as `harden_revoke_truncate_trigger_references_maintain`
--   (same version and name as the migration ledger). The statements below have the same effect; REVOKE is idempotent,
--   so replaying them on a database where they were already applied changes nothing. The only difference from the
--   statement recorded in the ledger is that MAINTAIN is revoked inside a PostgreSQL >= 17 guard: that privilege type
--   does not exist before 17, and an unguarded `revoke maintain` makes the whole chain fail on PostgreSQL 15/16
--   ("unrecognized privilege type"), which broke local replays that do not run on 17.
--
-- Scope
--   * existing tables and views of schema public: privileges revoked from anon and authenticated;
--   * default privileges of role postgres in schema public: objects created by later migrations no longer inherit them.
--   Data, RLS policies, triggers, functions and SELECT/INSERT/UPDATE/DELETE privileges are untouched.
--
-- Rollback: GRANT the privileges back (not recommended; it re-opens the hole).
-- Limitation: ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin cannot be changed by role postgres (permission denied).
--   Create tables through migrations (role postgres) or REVOKE right after creating them with another role.

revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

alter default privileges for role postgres in schema public
  revoke truncate, trigger, references on tables from anon, authenticated;

do $$
declare
  v_stmt text;
begin
  -- MAINTAIN exists only on PostgreSQL 17+ (the hosted project runs 17.x).
  if current_setting('server_version_num')::int >= 170000 then
    foreach v_stmt in array array[
      'revoke maintain on all tables in schema public from anon, authenticated',
      'alter default privileges for role postgres in schema public revoke maintain on tables from anon, authenticated'
    ] loop
      execute format('%s', v_stmt);
    end loop;
  end if;
end $$;
