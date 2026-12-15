# BCM — Phase 0 Risk Register

This register is maintained with `PHASE0_ARCHITECTURE_BLUEPRINT.md`. Severity is based on business/data impact, not implementation effort.

| ID | Risk | Severity | Current state | Required closure evidence |
|---|---|---|---|---|
| R-01 | First-owner provisioning depends on trusted bootstrap | High | Documented in Phase 1 audit; runtime not tested | Disposable-project bootstrap and access-denial tests |
| R-02 | SQL migrations have not been executed on PostgreSQL | Critical | Open | Clean migration replay and SQL smoke tests |
| R-03 | Organization isolation may fail in untested RLS paths | Critical | Open | Cross-org tests for all tables and RPCs |
| R-04 | Receiving/inventory/stocktake workflows are not implemented | High | Open | Full receiving-to-ledger-to-stocktake workflow |
| R-05 | Discount and settlement rules not yet enforced by sales engine | Critical | Open | Server-side calculation tests and approval evidence |
| R-06 | Provider timeouts may create ambiguous payment states | Critical | Open | Unknown state and provider reconciliation tests |
| R-07 | Tax/legal/accounting details remain unresolved | High | Open | Written accountant/tax-professional decisions |
| R-08 | Offline POS idempotency and stock conflicts not implemented | Critical | Open | Offline/online duplicate and conflict simulation |
| R-09 | Backup and restore have no operational evidence | High | Open | Restore drill and documented RPO/RTO |
| R-10 | Three requested reference files unavailable | Medium | Open | Inspect exact files before claiming source comparison/migration mapping |
| R-11 | No lockfile; full typecheck/build not verified | High | Open | Reproducible CI install, typecheck, build |
| R-12 | Business rule versioning is not attached to transactions yet | Critical | Open | Rule snapshot tests and immutable historical results |

## Risk handling rule

Critical risks block the affected production workflow. High risks block phase acceptance where they affect the phase's scope. No risk is closed solely because a UI screen exists or a source-contract test passes.
