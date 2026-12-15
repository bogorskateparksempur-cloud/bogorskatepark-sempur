# BCM Phase Status — v0.4.7

Date: 14 December 2026

## Status

**Development checkpoint only. Phase 0–4 are NOT accepted for production.**

## Newly completed source work in v0.4.7

- Dashboard cards now read paid sales today, the store share on those paid sales, prepared/approved brand settlement liabilities, and the count of positive inventory variant/outlet balances from Supabase.
- Dashboard query failures are surfaced as an error state; no demo metrics or silent zero fallback is used.
- Reports is an operational read-only UI for paid sales, brand settlements and journal entries. It has period filters and explicit query row caps.
- Settings is an operational UI for immutable, effective-dated settings versions, backed by the existing `create_system_setting_version` RPC. The UI shows locked BCM rule values as read-only reference.
- 30 Node source-contract tests pass.

## Verification completed

- `npm test`: 30 passed, 0 failed.
- TypeScript/TSX transpile syntax scan: 9 source files parsed, 0 syntax diagnostics.
- Source-level comparison performed against owner-provided v0.3 and the latest available v0.4.6 checkpoint.
- All 12 existing SQL migrations retained in original order.

## Verification not completed

- `npm install` timed out in this environment; `package-lock.json` is still absent.
- Full `tsc -b` cannot pass because React, React DOM, Supabase JS and Lucide packages/types are not installed. This is an environment/dependency failure, not a clean typecheck.
- Vite production build not verified.
- No migration was executed against PostgreSQL/Supabase; no RLS, role-matrix, concurrency, idempotency, rollback or real-data integration test was run.
- No browser/device E2E, backup/restore drill or accountant review was performed.

## Remaining Phase 0–4 acceptance blockers

1. Customer return/refund/exchange end-to-end lifecycle and owner decisions for financial allocation and exchange price differences.
2. Cashier session lifecycle (opening float, movements, expected/physical close, variance review and approval).
3. Auditable late provider-fee adjustment after a settlement is approved or paid.
4. Verified scheduled H-7/H-3/due-date consignment notification delivery.
5. Database migrations 001–012 executed from empty database, plus RLS and cross-organization isolation tests.
6. Full dependency-backed typecheck/build and E2E; lockfile committed.
7. Backup and restore drill; accountant review; realistic owner acceptance.
8. Complete untruncated master prompt tail and resolve outstanding Phase 0 decisions.

Phase 5–8 remain outside this increment. No production deployment, live payment integration or live store operation is authorized by this checkpoint.
