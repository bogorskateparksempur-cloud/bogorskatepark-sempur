# BCM Next Generation — corrected source audit report

**Audit date:** 2026-12-16  
**Inputs:** `BCM-Core-v0.7.22-SOURCE-2026-12-16.zip` and `BCM-NEXT-GENERATION-SOURCE-BUNDLE-2026-12-16.zip`  
**Source baseline:** BCM Core/Management v0.7.22 and BCM POS v0.18.1  
**Production status:** NOT APPROVED

## Executive result

The bundle contains two separately deployed React/Vite applications backed by one BCM Core/Supabase authority:

- **BCM Management/Core:** internal store administration, catalog, inventory receiving/stocktake, sales monitoring, finance/accounting, Brand settlement, HR and reports.
- **BCM POS:** internal cashier workflow for product lookup, cart, checkout, cashier session, receipt and operational sales summary.
- **BCM Core/Supabase:** canonical business records and server-side transaction/stock/accounting authority.

The two source ZIPs contain the same Core source tree; the next-generation bundle additionally contains the standalone POS and bundle-level reports. ZIP integrity checks passed for both archives. No live GitHub, Netlify or Supabase project was accessed.

## Corrected product and access decision

BCM is for internal BCM staff. Individual Brand owners have no login and no access to internal transactions, stock, reports, accounting or settlement screens. `brand_owners` is a contact/master-data entity. The internal database role `owner` refers to the authorized BCM organization user, not each individual Brand owner.

Earlier source documentation incorrectly treated a Brand-owner portal and Auth-user-to-Brand mapping as a release gap. That is corrected in this package. No Brand-owner portal, invitation, external account or Brand-scoped external access is required.

## Operating model confirmed by product owner

- Staff manually records events requiring human observation: receiving/purchase goods, opening stock, physical stocktake, operating expenses and approved corrections.
- A valid receipt event updates the canonical stock ledger/balance.
- A paid/finalized POS sale updates canonical sale/payment facts and triggers stock consumption and supported accounting postings in Core.
- Brand/BCM allocation remains 85:15 under the current contract rule.
- Daily/weekly/monthly reports are derived from recorded data; staff should not manually re-enter or re-total the same facts.
- Unknown payment, stale synchronization and unapproved corrections remain unresolved; no false success or fabricated zero is allowed.

## Source-level findings and changes in this working package

- Corrected the Brand-owner access documentation and removed the false portal release blocker.
- Reframed Phase 5 as internal BCM RBAC, least privilege and role-matrix acceptance.
- Added an explicit operating model covering manual event capture and automatic downstream processing.
- Added regression tests that distinguish Brand contact records from internal `owner` role and ensure POS does not query Brand-owner/settlement-bank-account records.
- Retained source behavior, migrations, allocation policy and POS/Core architecture; no schema or production behavior was changed in this documentation correction.

## Executed verification

| Check | Result | Scope |
|---|---:|---|
| Core Node source tests | 139 passed / 0 failed | Source-contract/model/static tests after documentation correction |
| POS Node source tests | 55 passed / 0 failed | Source tests after corrected boundary regression test |
| Core offline proxy typecheck | 0 diagnostics | Stubbed external declarations only; not real TypeScript typecheck |
| Core SQL static audit | 0 errors / 0 warnings | 27 migrations, 901 parsed statements, 60/60 tables with RLS; source-level only |
| Migration bundle verifier | PASS | 27 ordered migrations, 25 SQL smoke files present |
| ZIP CRC integrity | PASS | Both uploaded archives |

## Not verified / release blockers

- Genuine package lockfiles and clean `npm ci` for both apps.
- Real dependency-backed TypeScript typecheck and production build.
- PostgreSQL/Supabase replay of migrations 001–026 and execution of SQL smoke tests.
- Internal role RLS/RPC matrix, cross-organization denial, Storage access, payment/provider concurrency and financial reconciliation.
- Live Realtime/polling behavior, browser responsive acceptance, cashier devices and physical printer.
- Backup/restore/rollback and accounting/business sign-off.

## Release decision

The resulting ZIP is a **full source delivery candidate with corrected product scope**, not a production-approved deployment package. Do not apply migrations to production or claim live readiness until all release blockers above have passing evidence. No production data, database, account, GitHub repository or deployment was changed.
