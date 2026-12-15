# BCM Phase status — v0.7.15

Date: 2026-12-14  
Status: development checkpoint; **not production-ready**.

## Source inspected

Base archive: `BCM-Management-System-v0.7.14-POS-INTEGRATION-HARDENED.zip`.

The extracted project contains the React/TypeScript application, Supabase migrations, SQL smoke scripts, Node source-contract tests, and staging/backup/browser tooling. The working tree was modified in place; no project rebuild/recreation was performed.

## New implementation

- Added `src/lib/posIntegration.ts`, a typed, fail-closed RPC boundary for the cashier app. It validates the authenticated backend handshake, protocol version, schema floor, required RPCs/capabilities, retry rules, and immutable 85:15 business allocation.
- Added migration 022 for authenticated POS contract metadata. It advertises schema revision 22 until the full set of changes is present, so a client requiring revision 24 rejects a partially migrated backend.
- Added migration 023 to enforce cross-table provider-reference guards on both INSERT and UPDATE in both payment/reconciliation tables.
- Added migration 024 to bind draft idempotency keys to normalized SKU, quantity, discount and approval payloads; exact retries can be replayed after session closure, while mismatched payloads are rejected.
- Updated `finalize_paid_sale` so an originating cashier can confirm an already-paid sale after a lost response/session closure; new finalizations still require an open session. Stock posting and balanced journal posting remain in the same database transaction.
- Removed the duplicate client-side `post_paid_sale_journal` call after `finalize_paid_sale`; finalization already posts the journal atomically. This prevents a committed checkout from being displayed as failed merely because a redundant second RPC is denied or times out.
- Updated POS UI to use the shared RPC adapter and require a contract handshake before POS data/write operations.
- Upgraded IndexedDB offline queue to schema v3, preserving existing rows during migration, validating records before use, rejecting same-ID payload overwrites, enforcing local idempotency identity uniqueness, notifying same-origin tabs through BroadcastChannel, and providing operator-visible JSON export/restore for pending drafts; raw export preserves records even when the current client cannot parse them.
- Offline drafts now auto-attempt synchronization on startup/reconnection; ambiguous/malformed responses retain the exact same key and payload for replay. The queue remains draft-only; it never posts payment, stock or journal effects offline.
- Added `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md` for the separately cloned cashier app.
- Updated migration inventory and staging acceptance from 21 to 24 migrations.

## Local verification actually executed

| Command | Result |
|---|---|
| `npm test` | PASS — 90 tests, 0 failed, 0 skipped |
| `npm run verify:migrations` | PASS — 24 ordered migrations, 23 SQL smoke files inventoried |
| Final ZIP integrity + extracted-archive rerun | PASS — archive opens; 90 tests and migration inventory pass from extracted ZIP |
| `bash -n scripts/*.sh` | PASS |
| `python3 -m py_compile scripts/*.py` | PASS |
| `tsc --noEmit --strict ... src/lib/posIntegration.ts src/features/pos/offlineQueue.ts` | PASS — changed standalone TypeScript modules |
| `npm run typecheck` | BLOCKED — React, Supabase and UI dependencies are not installed |
| `npm run build` | BLOCKED — same dependency condition |
| `npm install --package-lock-only ...` | BLOCKED — DNS `EAI_AGAIN` reaching registry.npmjs.org; no lockfile was fabricated |

The 90 Node tests are mostly source-contract/structural tests. They are not proof of live PostgreSQL behavior.

## External acceptance still blocked

- PostgreSQL/Supabase clean replay of migrations 001–024 and execution of all SQL smoke scripts.
- Actual insert/update race tests for provider references.
- Real concurrent checkout/payment/idempotency tests and database-state verification.
- Four-role RLS tests with isolated authenticated Owner, Admin, Supervisor and Cashier identities.
- Financial reconciliation fixtures, refunds/returns/exchanges, payroll, consignment and settlement acceptance.
- Backup plus independent restore.
- Deployed browser tests and physical cashier-device/scanner/printer acceptance.
- Full dependency-based TypeScript check and production build.
- Separate cashier-clone end-to-end acceptance against a disposable shared BCM staging project.

## Integration boundary for the cloned cashier application

A clone can share live data only if it authenticates to the same Supabase project/database and follows `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md`. A separate Supabase project does not automatically synchronize. It requires a trusted server-to-server integration design. Browser apps must use only the public anon/publishable key and authenticated RPCs; never embed a service-role key.

IndexedDB is local to a browser origin/device and is not shared across clones or devices. BCM now provides JSON export/restore for pending draft intents, but the cloned app must implement its own durable offline draft queue and preserve idempotency keys through retries. Browser storage can still be cleared by the operating system/user; operators should export pending drafts to a secure location when required.

## Business rule preservation

Brand 85% / Store 15% remains unchanged. No historical financial rows or settlements are recalculated or rewritten by these migrations.

## Release decision

v0.7.15 is a source-level integration-hardening checkpoint. It is **not accepted for production** until the external acceptance gates above pass with recorded staging evidence.


## v0.7.15 authentication resilience addendum

- Session bootstrap, password login, and user-profile role verification now have 12-second timeouts.
- Auth-state listener lifecycle is cleaned up; temporary database verification failures are not mislabeled as permission denial.
- Login UI explains missing Vite Supabase build variables and supports retry.
- Local Node contract suite: 95/95 PASS. Migration inventory: 24 ordered migrations and 23 SQL smoke tests PASS.
- Full TypeScript build/typecheck and live Supabase/Netlify verification remain BLOCKED / NOT VERIFIED in this environment because dependencies and external project credentials are unavailable.
