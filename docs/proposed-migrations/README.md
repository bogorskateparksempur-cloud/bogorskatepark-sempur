# Proposed migrations — NOT part of the migration chain

These SQL files are **drafts written during the v0.7.17 forensic audit**. They are deliberately kept
outside `supabase/migrations/` because no PostgreSQL engine was available to replay or execute them.
Shipping unexecuted SQL into the money-critical path (checkout, ledger) would trade a small known risk
for an unknown one. Each draft is labelled **UNVERIFIED**.

| ID | Finding | Severity | Touches money path? | Draft |
|----|---------|----------|---------------------|-------|
| P1 | `finalize_paid_sale` iterates lines without `ORDER BY` while taking per-SKU advisory locks → two concurrent checkouts with the same SKUs in opposite order can deadlock (40P01). Fail-safe (one transaction aborts) but a paid sale needs a retry. | LOW–MEDIUM | Yes (function body identical except `ORDER BY variant_id, id`; enforced by test) | `P1_finalize_paid_sale_deterministic_lock_order.sql` |
| P2 | Four SECURITY DEFINER **trigger** functions lack an explicit REVOKE (not callable via RPC; hygiene/advisor noise only). | INFO | No, but touches the `auth.users` sign-up trigger — verify sign-up on staging first | `P2_trigger_function_privilege_hygiene.sql` |
| P3 | `accounting_profit_loss` has no period dimension, so P&L cannot be filtered by month. Additive view only. | MEDIUM (functional gap) | No (new view, no existing object changed) | `P3_accounting_profit_loss_by_period.sql` |

## How to promote a proposal

1. Replay migrations 001–024 on a **disposable** PostgreSQL/Supabase project (`npm run db:replay:local`), then run
   the full SQL smoke suite (`npm run test:staging`) to establish a green baseline.
2. Apply the draft as `supabase/migrations/202612140025_<name>.sql` on that disposable database.
3. Update every place that hard-codes "24 migrations": `scripts/verify-migration-bundle.mjs`,
   `scripts/run-staging-acceptance.mjs`, and the tests `phase7-pos.test.mjs`, `staging-runner.test.mjs`,
   `staging-qa-tooling.test.mjs`, `phase0-4-final-audit.test.mjs`. Decide deliberately whether the POS contract
   `schema_revision` should advance (it currently requires 24; `docs/BCM_POS_INTEGRATION_CONTRACT_v1.md`).
4. Re-run the full gate: `npm test`, `npm run verify:migrations`, `npm run audit:sql`, the RLS matrix,
   the concurrency harnesses, and the reconciliation read-only report. Take a backup before touching any shared database.

### Proposal-specific verification

* **P1** — run `npm run test:concurrency:staging` plus a new two-session test that finalizes sales
  `[A,B]` and `[B,A]` simultaneously; expect both to finalize with no `40P01`.
* **P2** — create an Auth user and confirm the profile row is created; as owner insert/update a brand and confirm an
  `audit_logs` row; confirm an open-session cash payment is still enforced.
* **P3** — run the reconciliation query in the file header; it must return zero rows.

`tests/proposed-migrations.test.mjs` guarantees (a) P1 differs from the live function **only** by the `ORDER BY`
clause, (b) the drafts stay outside the chain, and (c) they pass the static auditor. It does **not** execute them.
