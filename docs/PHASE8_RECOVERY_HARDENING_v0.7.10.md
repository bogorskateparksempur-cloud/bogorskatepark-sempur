# Phase 8 — Interrupted close-reservation recovery (v0.7.10)

## Finding

A browser/tab crash after the IndexedDB `closing` reservation commits but before the close-session RPC completes can leave a local reservation behind indefinitely. The existing failure handler handles ordinary exceptions, but cannot run after process termination.

## Change

- Added `recoverOfflineSessionClose(sessionId, serverStatus)`.
- Recovery is a no-op unless the caller supplies a positively confirmed server status of `open`.
- Recovery deletes only a stale `closing` guard. It never deletes a `closed` guard and does nothing for `closed` or `unknown` server status.
- The sales workspace invokes recovery only after the authenticated Supabase query returns an active cashier session filtered by `status='open'`.
- If the server cannot be queried, the existing local reservation remains in place (fail-closed).
- No SQL migration, payment lifecycle, inventory ledger, accounting journal, or 85%/15% allocation rule changed.

## Verification

- `npm test`: 76 passed, 0 failed.
- Migration bundle inventory verification and static shell/Python syntax checks are recorded for this checkpoint.
- This source-contract test does not replace a real IndexedDB crash/reload test in multiple browser tabs.
- PostgreSQL staging RLS, concurrent payment RPCs, financial reconciliation, backup/restore, deployed browser, and physical POS acceptance remain external gates.

## Acceptance

**Local recovery hardening checkpoint only. Not production accepted.**
