# BCM v0.7.23 Forensic Change Audit

Indonesian full report: `docs/AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md` (same text in the Core and POS repositories).

## Inputs and scope

`BCM_CORE_DEPLOY_CANDIDATE_v0.7.22_2026-12-16.zip`, `BCM_POS_DEPLOY_CANDIDATE_v0.18.1_2026-12-16.zip` and the owner's
architecture correction ("application cloning architecture"): two separate applications, bidirectional synchronization by
domain authority, one source of truth per domain. The task was to audit rather than assume that the cloning works, classify
what is live, structural, mocked, unsynchronized, conflicting or broken, then fix and prove it with integration tests.

## What the cloning actually is

BCM CORE owns the Supabase schema. BCM POS is a separate front end over the **same** database: it reads Core read models
through PostgREST (RLS applies) and writes only through idempotent RPCs under the versioned contract `bcm.pos` v1 (checked at
start-up). There is no replication or sync daemon, so a sync loop cannot exist; freshness is polling. No mocks were found in
production code.

## Findings and what was done

| # | Finding | Severity | Resolution |
| --- | --- | --- | --- |
| F1 | POS collected its own screen total; a price change between catalogue load and payment left a stuck partial payment (rise) or a refused payment (fall) | High | POS reads the draft back and collects the server `amount_due`; a difference is shown before any payment is recorded. Proven at provider level in Core and end to end in POS |
| F2 | POS rebuilt the day summary from table reads; an owner-reconciled QRIS/transfer sale (row stays `unknown`) raised a false "totals do not match" alert | Medium-high | Migration 028: `get_pos_operational_sales_summary` computed by Core; contract revision 26 |
| F3 | Unpaginated reads and "short page = last page" lost rows at PostgREST `max_rows` (1000); the v0.18.1 read demonstrably lost the price of 153 of 1,153 variants | Medium-high | View `variant_active_prices` published in the contract; count-verified pagination in POS |
| F4 | Realtime subscriptions are inert (no `supabase_realtime` publication) | Low | Documented; polling is the mechanism (R4) |
| F5 | POS tests were source-text checks only | Medium | 70 POS integration tests + 61 Core integration tests on a real schema |
| F6 | Duplicated Jakarta business-day logic in POS | Low | Removed; the server owns the day |
| F7 | `server_release` hard-coded to 0.7.18 | Low | Set by migration 028; test keeps it from claiming a newer release than the package |
| F8 | POS has no returns/cancellation screen | Medium | Documented (R5) |
| F9 | Three stale SQL smoke assertions; staging runner reported all migrations unapplied for dashboard-applied ledgers | Low | Fixed with mutation checks; the ledger is matched by version or name |
| R1 | A draft does not reserve stock; two terminals selling the last unit leave an operational dead end | Medium | Pinned by a test, not fixed; options in `docs/RESIDUAL_RISKS_v0.7.23.md` |

Also fixed in POS: the production build did not compile (`erasableSyntaxOnly` unsupported by the pinned TypeScript; an
`onClick` typing error) and the handshake ignored `minimum_client_contract_version`.

## Verification

See `docs/TEST_EXECUTION_v0.7.23.md`. Not verified: hosted Supabase, PostgreSQL 17 locally, devices, printer, Netlify.

## Remaining blockers

Migrations 026–028 are not applied to staging; no hosted-project acceptance; R1 and R2 need owner decisions. Do not call
this production-ready.
