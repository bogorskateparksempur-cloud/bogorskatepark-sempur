# Phase 7 — Offline cashier-session close guard (v0.7.8)

## Defect addressed

Offline sale intents live in browser IndexedDB and are not visible to PostgreSQL until synchronized. The server-side `close_cashier_session` guard can reject server-known pending payments, but it cannot detect an unsubmitted local intent. A cashier could therefore close the session while offline drafts still referenced that session; later synchronization would fail because the referenced session was no longer open.

## Change

- Immediately before the close-session RPC, the UI re-reads IndexedDB rather than trusting possibly stale React state.
- It filters intents by the exact active `cashierSession.id`.
- If any pending or conflict intent remains, closure is blocked with a clear instruction to synchronize or consciously resolve/discard the local queue.
- If IndexedDB cannot be read, the close operation fails closed; it does not proceed without checking.
- The POS hint now explains both server-pending sales and local offline intents as close blockers.
- No SQL migration or server-side transaction/accounting logic was changed.

## Verification

- `npm test`: 75 passed, 0 failed. The added regression test verifies that the IndexedDB check and session-specific pending-queue guard execute before the close-session RPC.
- This is a source-contract regression test, not a browser/IndexedDB integration test.
- Dependency installation and full Vite build remain unverified in this environment because registry access previously failed with `EAI_AGAIN`.
- PostgreSQL migration replay, RLS, concurrent payment, financial reconciliation, backup/restore, deployed browser and physical POS acceptance remain unexecuted.

## Invariants

- Brand/store allocation remains 85%/15%.
- No migration changed.
- No database, staging project, production system, payment provider, or live business data was accessed or modified.
- This is a development hotfix checkpoint, not production acceptance.
