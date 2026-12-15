# Bogor Collective Market — Phase 0 Architecture Blueprint

**Revision:** 0.1.0  
**Date:** 14 December 2026  
**Baseline inspected:** BCM Management System Phase 2 v0.3 source and the locally available v0.3.2 candidate changes.  
**Status:** Architecture baseline drafted; Phase 0 is not accepted until the open items and source-reference audit are closed.

## 1. Source and evidence boundary

Inspected in this workspace:
- React 19 + TypeScript + Vite frontend (`src/App.tsx`, `src/lib/*`, styles).
- Supabase migrations `202612140001` through `202612140004`.
- Existing phase decision, audit, and acceptance documents.
- Source-contract tests and catalog SQL smoke test.

Not available for inspection in this workspace:
- `Sistem_Konsinyasi_FO.xlsx`.
- `traceconsultant1-main(1).zip`.
- `BudskyBot-v21_1_26-R6-OPERATOR-HARDENING.zip`.

No claims about the content of those three references are made. The present blueprint is grounded in the approved business requirements and the BCM source actually inspected. The missing files must be reviewed before any workbook migration mapping or reference-pattern adoption is considered complete.

## 2. Existing implementation audit

### Implemented in source
- React/Vite/TypeScript application shell, email/password Supabase Auth integration, owner-only UI gate, responsive navigation shell.
- Organization/outlet/profile/settings/audit-log foundation tables and initial RLS policies.
- Brand owners, brands, brand contracts, settlement-account table, product master, variants, and effective-dated product prices.
- Atomic product + multi-variant creation RPC, immutable issued SKU identity, append-variant RPC, controlled metadata/status RPCs, and append-only price history.
- Global SKU/barcode uniqueness and permanent SKU-prefix registry hardening.
- Dashboard intentionally withholds unknown operational figures rather than inventing values.

### Incomplete or not yet implemented
- Goods receiving, inspection, rejected/damaged stock, accepted stock ledger, inventory balance projection, returns to brand, consignment expiry reminders, monthly stocktake and owner-approved adjustment.
- Sales transaction lifecycle, discounts and approval evidence, payment lifecycle, idempotency, cancellation/reversal, returns/exchanges.
- Cash/bank/payment provider configuration, provider reconciliation, expenses and approvals, settlement calculation/payment, chart of accounts, journal/ledger, period close.
- Promotional service orders and invoicing.
- Operational dashboards, reports and official documents.
- Separate POS, cashier PIN/session controls, receipts, print queue, offline queue and sync.
- End-to-end integration, load/security testing and recovery drills.

### Current verification boundary
- Existing Node source-contract tests pass 5/5 in this workspace.
- Previous source syntax transpilation passed for the then-current TS/TSX files.
- Full dependency install, TypeScript project typecheck, production build, PostgreSQL migration execution, RLS runtime tests, concurrency tests, and browser/device QA have not been established as passing.
- The v0.3.2 ZIP is a candidate, not a release certification.

## 3. System context and trust boundaries

```mermaid
flowchart LR
  Owner[Owner / Management User] --> MS[Management Web App]
  Cashier[Cashier] --> POS[Separate POS PWA]
  MS --> Auth[Supabase Auth]
  POS --> Auth
  MS --> API[Trusted Domain Services / RPC]
  POS --> API
  API --> DB[(PostgreSQL: Management Source of Truth)]
  API --> Audit[Immutable Audit Events]
  API --> Jobs[Scheduled Jobs / Notifications]
  Jobs --> Owner
  API --> Providers[Payment Providers / Bank / EDC]
  POS --> Local[(Encrypted Local Queue)]
  Local -->|Idempotent sync| API
```

**Trust rule:** browser and POS clients are untrusted. They may collect input and display server decisions; they do not determine financial entitlements, final price, payment validity, stock corrections, or settlement amounts. All consequential operations must pass authenticated server-side validation and database constraints.

## 4. Logical architecture

| Layer | Responsibility | Must not own |
|---|---|---|
| Presentation | Responsive Management UI and POS UI; form state and feedback | Financial authority or direct stock mutation |
| Application services | Use cases, authorization context, orchestration, idempotency | Unversioned business policy |
| Domain | Consignment, catalog, inventory, sales, payments, settlement, accounting rules | UI framework or provider SDK details |
| Data access | Typed queries, RPC calls, repositories, transactions | Client-side privilege escalation |
| Integration | Payment providers, bank channels, printer, WhatsApp/share, notifications | Authoritative transaction state without reconciliation |
| Persistence | PostgreSQL constraints, RLS, append-only ledgers, audit history | Silent historical recalculation |

