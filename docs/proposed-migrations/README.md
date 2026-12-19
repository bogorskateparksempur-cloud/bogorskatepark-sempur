# Proposed migrations — NOT part of the migration chain

These remaining SQL files are **drafts written during the v0.7.17 forensic audit**. They are deliberately kept
outside `supabase/migrations/` because no PostgreSQL engine was available to replay or execute them.
P2 (trigger-function privilege hygiene) has since been promoted as migration 025 and is archived under
`docs/promoted-migrations/`; do not apply that archived draft separately. P1 and P3 remain **UNVERIFIED**.

| ID | Finding | Severity | Touches money path? | Draft |
|----|---------|----------|---------------------|-------|
| P1 | `finalize_paid_sale` iterates lines without `ORDER BY` while taking per-SKU advisory locks → two concurrent checkouts with the same SKUs in opposite order can deadlock (40P01). Fail-safe (one transaction aborts) but a paid sale needs a retry. | LOW–MEDIUM | Yes (function body identical except `ORDER BY variant_id, id`; enforced by test) | `P1_finalize_paid_sale_deterministic_lock_order.sql` |
| P2 | Four SECURITY DEFINER trigger functions lack explicit REVOKE. | PROMOTED in migration 025 | No; verify sign-up/session trigger behavior on staging | `docs/promoted-migrations/P2_trigger_function_privilege_hygiene.PROMOTED.sql` |
| P3 | `accounting_profit_loss` has no period dimension, so P&L cannot be filtered by month. Additive view only. | MEDIUM (functional gap) | No (new view, no existing object changed) | `P3_accounting_profit_loss_by_period.sql` |

## How to promote a proposal

1. Replay migrations 001–026 on a **disposable** PostgreSQL/Supabase project (`npm run db:replay:local`), then run
   the full SQL smoke suite (`npm run test:staging`) to establish a green baseline.
2. For remaining proposals, allocate the next ordered migration number after review and staging replay on that disposable database.
3. Keep the 26-migration inventory, staging runner and source tests in sync when a proposal is promoted.
   The POS contract currently requires schema revision 25.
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
