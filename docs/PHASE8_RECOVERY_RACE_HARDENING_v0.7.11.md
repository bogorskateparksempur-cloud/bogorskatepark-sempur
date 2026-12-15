# BCM v0.7.11 — Offline cashier close race hardening

Date: 2026-12-14

## Scope

This is a narrow continuation checkpoint based on v0.7.10. It is **not** final production acceptance.

## High-risk defect found and corrected

The v0.7.10 recovery path removed any local `closing` guard whenever a later tab observed the server session as `open`. An `open` server status alone does not prove that the reservation is abandoned: another tab may have acquired the guard and still be waiting for the close-session RPC. A second tab loading the workspace could therefore remove a live guard and permit a new offline draft to be queued while session closure was in flight.

`src/features/pos/offlineQueue.ts` now requires both:
- the server status to be positively confirmed as `open`; and
- the local `closing` guard to be at least five minutes old.

Missing, invalid, or recent timestamps fail closed. A `closed` guard is never removed by this recovery path. The threshold is deliberately conservative and does not change server-side close semantics.

## Business invariants

- Brand allocation remains 85%.
- Store allocation remains 15%.
- No financial migration or historical transaction was modified.
- No payment, inventory, settlement, or journal logic was changed.

## Verification performed in this environment

| Check | Result |
|---|---|
| ZIP integrity (`ZipFile.testzip`) | PASS |
| `npm test` | PASS — 76 passed, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 18 ordered migrations, 17 SQL smoke inventory |
| `bash -n scripts/*.sh` | PASS |
| `python3 -m py_compile scripts/*.py` | Command returned 0; Python startup emitted an environment spreadsheet warmup traceback, so treat this as a tooling warning rather than strong validation |
| `npm run typecheck` | BLOCKED — dependencies are absent; React, React DOM, Supabase JS and JSX types cannot be resolved |
| `npm run build` | BLOCKED — same missing dependencies |
| `npm install --ignore-scripts --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000` | BLOCKED — npm registry DNS/network error (`EAI_AGAIN`) |
| PostgreSQL/Supabase migration replay | NOT RUN — `psql`, `pg_dump`, `pg_restore`, Supabase CLI and Docker are unavailable |
| Four-role RLS acceptance | NOT RUN — requires disposable staging DB and separate authenticated identities |
| Real DB concurrency/idempotency | NOT RUN — requires PostgreSQL staging |
| Financial reconciliation | NOT RUN — requires PostgreSQL staging fixtures |
| Backup/restore drill | NOT RUN — requires PostgreSQL tools and distinct staging targets |
| Deployed browser/device acceptance | NOT RUN — no staging URL or cashier device supplied |

## Modified files

- `src/features/pos/offlineQueue.ts`
- `tests/phase7-pos.test.mjs`
- `tests/phase0-4-final-audit.test.mjs`
- `package.json`
- `docs/PHASE8_RECOVERY_RACE_HARDENING_v0.7.11.md`

## Acceptance status

This checkpoint improves the local multi-tab recovery safety condition. It does not prove browser IndexedDB crash/reload behavior or database-level concurrency. Mandatory Phase 8 and production acceptance gates remain open. Do not deploy this artifact as production-ready until the blocked staging, database, security, financial, backup/restore, and browser/device gates have passed.
