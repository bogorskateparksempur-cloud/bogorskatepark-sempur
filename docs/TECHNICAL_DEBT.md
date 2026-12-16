# BCM Technical Debt and Open Risks — corrected scope

## Production release blockers

| ID | Priority | Item | Evidence / required action |
|---|---|---|---|
| TD-01 | Critical | Migrations 001–026 not replay-tested | Replay the full chain on disposable PostgreSQL/Supabase staging; verify migration ledger and migration 026 duplicate-active-outlet preflight. |
| TD-02 | High | Real dependency-backed build/typecheck unverified | Neither app includes a lockfile. Generate genuine lockfiles in a network-enabled controlled environment; prove clean `npm ci`, real typecheck, and production build for both apps. |
| TD-03 | High | Live RLS/RPC/security acceptance not run | Execute SQL smoke tests, internal-role matrix, cross-organization denial, Storage policies, payment/provider concurrency and financial reconciliation in staging. |
| TD-04 | High | Production operational acceptance absent | Verify Auth, Netlify staging, cashier devices, printer, Realtime/polling, backup/restore and rollback before release. |
| TD-05 | High | Finance/accounting policy sign-off pending | Accountant must validate chart of accounts, tax treatment, journal treatment, settlement rules and report definitions before production use. |

## Medium-priority debt

| ID | Priority | Item | Evidence / required action |
|---|---|---|---|
| TD-06 | Medium | Standalone POS offline recovery differs from Core embedded POS queue | POS has one guarded localStorage pending attempt and disables checkout offline; Core workspace has an IndexedDB draft-intent queue. Decide whether to unify UX/SDK without allowing offline payment or stock posting. |
| TD-07 | Medium | Brand settlement account management UI is incomplete | Settlement account data exists in Core; finish internal finance workflow only after permission, verification, and evidence requirements are approved. This is an internal BCM workflow, not a Brand-owner portal. |
| TD-08 | Medium | Physical printer compatibility unverified | Test supported ESC/POS hardware, paper width, encoding, cut/feed, LAN bridge and browser fallback on actual devices. |
| TD-09 | Medium | Camera barcode scanning absent | Current scanning is keyboard-wedge/barcode input; camera scanning is not present in source. |
| TD-10 | Medium | AI/forecasting layer absent | No grounded AI assistant or forecast pipeline found. Design only after data quality, internal permissions and read-only query contracts are ready. |
| TD-11 | Medium | Real-time transport acceptance outstanding | POS uses Realtime acceleration with polling fallback; verify publication configuration, freshness indicators, reconnect and duplicate event behavior against staging. |

## Lower-priority / design debt

- No dedicated microservice architecture; current modular monolith + separate POS client over one Core database is appropriate until measured scaling pressure justifies separation.
- SQL static auditor leaves 10 DO blocks for manual review.
- POS has no automated browser E2E suite in the supplied archive; Core browser smoke tooling exists but was not executed.
- Some historical reports describe earlier migration counts and earlier release states. Historical reports are retained as history; current release documents are authoritative.

## Explicitly not debt / out of scope

- Brand-owner login, Brand-owner portal, external Brand-owner access to internal transactions/reports, and Brand-scoped external RLS are **not required**. Individual Brand owners are not BCM application users. `brand_owners` is internal Brand contact/master data. The database role `owner` refers to the BCM organization's authorized internal owner-level user, not each Brand owner.
