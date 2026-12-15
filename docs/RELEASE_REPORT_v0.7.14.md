# BCM Management System — v0.7.14 implementation report

## Purpose

Harden BCM so an independently built cashier application can interoperate with the same backend without schema drift, unreadable responses, silent duplicate writes, or accidental financial side effects.

## Main findings corrected

1. No explicit versioned POS client/backend contract existed. Added `get_pos_integration_contract` and a TypeScript adapter that fails closed on schema/capability/business-rule mismatch.
2. POS draft idempotency replay validated the client transaction/session but did not compare the original SKU/quantity/discount payload. Migration 024 now binds the idempotency key to that payload.
3. Cross-table provider-reference triggers only fired on INSERT. Migration 023 extends both payment and reconciliation guards to UPDATE.
4. A paid sale's finalization RPC already posted stock and journal atomically, but the frontend called journal posting again. Removed the duplicate RPC.
5. A lost finalization response could not be safely replayed by the original cashier after session closure. Migration 024 permits read-only confirmation of the already-paid result for the original cashier while still requiring an open session for new finalization.
6. Offline IndexedDB records were trusted by TypeScript casts and could be overwritten with a different payload under the same local ID. Queue v3 migrates existing records without clearing them, validates before use, rejects immutable-payload changes, broadcasts queue changes between same-origin tabs, and supports operator-visible JSON export/restore for pending drafts, including raw export of unreadable records for recovery.
7. Offline sync was manual only. It now attempts sync at startup and on reconnection, preserves exact idempotency keys after ambiguous outcomes, and distinguishes accepted server drafts from local cleanup failures.

## Files changed

- `package.json`
- `README.md`
- `src/lib/posIntegration.ts` (new)
- `src/features/sales/SalesWorkspace.tsx`
- `src/features/pos/offlineQueue.ts`
- `supabase/migrations/202612140022_pos_integration_contract.sql` (new)
- `supabase/migrations/202612140023_phase8_provider_reference_update_guard.sql` (new)
- `supabase/migrations/202612140024_phase8_pos_draft_payload_binding.sql` (new)
- `supabase/tests/pos_integration_contract_smoke.sql` (new)
- `supabase/tests/phase8_provider_reference_update_guard_smoke.sql` (new)
- `supabase/tests/phase8_pos_draft_payload_binding_smoke.sql` (new)
- `scripts/verify-migration-bundle.mjs`
- `scripts/run-staging-acceptance.mjs`
- `tests/pos-integration-contract.test.mjs` (new)
- `tests/phase0-4-final-audit.test.mjs`
- `tests/phase7-pos.test.mjs`
- `tests/phase7-pos-security.test.mjs`
- `tests/source-contract.test.mjs`
- `tests/staging-runner.test.mjs`
- `tests/staging-qa-tooling.test.mjs`
- `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md` (new)
- `docs/PHASE_STATUS_v0.7.14.md` (new)
- `docs/RELEASE_REPORT_v0.7.14.md` (new)

## Verification

- `npm test`: 90 passed, 0 failed, 0 skipped.
- `npm run verify:migrations`: 24 ordered migrations and 23 SQL smoke files inventoried.
- Final complete ZIP was extracted into a clean verification directory; `npm test` again passed 90/90 and `npm run verify:migrations` passed from the extracted archive.
- `bash -n scripts/*.sh`: passed.
- `python3 -m py_compile scripts/*.py`: passed.
- Standalone strict TypeScript check for `src/lib/posIntegration.ts` and `src/features/pos/offlineQueue.ts`: passed.
- Full typecheck/build: blocked by missing project dependencies.
- Package lock generation: blocked by registry DNS `EAI_AGAIN`; no fabricated lockfile included.
- PostgreSQL, RLS, concurrency, backup/restore, browser and physical device tests: not run.

## Important integration instruction

The cashier clone must use the same Supabase project/database to share BCM live state. It must call the authenticated contract handshake first and use the canonical RPC contract. A separate backend requires a separate trusted integration service. See `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md`.

## Financial invariants

Brand 85% / Store 15% remains unchanged. No historical sale, payment, journal or settlement record is recalculated or rewritten.

## Release status

Development checkpoint only. Not production-ready and not a substitute for live staging acceptance.
