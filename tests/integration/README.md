# BCM CORE <-> POS integration tests

These tests run the **real database** (every migration replayed on a throw-away PostgreSQL database) and drive it the way
the two apps do: as the non-privileged `authenticated` role with a JWT identity, one transaction per request, with the same
statement/lock timeouts and the same RLS and grants that Supabase applies. They prove that what BCM Management (CORE) changes
reaches the cashier (POS), and that what the cashier does lands in CORE exactly once.

## Run

```bash
# needs a DISPOSABLE PostgreSQL server (it creates and drops databases named bcm_it_*)
BCM_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:integration
```

* The runner refuses hosted Supabase hosts and anything that is not localhost unless the host is listed in `BCM_TEST_ALLOW_HOSTS`.
* Each test file creates its own database (about 0.4 s to replay all migrations), so files are independent.
* `npm test` does not include this folder; CI runs it as a separate job against `postgres:17`, the major version of hosted Supabase.
* The test database runs in **UTC** like hosted Supabase (a local cluster would otherwise inherit the machine's zone and hide date bugs).
* `BCM_TEST_DEFAULT_PRIVILEGES` selects the default privileges the database starts with: `legacy` (default; the old Supabase behaviour, every
  new public object is granted to `anon`/`authenticated`/`service_role`) or `hosted` (what the BCM hosted project applies today: nothing is granted
  automatically, so only the `GRANT` statements written in the migrations count). CI runs the suite in both modes; run
  `BCM_TEST_DEFAULT_PRIVILEGES=hosted npm run test:integration` to reproduce the hosted case locally.
* `supabase/local-shim/00_supabase_compat.sql` is a test-only stand-in for the parts of Supabase that migrations rely on
  (roles, `auth.uid()`, `storage.objects`, the migration ledger). It refuses to run if it detects a real Supabase install.

## What is proven

| File | Question it answers |
| --- | --- |
| `00-harness.test.mjs` | The kit itself: migrations replay, roles/grants/RLS behave as in Supabase, the PostgREST client double truncates at `max_rows` like the API, timezone is UTC. |
| `01-invariants.test.mjs` | The books checker (`helpers/invariants.mjs`) really detects double deduction, missing journals, underpayment, a broken 85:15 split, oversold lots. A checker that never fails proves nothing. |
| `core-to-pos.test.mjs` | CORE -> POS: new products, approved/scheduled price changes, deactivation, brand contract termination and stock authority are what the cashier reads and what the server enforces at sale time. |
| `pos-to-core.test.mjs` | POS -> CORE: a cash sale leaves one sale, one payment, one stock deduction, one balanced journal and the 85:15 split; role visibility; shift rules; the QRIS flow across both apps; abandoned drafts; terminals cannot write facts directly. |
| `idempotency-concurrency.test.mjs` | Retries and races: replay of draft/payment/finalize, payload binding, 8-12 simultaneous requests, two terminals selling in parallel, the last-unit race (**known limitation R1**, pinned). |
| `server-authority.test.mjs` | A terminal with a stale price: what the server does when it does not check, and the facts a terminal can read to check. |
| `operational-summary.test.mjs` | `get_pos_operational_sales_summary` (contract revision 26): figures, reconciled QRIS, split tender, Jakarta day boundaries, visibility, cross-organization isolation. |

Every scenario file ends with `ledgerViolations(db)`: journals balanced, each paid sale has exactly one posted journal equal to
its amount, unpaid/cancelled sales have no journal or stock movement, verified payments equal the amount due, stock deducted
equals quantity sold, no negative lots, sellable balance equals the ledger, 85:15 and the line sum equal the amount due,
the internal allocation sums to the store share, and no transaction number / client id / idempotency key is duplicated.

## What is NOT proven here

* The real Supabase project: PostgREST `max_rows` setting, Realtime publications, Auth settings (leaked-password protection),
  network behaviour, pooler limits. `helpers/postgrest.mjs` emulates PostgREST request semantics (role, JWT claims, `max_rows`,
  error shapes); it is not PostgREST.
* Browsers and physical cashier devices (printing, camera, offline storage).
* Backup/restore and the deployment platform (Netlify).

Run `npm run test:staging` and the other `:staging` scripts against your own staging project for those.

## Known limitation pinned by a test (R1)

Drafts do not reserve stock. If two sales for the last unit are paid before either is finalized, stock never goes negative and
exactly one sale completes, but the other keeps its recorded payment, cannot be cancelled and blocks closing that cashier's shift
until stock is made available again. `idempotency-concurrency.test.mjs` pins today's behaviour so that a future fix (stock
reservation at draft time or a void flow for paid-but-unfinalized sales) must update the test consciously.

## Using the kit from the POS repository

`helpers/index.mjs` is the public surface. The POS repository points `BCM_CORE_REPO_PATH` at a checkout of CORE (pinned to a
tested ref in its CI), imports `createTestDatabase`, `seedStore`, `posCalls`, ... and runs the real POS modules against the same
database through `createPostgrestClient(session)`, which exposes the supabase-js surface the POS uses (`from().select()...`, `rpc()`).

## Adding a scenario

1. `const db = await createTestDatabase(); const store = await seedStore(db);` in `before`, `await db.dispose()` in `after`.
2. Act through `db.as(user)` (sessions) or `db.client(user)` (PostgREST-like client); use the superuser `db.sql()` only to arrange or inspect.
3. Finish with `ledgerViolations(db)`.
4. If you mutate books on purpose, do it in `01-invariants.test.mjs` style (`session_replication_role = replica`) and make sure the checker catches it.
