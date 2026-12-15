# Phase 1 — Acceptance & Audit Checklist

## UI foundation
- [ ] Desktop sidebar and workspace layout render without horizontal overflow.
- [ ] Android viewport supports navigation drawer, readable cards, and touch targets.
- [ ] Empty states never present sample amounts as live business data.
- [ ] No owner data is shown before authentication.

## Authentication and authorization
- [ ] Supabase Auth session persists and refreshes.
- [ ] New Auth users default to `staff`, never owner.
- [ ] Owner role is assigned only through trusted administrative bootstrap.
- [ ] Inactive users cannot access organization data.
- [ ] RLS tests confirm cross-organization access is denied.
- [ ] Cashier PIN is not implemented in Management System; reserved for separate POS.

## Audit and settings
- [ ] Outlet/profile/settings writes create audit rows.
- [ ] Authenticated non-owner cannot read audit history.
- [ ] Ordinary clients cannot insert/update/delete audit rows.
- [ ] Settings are versioned; prior versions are not updated/deleted.
- [ ] Owner-only operations are enforced in PostgreSQL, not only hidden in UI.

## Release gate
- [ ] `npm ci` succeeds in target environment.
- [ ] `npm run typecheck` succeeds.
- [ ] `npm run build` succeeds.
- [ ] RLS integration tests pass with owner, staff, and unauthenticated clients.
- [ ] Backup/restore procedure is documented and tested.
- [ ] No critical/high security issues remain open.
- [ ] Owner explicitly approves the next phase.

A checkbox must not be marked complete unless the corresponding test was actually run and evidence retained.


## v0.1.1 regression checks added
- [ ] Simulate rejected `signInWithPassword`; confirm message appears and button re-enables.
- [ ] Simulate rejected `getSession`; confirm boot screen exits to signed-out screen.
- [ ] Simulate rejected `signOut`; confirm busy indicator clears and session state is rechecked.
- [ ] Verify the database does not grant browser UPDATE on `user_profiles` until a constrained staff-management RPC exists.

## Phase 1.2 additions
- [ ] Permission catalog and role mapping migration applies cleanly.
- [ ] Owner has all permissions; non-owner roles have only the approved conservative grants.
- [ ] `has_permission` rejects anonymous/inactive/unprofiled users and returns role grants only within the user's organization context.
- [ ] Settings RPC creates monotonically increasing versions under concurrent calls.
- [ ] Direct settings INSERT/UPDATE/DELETE is denied to authenticated browser role.
- [ ] Settings versions cannot be updated or deleted; a new version requires reason and effective timestamp.
- [ ] Audit event is recorded for each newly created settings version.
