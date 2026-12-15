# BCM Phase status — v0.7.13

Date: 2026-12-14

## Latest change

Phase 8 payment idempotency payload binding is implemented in migration 021. Matching retries now replay the original payment only when all material request fields match; mismatched reuse is rejected. Matching retries can be resolved after the original sale/session advances, while cashier replay remains scoped to the original sale owner.

## Migration inventory

- 21 ordered migrations: 001–021.
- 20 SQL smoke scripts.
- Migrations 019–021 respectively enforce per-payment provider reference uniqueness, cross-table provider reference uniqueness, and full payment idempotency payload binding.
- These migrations are additive. Migration 021 replaces the payment RPC implementation; it does not rewrite historical rows.

## Acceptance status

| Gate | Status |
|---|---|
| Node automated suite | PASS — 83 passed, 0 failed, 0 skipped |
| Migration bundle static verification | PASS — 21 ordered migrations, 20 SQL smoke scripts |
| Shell syntax | PASS — `bash -n scripts/*.sh` |
| Python syntax | PASS — `python3 -m py_compile scripts/*.py` |
| TypeScript | BLOCKED — dependency installation required |
| Production build | BLOCKED — dependency installation required |
| Clean PostgreSQL replay 001–021 | NOT RUN — PostgreSQL/Supabase CLI unavailable |
| Four-role RLS | NOT RUN — requires isolated staging identities |
| Payment idempotency/concurrency on PostgreSQL | NOT RUN — requires disposable staging fixtures |
| Financial reconciliation | NOT RUN — requires disposable staging database |
| Backup and independent restore | NOT RUN — requires isolated source/target databases |
| Browser/device acceptance | NOT RUN — requires deployed staging and cashier device |

No production readiness claim is made. Do not connect this checkpoint to live store operations until all mandatory gates pass.