Suggested code boundaries (incremental; do not mass-rewrite existing source):
- `src/features/<domain>/` for UI and feature-specific view models.
- `src/application/<use-case>/` for orchestration.
- `src/domain/<domain>/` for pure rules and decimal-safe calculations.
- `src/infrastructure/supabase/` for database adapters and RPC contracts.
- `supabase/migrations/` for additive, reviewed schema changes.
- `apps/pos/` or a separate repository for the future cashier application, sharing generated API/domain contracts rather than privileged database access.

## 5. Core domain data dictionary

| Domain | Core records | Key invariants |
|---|---|---|
| Tenant & access | organizations, outlets, user_profiles, roles/permissions | Every operational row is organization-scoped; outlet-scoped where physically relevant. |
| Brand & contract | brand_owners, brands, brand_contracts, settlement accounts | A brand can have multiple products; one owner can own multiple brands; contract terms are effective-dated and historical. |
| Catalog | products, product_variants, product_prices, SKU prefix registry | SKU is globally unique and immutable; barcode optional but globally unique when present; price history append-only. |
| Inventory | receiving headers/lines, inspection records, stock ledger, stocktake headers/lines, adjustment approvals | Only inspected accepted quantities enter sellable stock; balance is derived from ledger, never arbitrary-edited. |
| Promotion | promotion headers, scopes, brand approvals, combinations | No activation without explicit brand approval; approval snapshots scope, dates, discount, stacking and evidence. |
| Sales | sales, sale lines, sale allocations, transaction events | Unique transaction ID and idempotency key; line snapshots preserve applied price/rules; completed sale is never deleted. |
| Payments | payment attempts, tenders, provider events, reconciliations, refunds | Unknown/timeout is not failed; QRIS/transfer paid state requires official verification. |
| Finance | accounts, journals, journal lines, expenses, approvals, cash/bank movements | Decimal numeric; each journal balances; expenses require approval; immutable posted entries. |
| Settlement | brand period statements, entitlement lines, deductions, compensation, payout | No partial settlement; statement uses immutable source facts and approved rule versions. |
| Services | service catalog, service orders, schedule, talent assignment, deliverables, invoices | Separate revenue stream; never auto-deduct from consignment payable. |
| POS operations | cashier credentials, sessions, device registrations, offline sync queue, print jobs | Individual cashier identity; session responsibility; sync is idempotent and conflict-aware. |
| Governance | business_rule_versions, audit_events, notifications, period_locks | Effective-dated rules; reason/actor/time; no silent rewrite of prior transactions. |

