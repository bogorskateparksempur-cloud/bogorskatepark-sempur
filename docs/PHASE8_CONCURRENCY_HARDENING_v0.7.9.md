# Phase 8 — Offline POS concurrency hardening (v0.7.9)

## Finding

The v0.7.8 close-session check re-read IndexedDB immediately before the close RPC, but the read and the server close were not atomic with local queue writes. A second browser tab could add an offline intent after the check and before the server closed the session.

## Change

- IndexedDB schema upgraded to version 2 with a `session-guards` object store.
- `saveOfflineSaleIntent` and `beginOfflineSessionClose` now use read/write transactions spanning both the sale-intent and session-guard stores.
- The close reservation checks all local intents for the exact session and writes a `closing` guard in the same transaction when no intents remain.
- A queue write that serializes after the reservation sees `closing`/`closed` and is rejected. A queue write that commits first is visible to the close reservation and blocks closure.
- Successful server close finalizes the local guard to `closed`. A failed close RPC releases the `closing` guard only if a follow-up database read positively confirms the server session remains open. If the server state is ambiguous, or local finalization/cleanup fails, the system retains the guard (fail-closed).
- IndexedDB version changes close older connections; a blocked upgrade returns an actionable message.
- No SQL migration, payment lifecycle, inventory ledger, accounting journal, or 85%/15% allocation rule changed.

## Verification scope

- Source regression tests cover shared transaction scope, guard creation/checking, and reservation-before-server-RPC ordering.
- This is not yet a real multi-tab IndexedDB browser test. That remains part of Phase 8 browser acceptance.
- PostgreSQL staging RLS, concurrent payment RPCs, financial reconciliation, backup/restore, and physical POS acceptance remain separate external gates.
