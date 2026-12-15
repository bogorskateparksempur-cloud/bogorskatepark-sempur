# BCM Phase status — v0.7.9

## Delivered

- Retained the v0.7.8 fail-closed cashier-session close guard.
- Fixed the cross-tab race between checking local offline intents and closing a cashier session.
- Added an IndexedDB v2 `session-guards` store. Offline intent writes and close reservations now share a read/write transaction scope.
- New offline intents are rejected after a close reservation is committed. Existing intents for the exact session block the reservation.
- A failed close RPC releases the local reservation only after the server is positively confirmed to still show the session as open. Ambiguous server state retains the reservation.
- No SQL migration changed; brand/store allocation remains 85%/15%.

## Verification

- `npm test`: 75 passed, 0 failed.
- Source regression test covers transaction scope and reservation-before-close ordering.
- Typecheck/build not verified because project dependencies are not installed in this runtime.
- Real multi-tab IndexedDB browser test, PostgreSQL migration replay, four-role RLS, concurrent payment RPC, financial reconciliation, backup/restore, deployed browser, and physical device acceptance remain unexecuted.

## Acceptance status

**Phase 8 local concurrency hardening checkpoint only. Not production accepted.**
