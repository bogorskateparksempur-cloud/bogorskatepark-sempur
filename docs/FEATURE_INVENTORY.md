# BCM Feature Inventory — source-verified baseline

> Historical checkpoint (2026-12-16, v0.7.22 / POS v0.18.1): counts, test results and revision numbers below describe that supplied baseline, not the current v0.7.23 source. See `RELEASE_REPORT_v0.7.23.md`, `TEST_EXECUTION_v0.7.23.md` and `AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md` for the current status.

Status labels:
- **Present in source**: concrete implementation exists in the supplied archive.
- **Partial / constrained**: implementation exists with documented limits.
- **Not found**: no implementation was identified in the inspected source.
- **Unverified**: source exists, but runtime/database/hardware acceptance was not executed.

## Product boundary

BCM is an internal operating and finance system for authorized BCM staff. Individual Brand owners do not log in and have no access to Management, POS, internal transaction data, stock, reports, accounting, or settlement screens. The `brand_owners` table is internal Brand contact/master data. The database role `owner` means an authorized BCM organization user, not an individual Brand owner.

## BCM Management System v0.7.22

| Area | Source evidence | Status / boundary |
|---|---|---|
| Authentication and internal role-aware navigation | `src/App.tsx`, `src/lib/supabase.ts`, auth resilience docs | Present in source; live Auth/RLS acceptance unverified. |
| Internal roles and permissions | migration 001 and 005; permission catalog and role grants | Present in source for owner/admin/supervisor/cashier/staff; live role matrix unverified. |
| Brand and Brand-contact master records | migration 002; `src/features/master/BrandContracts.tsx` | Present in source. Contact data is for internal BCM use, not Brand-owner login. |
| Brand contracts | `BrandContracts.tsx`, migration 002 | Present; activation is controlled by authorized BCM internal roles. |
| Products, variants, SKUs and prices | migrations 002–004; master/catalog workspaces | Present in source; runtime schema/RLS unverified. |
| Inventory receiving and stocktake | migration 006; `InventoryWorkspaces.tsx` | Present; staff input receipt/physical-count facts, Core processes ledger/balance updates; staging unverified. |
| Inventory returns and exceptions | migration 007; `InventoryWorkspaces.tsx`, `ReturnsAndAdjustmentsWorkspace.tsx` | Present in source; edge cases require staging. |
| Sales and payment engine | migration 008; `SalesWorkspace.tsx`; migrations 017–024 | Present; Core RPCs are authoritative. |
| Cashier sessions and cash close | migrations 013, 014, 018; `SalesWorkspace.tsx` | Present in source; live RLS and drawer reconciliation unverified. |
| Finance and accounting journals | migrations 009–012; `FinanceWorkspace.tsx` | Present in source; accountant sign-off and staging integrity unverified. |
| Brand settlements | migration 009 onward; Finance workspace | Internal BCM finance workflow; no Brand-owner portal is required. |
| HR and payroll | migration 015; `HRWorkspace.tsx` | Present; legal/payroll and DB acceptance unverified. |
| Dashboard and reports | `ReportsSettingsWorkspaces.tsx`, `App.tsx` | Present; bounded query/pagination limits apply to some reports. |
| Settings/admin workspaces | `ReportsSettingsWorkspaces.tsx`, `App.tsx` | Present; authorization must be validated through RLS/RPC. |
| AI assistant and predictive analytics | No matching module/service/model found | Not found in this baseline. |

## Standalone BCM POS v0.18.1

| Area | Source evidence | Status / boundary |
|---|---|---|
| Supabase Auth login for internal cashier | `src/App.tsx`, `src/lib/supabase.ts` | Present; live Auth session acceptance unverified. |
| Core contract handshake | `src/lib/bcmContract.ts` | Present; requires schema revision 25 and single-store capability. |
| Product/SKU/barcode search | `src/App.tsx` | Present; barcode is keyboard-wedge input, not camera scanning. |
| Multi-Brand cart | `src/App.tsx` and Core sale RPC | Present; Core recomputes financial amounts. |
| Cash checkout and change display | `src/App.tsx`, Core RPC adapters | Present; server finalization required before paid receipt. |
| Non-cash payment | `src/App.tsx`, Core RPC | Partial: records unresolved/unknown attempt; trusted Core reconciliation required. |
| Cashier opening/closing | `src/App.tsx`, Core RPCs | Present; actual drawer workflow unverified. |
| Pending-attempt recovery | `safeLocalStorage.mjs`, `pendingAttemptGuard.mjs` | Partial: one unresolved attempt in local storage; not a general offline sales queue. |
| Receipt print and reprint audit | `src/App.tsx`, printer bridge, Core receipt RPC | Present; physical printer compatibility not verified. |
| ESC/POS LAN bridge | `printer-bridge/server.mjs` | Partial: loopback service, private IPv4 target, TCP 9100; bearer token is session-only; hardware acceptance required. |
| USB/Bluetooth/system printing | browser/system print fallback | Present as OS/browser fallback; not a direct tested device driver. |
| Offline transaction finalization | intentionally disabled | Not allowed by BCM rules. |

## Automation model confirmed by product owner

- Staff manually records business events that require human observation: goods receipt/purchase receipt, opening stock, physical stocktake counts, operating expenses, and approved corrections.
- Once a valid event is recorded, Core automatically updates the canonical stock ledger/balance, sale totals, Brand/BCM allocation, journals where supported, and reporting read models.
- POS sale is committed once by Core. Stock consumption and accounting posting are tied to successful paid/finalized sale; POS is not a second ledger.
- Daily, weekly, and monthly summaries are derived from recorded facts; staff should not re-enter or manually re-total the same transactions.
- Failed/unknown payment, disconnected sync, or unapproved adjustment must remain visibly unresolved; never fabricate success or silently replace missing data with zero.

## Release evidence

- POS automated source tests: 55 passed / 0 failed.
- Core automated source tests: 139 passed / 0 failed.
- Core SQL static audit: 0 errors / 0 warnings.
- Migration inventory: 27 ordered migrations / 25 SQL smoke tests.
- Offline proxy typechecks: 0 diagnostics using stubbed external declarations only.
- Real dependency-backed build/typecheck, live database/RLS, concurrency, backup/restore, browser/device, live Realtime and printer acceptance: not verified.
