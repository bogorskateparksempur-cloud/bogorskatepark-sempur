# Phase 1 — v0.1.2 change log

Date: 14 December 2026

## Added
- Permission catalog and role-to-permission mapping for owner, admin, supervisor, cashier and staff.
- `has_permission(text)` server-side helper for future RLS policies and RPC authorization.
- Conservative default permissions for non-owner roles; sensitive approvals remain separated from request permissions.
- Immutable versioned system settings and `create_system_setting_version(...)` RPC.
- Advisory transaction lock per organization + setting key so concurrent setting updates cannot allocate the same version.
- Direct browser insert/update/delete to `system_settings` revoked; settings must be created through the validated RPC.

## Verification boundary
- Migration source reviewed and source-contract tests added.
- This migration has not been executed against PostgreSQL. RLS, function grants, advisory locking and trigger behavior remain unverified until run in a disposable Supabase project.
