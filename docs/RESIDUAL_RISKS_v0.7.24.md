# BCM v0.7.24 — Residual risks and open decisions

Carried over from v0.7.23 where unchanged; status updated where this release or the live-project comparison changed it.
Items marked **owner** need a decision or an action on an account only the owner controls.

| # | Risk | Status in v0.7.24 | Decides / next step |
| --- | --- | --- | --- |
| R1 | Two terminals selling the last unit leave an operational dead end (drafts do not reserve stock) | **Open**, pinned by `tests/integration/idempotency-concurrency.test.mjs` | **owner** — soft reservation, owner void flow, or both (new migration + staging test) |
| R2 | Non-cash sales are final only after the owner reconciles them | Open (intended control) | **owner** — procedure |
| R3 | Management "Penjualan" read unpaginated `product_prices` | **Closed** — paginated with a unique tie-break order and guarded by a static test | — |
| R4 | Realtime is inert (no table published) | Open by design; polling 10 s / 60 s. Design in the audit §8 | **owner** — only if push updates are wanted |
| R5 | POS has no returns/cancellation screen | Open | **owner** |
| R6 | Migration state of the hosted project | **Changed:** 026–030 are in the live ledger (applied by another session; 026–028 have `statements NULL`). 031 is not applied and is a no-op there | **owner** — apply future migrations through a reviewed PR and `supabase db push` |
| R7 | Supabase settings | Leaked-password protection disabled (dashboard); 54 authenticated-executable SECURITY DEFINER RPCs authorize inside their bodies (audit §5); `brand_sku_prefix_registry` has RLS without policy (INFO, by design); PostgREST `max_rows` not visible from code | **owner** |
| R8 | PostgreSQL 17 locally, hosted Auth/Realtime/PostgREST, devices, printer | Not verified. CI jobs `integration` and `integration-hosted-defaults` run on `postgres:17`; an attempt to start an embedded PostgreSQL 17 in this workspace was stopped by a safety check and was not retried | CI must be green on GitHub |
| R9 | Repository hygiene | Both repositories exist and are public; the POS CI job checks out Core. Change the contract only through a Core migration that raises `schema_revision`, with the POS floor and its integration tests in the same release | **owner** — visibility |
| R10 | Locked business rules | Unchanged (85:15, 30 days, internal-only users) | — |
| R11 | **Privilege drift**: the live project was hardened by hand beyond the ledger | Closed in the repository by migrations 029–031 (signature-compared). Structure, RLS policies, triggers and function bodies of the live `public` schema were also compared with the replay: **no drift** (482 objects identical). Any future manual change to the live project reintroduces drift; re-run `scripts/compare-schema-signature.mjs` before and after each migration | **owner** — change the database only through migrations |
| R12 | Planner advisories: 14 `auth_rls_initplan`, 14 overlapping permissive policies, 116 unindexed foreign keys, 7 unused indexes | Evaluated, **not applied** (business tables are empty, so no measurement is meaningful; policy rewrites change security behaviour) | Re-run advisors after 2–4 weeks of real data; propose a separate migration |
| R13 | Lint | **Not configured** in CORE or POS | Add a minimal ESLint when a build/CI change is approved |
| R14 | BI KPIs (inventory turnover, DIO, sell-through, stock cover, GMROI, aging, shrinkage) | **Not implemented** (P2); no invented numbers | **owner** — cost basis decision |
| R15 | Dark premium black UI | **Not started** (P3); current themes are light | After P0–P2 |
| R16 | Android APK / Windows installer / Netlify for both apps | **Not configured / not verified**; no build was run (owner instruction) | P4, after permission to build |
| R17 | `service_role` has no DML grants on live `public` relations | Observation only, not changed | **owner** |
| R18 | One stale open cashier session and a `staff` user without `sales.operate` in the live project | Observation only, not changed | **owner** — in-app actions |

No production database or deployment was modified, and no write was made to any Supabase project.