## 6. Relationship outline (initial ERD)

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ OUTLETS : contains
  ORGANIZATIONS ||--o{ USER_PROFILES : authorizes
  ORGANIZATIONS ||--o{ BRAND_OWNERS : registers
  BRAND_OWNERS ||--o{ BRANDS : owns
  BRANDS ||--o{ BRAND_CONTRACTS : governed_by
  BRANDS ||--o{ PRODUCTS : catalogs
  PRODUCTS ||--|{ PRODUCT_VARIANTS : has
  PRODUCT_VARIANTS ||--o{ PRODUCT_PRICES : priced_by
  OUTLETS ||--o{ RECEIPTS : receives
  RECEIPTS ||--|{ RECEIPT_LINES : contains
  PRODUCT_VARIANTS ||--o{ RECEIPT_LINES : inspected_item
  RECEIPT_LINES ||--o{ INSPECTIONS : inspected
  PRODUCT_VARIANTS ||--o{ STOCK_LEDGER : moves
  OUTLETS ||--o{ STOCK_LEDGER : holds
  PROMOTIONS ||--o{ PROMOTION_APPROVALS : approved_by_brand
  SALES ||--|{ SALE_LINES : contains
  SALE_LINES ||--o{ SALE_ALLOCATIONS : allocates
  SALES ||--o{ PAYMENT_ATTEMPTS : paid_through
  SALES ||--o{ TRANSACTION_EVENTS : records
  BRANDS ||--o{ SETTLEMENT_STATEMENTS : settled_to
  SETTLEMENT_STATEMENTS ||--|{ SETTLEMENT_LINES : itemizes
  JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : balances
  CASHIER_SESSIONS ||--o{ SALES : operated_by
```

This is a logical relationship map, not a claim that all listed tables already exist. Implemented Phase 1/2 catalog tables are documented separately in migration files. Future tables require additive migrations and their own RLS/constraints.

## 7. Approved business calculations and accounting flows

### 7.1 Sale allocation

For original agreed selling price `P`, approved brand-funded discount `D`, and customer collected amount `C = P - D`:
- Store share = `15% × P`.
- Brand gross entitlement = `85% × P`.
- Brand net entitlement before other brand-borne deductions = `85% × P - D`.
- Require `0 ≤ D ≤ 85% × P`, unless a separate written exception approval is stored and validated.
- Store allocation is never reduced by the discount.
- Provider fee and applicable transaction tax are separate brand-borne lines, never silently netted against store share. Legal remitter and contractual cost bearer remain distinct attributes.

Example: `P=1,000,000`, `D=100,000`, `C=900,000`; store `150,000`; brand `750,000` before separately itemized brand-borne fees/taxes.

### 7.2 Accounting baseline (subject to accountant approval)

At completed sale:
- Debit Cash/Bank/Payment Clearing: 1,000,000.
- Credit Brand Payable: 850,000.
- Credit Store Commission/Share: 150,000.

With approved brand-funded discount 100,000:
- Debit Cash/Bank/Payment Clearing: 900,000.
- Credit Brand Payable: 750,000.
- Credit Store Commission/Share: 150,000.

Settlement:
- Debit Brand Payable.
- Credit Cash/Bank.

Consigned products are not recognized as store-owned inventory assets. Provider fees, tax remittance, and negligence compensation require separate journal mappings and approved accounting policy. Internal 8% / 3.5% / 2.5% / 1% allocations are management allocations, not automatic expenses.

### 7.3 Inventory movement

Receiving -> pending inspection -> accepted or rejected. Only accepted quantity posts a positive sellable-stock ledger event. Sale posts a negative movement only after the transaction reaches the defined completed/paid state. Return, damage, loss, brand return, and owner-approved correction each use distinct movement types and linked evidence; never overwrite a balance.

### 7.4 Return and reversal

A cancellation before completed payment is a cancellation event, not a refund. A completed sale remains immutable; a store-responsibility return/exchange requires original transaction reference, reason, evidence, owner decision, financial reversal/adjustment, and inventory disposition. Customer change-of-mind returns are rejected by default.

## 8. Security and data-integrity baseline

- Supabase Auth identifies the user; database authorization is enforced by RLS and server-side RPC checks, not by the React owner gate.
- `organization_id` and, where applicable, `outlet_id` are validated by composite foreign keys and RPCs.
- `SECURITY DEFINER` functions require fixed `search_path`, explicit execute grants, strict auth/org/role checks, bounded inputs, and no dynamic SQL unless safely parameterized.
- Browser must never contain service-role credentials.
- Financial and stock facts are append-only after posting; corrections are compensating records.
- All client retries for sales, payments, and offline sync require unique idempotency keys and deterministic result replay.
- Audit data must not be user-editable. Sensitive secrets/payment credentials must be redacted from audit payloads.
- Scheduled jobs must be retry-safe and observable; duplicate reminders must not create duplicate business events.
- Backup/restore must be tested, not inferred from provider defaults.

## 9. API contract principles for POS

Management is authoritative. POS may request:
- Active catalog and effective price snapshots for a specific outlet/time.
- Valid approved promotion eligibility and discount quote.
- Stock availability snapshot (advisory offline; server rechecks online).
- Transaction submission with stable `client_transaction_id`, idempotency key, device, cashier session, line snapshots, tender details and evidence references.
- Transaction status/reconciliation, receipt data, and return-request creation.

Server responses must include canonical transaction ID, accepted/rejected/conflict status, authoritative line/price/allocation snapshots, inventory result, payment state, rule version IDs, and replay-safe idempotency outcome. POS cannot submit arbitrary brand/store allocation amounts as authoritative values.

## 10. Technical risk register

| ID | Risk | Severity | Mitigation / gate |
|---|---|---|---|
| R-01 | Owner bootstrap and profile provisioning not self-service | High | Document and test trusted first-owner provisioning; never allow self-promotion. |
| R-02 | SQL migrations not yet executed against PostgreSQL | Critical | Disposable Supabase project, migration replay, SQL smoke and rollback/recovery rehearsal before release. |
| R-03 | RLS cross-organization leakage | Critical | Two-org automated tests for every table/RPC and anonymous role. |
| R-04 | Inventory modules absent while UI nav suggests them | High | Implement ledger-first workflows; no direct stock edits; hide/label unavailable actions accurately. |
| R-05 | Discounts may violate brand entitlement if calculated client-side | Critical | Server-side approval + deterministic allocation function and tests. |
| R-06 | Payment timeout may be misclassified as failed/paid | Critical | Explicit unknown state and provider/bank reconciliation workflow. |
| R-07 | Accounting policy/tax classification unresolved | High | Block production posting for unresolved accounts/tax rules; accountant/tax review. |
| R-08 | Offline queue can duplicate or oversell | Critical | Unique transaction IDs, idempotency, conflict state, server stock revalidation. |
| R-09 | No lock/backup/restore evidence | High | Period locks, automated backups and tested restore procedure. |
| R-10 | Missing reference files prevent workbook mapping and design-pattern comparison | Medium | Obtain files and complete source-based audit before importing legacy data or borrowing patterns. |
| R-11 | Dependency lockfile and full build evidence absent | High | Install in network-enabled CI, commit lockfile, run reproducible build and test suite. |
| R-12 | Business rule changes could rewrite history | Critical | Versioned effective-dated settings and immutable rule snapshots on each transaction. |

## 11. Test strategy

1. Static checks: formatting/lint, TypeScript typecheck, production build, dependency audit, secret scan.
2. Domain unit tests: decimal arithmetic, allocation, discount ceiling, effective price, 30-day aging, expiry alerts, fee/tax separation, return eligibility.
3. Database migration tests: clean install, upgrade path, constraints, triggers, RLS, RPC grants, rollback behavior where supported.
4. Concurrency tests: SKU allocation, barcode uniqueness, idempotent sale submission, payment callbacks, stock decrement and stocktake corrections.
5. Integration tests: receiving-to-stock, POS sale-to-ledger, payment reconciliation, settlement-to-journal, return/reversal, offline sync.
6. Security tests: anonymous, cashier, staff, owner, cross-organization and cross-outlet access; direct table write attempts; RPC argument tampering.
7. UI/device tests: desktop browser and Android Chrome viewport, keyboard and touch accessibility, loading/empty/error/permission states.
8. Operational tests: backup/restore, provider timeout, duplicate webhook, printer outage, device offline/online, period close and recovery.

## 12. Phase acceptance gates

| Phase | Exit criteria |
|---|---|
| 0 | All available source audited; business decisions/data dictionary/ERD/API/security/risk/test plan documented; missing references and unresolved legal/accounting decisions explicitly tracked. |
| 1 | Auth and first-owner bootstrap verified; org/outlet isolation; roles/permissions; audit; versioned settings; backup/restore; responsive shell; reproducible build. |
| 2 | Brand/product/variant/prices plus receiving, inspection, stock ledger, expiry and stocktake work end-to-end with owner approval and tests. |
| 3 | Server-authoritative sale lifecycle, approved discount rules, payment states, idempotency and POS API contract verified. |
| 4 | Expenses approvals, reconciliation, settlements and balanced journal/ledger verified with accountant-approved mapping. |
| 5 | Service catalog/orders/scheduling/deliverables/invoices/payment tracking independent from consignment settlement. |
| 6 | Dashboards/reports/documents reconcile to source ledgers and period snapshots. |
| 7 | Separate POS app with cashier PIN/session, receipt/print queue, offline queue and safe sync verified. |
| 8 | Full realistic end-to-end, security, performance, recovery, duplicate and operational simulation passes. |

## 13. Release policy

No phase is marked complete while a critical acceptance item is untested. A source-level test is not a substitute for a PostgreSQL/RLS integration test. A local build is not a substitute for device QA. No production deployment, real payment, production database mutation, destructive data migration, or import of unverified spreadsheet rows is authorized by this development plan.
