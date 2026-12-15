# Test Execution Record — v0.7.17

Environment: Node v22.23.5 · npm 10.9.9 · no outbound network · no PostgreSQL · proxy compiler TypeScript 6.0.3 (project pins 5.7.2).
Status vocabulary: **PASS** (executed, passed) · **FAIL** · **BLOCKED** (cannot run in this environment) · **NOT RUN** (runnable elsewhere, not run here) · **N/A** (feature does not exist in the locked model).
No BLOCKED or NOT RUN item has been, or may be, promoted to PASS without execution evidence.

## 1. Gates from the master prompt (§20)

| # | Gate | Status | Evidence / reason |
|---|------|--------|-------------------|
| 1 | Unit tests | **PASS** | `npm test`: 123 tests; 123 pass when a TypeScript compiler is on PATH; 121 pass + 2 skipped (reported NOT RUN) on a machine without one. Baseline: 99/99. |
| 2 | Integration tests | **NOT RUN** | Need a disposable PostgreSQL/Supabase database. |
| 3 | TypeScript typecheck (real) | **BLOCKED** | `typescript`, `@types/react`, `@supabase/supabase-js`, `lucide-react`, `vite` are not installable offline. |
| 3a | Proxy typecheck (stub externals) | **PASS (proxy only)** | v0.7.17: 0 diagnostics. Untouched v0.7.16: 16 (1× TS2367, 15× TS18047). Negative control reproduces both classes. Cannot detect misuse of React/Supabase/Lucide APIs. |
| 4 | ESLint | **NOT RUN** | The repository has no ESLint config or dependency. Not added: versions cannot be verified offline. |
| 5 | Production build | **BLOCKED** | Same as #3. |
| 6 | Migration verification | **PASS** | `npm run verify:migrations`: 24 ordered migrations, 23 SQL smoke scripts, required inventory present. |
| 6a | Static SQL audit | **PASS (source-level)** | `npm run audit:sql`: 0 errors, 4 accepted warnings; 60/60 tables RLS; negative controls prove each rule can fail. |
| 7 | SQL smoke tests | **NOT RUN** | 23 scripts exist in `supabase/tests/`; need a database. |
| 8 | RLS authorization tests | **NOT RUN** | `rls_role_matrix.sql` exists; structural RLS audit passes (6a), behaviour untested. |
| 9 | Authentication tests | **NOT RUN** | No auth integration test exists; source contracts only. |
| 10 | Inventory tests | **NOT RUN** | SQL smoke scripts exist; need a database. |
| 11 | Product tests | **NOT RUN** | `catalog_security_smoke.sql` exists; need a database. |
| 12 | Recipe and costing tests | **N/A** | Feature absent under the consignment model (`OWNER_DECISIONS` D-03). |
| 13 | POS transaction tests | **NOT RUN** | DB-side smoke scripts exist; source contracts pass. |
| 14 | Financial regression tests | **PASS (model) / NOT RUN (DB)** | 85:15 executable spec, constants and balance guards pass; no database reconciliation was possible. |
| 15 | Expense tests | **NOT RUN** | `finance_security_smoke.sql` exists. |
| 16 | Idempotency tests | **NOT RUN** | `npm run test:concurrency:staging` exists; need a database. Static check: every `idempotency_key` column is unique (PASS). |
| 17 | Concurrency tests | **NOT RUN** | Harnesses exist; need a database. Finding F-07 (deadlock) must be exercised there. |
| 18 | Reconciliation tests | **NOT RUN** | `financial_reconciliation_readonly.sql` exists. |
| 19 | Backup and restore tests | **NOT RUN** | `backup-restore-drill.sh` exists; needs a disposable target. |
| 20 | Browser smoke tests | **BLOCKED** | A headless Chromium exists, but the app cannot be built without dependencies. |
| 21 | Responsive UI tests | **BLOCKED** | Same as #20. No visual claim is made. |

## 2. Concrete scenarios requested in §20

| Scenario | Status | Detail |
|----------|--------|--------|
| Inventory: 100 + 50 − 30 − 5 = 115 | **NOT RUN** | Stock is the sum of an immutable `stock_ledger` (`quantity_delta`). Verifying it needs a database; a hand-written model would only test itself, so none was added. |
| Costing: price 30.000, HPP 12.000 → gross profit 18.000 | **N/A** | No HPP/COGS exists for consigned goods. |
| Expense: GP 10.000.000 − Brand OPEX 2.000.000 − Store OPEX 3.000.000 = 5.000.000 | **N/A as written** | BCM books carry no "Brand OPEX"; see `OWNER_DECISIONS` D-02. |
| Revenue sharing with varied amounts and rounding | **PASS (model + constants)** | 20,000 seeded random sales: brand + store = customer amount and store = 15% of original, exactly. Worked examples, 85% discount ceiling, and a documented Rp1 rounding discrepancy (open item #3). |
| POS: success, refund, cancel, retry, duplicate | **NOT RUN** | DB harnesses exist. |
| Stock opname: system, physical, variance, approval, adjustment | **NOT RUN** | `inventory_security_smoke.sql` exists. |
| Concurrent transactions keep stock and balances correct | **NOT RUN** | Harnesses exist. |

## 3. Mutation checks (do the new guards actually fail?)

| Mutation (temporary copy, discarded) | Result |
|--------------------------------------|--------|
| Store percent 15 → 16 in the latest sale-draft function | revenue suite: 1 failure |
| `brand_contracts` CHECK 85 → `>= 80` | revenue suite: 1 failure |
| Client-side `* 0.15` introduced in `SalesWorkspace.tsx` | revenue suite: 1 failure |
| Deliberately bad SQL (no RLS, float, cascade, `using(true)`, anon grant, no `search_path`, view without `security_invoker`, `DROP TABLE`, …) | static auditor: all 12 error-severity rules fire |
| Unused import + TS2367 + TS18047 injected into a copy of `src/` | proxy typecheck exits 1 with all three codes |

## 4. Commands (reproduce)

```bash
npm test                        # 123 tests
npm run verify:migrations
npm run audit:sql
TSC_BIN=/path/to/tsc npm run typecheck:offline   # proxy only
```
