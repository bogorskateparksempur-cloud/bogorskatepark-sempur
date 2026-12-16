# BCM System Architecture — source audit baseline

## System boundary

BCM is implemented as a centralized management application plus a separately built cashier client.

```text
Cashier device
  └─ BCM POS (React + Vite, independent web build)
       ├─ Supabase Auth session (device-local)
       ├─ authenticated/RLS-filtered catalog and session reads
       ├─ BCM POS contract handshake (bcm.pos v1, schema floor 25)
       └─ canonical authenticated RPC writes
                  │
                  ▼
       Supabase project / PostgreSQL BCM Core
       ├─ identity, organization and permissions
       ├─ Brands, contracts, products, variants and prices
       ├─ inventory ledger and balances
       ├─ sales, payment attempts and reconciliation
       ├─ cashier sessions and receipt audit
       ├─ accounting journals and Brand settlement
       ├─ returns, adjustments, expenses and payroll
       └─ audit records and RLS policies
                  ▲
                  │ same project/database
  BCM Management System (React + Vite)
       ├─ master data and operations workspaces
       ├─ sales and cashier workspace
       ├─ inventory workspaces
       ├─ finance/accounting workspaces
       ├─ HR/payroll
       └─ reports, settings and admin workspaces
```

## Deployment and runtime

- Frontends: React 19 + TypeScript + Vite.
- Backend: Supabase Auth, PostgreSQL, RLS, SQL functions/RPCs, Storage.
- Hosting configuration: Netlify (`netlify.toml`); source workflow: GitHub Actions.
- POS must use the same Supabase project/database as BCM Core to operate on the same authoritative records. The browser receives only the public Supabase URL and anon/publishable key; `service_role` must remain server-side.
- The two applications authenticate independently. Do not copy auth tokens or local browser storage between applications.

## Domain boundaries

| Domain | Authority | Main source locations |
|---|---|---|
| Catalog and Brand master | Core database/RPCs | `supabase/migrations/202612140002_brand_product.sql`, `src/features/master/BrandContracts.tsx` |
| Inventory | Core stock ledger and controlled RPCs | migrations 006–007; `src/features/inventory/InventoryWorkspaces.tsx` |
| Sales and payments | Core sales/payment RPCs | migration 008, migrations 016–026; `src/features/sales/SalesWorkspace.tsx` |
| Finance and settlement | Core journal/settlement engine | migrations 009–012; `src/features/finance/FinanceWorkspace.tsx` |
| Cashier sessions | Core session RPCs and database constraints | migrations 013–014, 018 |
| POS integration | Versioned handshake + adapter | migration 024/026; `src/lib/posIntegration.ts`; standalone POS `src/lib/bcmContract.ts` |
| HR/payroll | Core HR/payroll domain | migration 015; `src/features/hr/HRWorkspace.tsx` |
| Reports/settings/admin | Core read/report and settings workflows | `src/features/admin/ReportsSettingsWorkspaces.tsx`, `src/App.tsx` |

## Invariants

1. One physical BCM store: POS requires exactly one active outlet. Core migration 026 adds a unique partial index allowing at most one active outlet per organization. A zero-active-outlet state remains a fail-closed operational error.
2. Multi-Brand: one sale can contain multiple Brand variants; each sale line snapshots its Brand and server-calculated entitlement.
3. Allocation: Core calculates the fixed 85% Brand / 15% Store allocation. POS only checks the contract and displays server-backed results.
4. Offline: local records are draft/recovery intents only. Offline operations do not post payments, stock, or journals.
5. Financial write boundary: clients use authenticated RPCs; no direct client writes to financial ledgers or stock ledger.

## Known architecture limits

- The supplied source packages are not a live GitHub checkout and do not prove the current remote branch state.
- Migration 026 is source-added but not applied to any Supabase project in this execution.
- The standalone POS local recovery store and the Core embedded POS IndexedDB queue are separate, origin-scoped mechanisms.
- No AI assistant, predictive model, or live payment-provider adapter was found in the inspected source baseline.
