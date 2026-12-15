# BCM source baseline comparison — v0.3 to v0.4.7

Date: 14 December 2026

## Source lineage

- `BCM-Management-System-Phase2-v0.3.zip` is retained as the original Phase 2 baseline supplied by the owner.
- `BCM-Management-System-v0.4.6-PHASE0-4-FINAL-GAP-AUDIT.zip` is the latest, materially expanded source available and is used as the implementation base.
- v0.4.7 is an additive continuation of v0.4.6; it does not replace its schema or business-rule migrations with the smaller v0.3 files.

## Verified comparison

| File / area | v0.3 | v0.4.6 | v0.4.7 treatment |
|---|---|---|---|
| `src/App.tsx` | 30,051 bytes | 59,122 bytes | Preserved v0.4.6 functionality; added live dashboard reads and Reports/Settings routing |
| `src/styles/app.css` | 22,549 bytes | 30,945 bytes | Preserved v0.4.6 styles |
| `src/lib/format.ts` | Identical | Identical | Preserved |
| `src/lib/supabase.ts` | Identical | Identical | Preserved |
| `src/styles/tokens.css` | Identical | Identical | Preserved |
| Foundation migration 001 | Identical | Identical | Preserved |
| Brand/product migration 002 | Identical | Identical | Preserved |
| Migrations | 2 | 12 | All 12 retained; no schema migration added in v0.4.7 |
| Docs / tests / workspaces | 6 docs, no test suite or feature workspaces | Expanded to Phase 0–4 source and tests | Existing source retained; additive admin workspaces and tests |

## Additions in v0.4.7

- Dashboard KPIs read paid sales, store share, prepared/approved settlements and inventory ledger balances from Supabase. Query failures remain visible instead of being silently converted into zeroes.
- `Laporan` is a read-only operational workspace backed by sales, settlements and journal data. Query limits are visible in the interface/documentation; it is not represented as a full audited export.
- `Pengaturan` uses the existing immutable `create_system_setting_version` RPC. It does not update or delete historical settings.
- Locked business rules are displayed as context and are not editable through the generic settings form.

## Business-rule preservation

The latest locked BCM decisions remain authoritative: brand 85%, store 15% of original selling price, internal allocation 8% + 3.5% + 2.5% + 1%, brand-side discount burden, consignment goods excluded from store-owned assets, and monthly settlement rules. The older workbook's conflicting split/discount/partial-payment formulas are not reintroduced.

## Known incomplete scope

This comparison does not imply Phase 0–4 acceptance. Customer return/refund/exchange lifecycle, cashier session lifecycle, late provider-fee adjustment, scheduled consignment notifications, full backup/restore drill, full build/typecheck with installed dependencies, database migration execution, RLS/concurrency/E2E validation, accountant review and owner acceptance remain open gates. Phase 5–8 are not implemented by this increment.
