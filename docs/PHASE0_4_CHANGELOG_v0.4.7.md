# BCM Phase 0–4 Changelog v0.4.7

Date: 14 December 2026

## Implemented in this increment

- Replaced the `Laporan` placeholder with a read-only Supabase reporting workspace for paid sales, store/brand entitlements, brand settlements, and journal entries.
- Added date-range selection (7 days, current month, current year), loading/error/empty states, and explicit row caps.
- Replaced the `Pengaturan` placeholder with a versioned settings workspace backed by `create_system_setting_version`; no direct update/delete path is exposed.
- Displayed the locked BCM business rules (85/15, internal allocation 8% + 3.5% + 2.5% + 1%, 30-day consignment and monthly settlement window) as read-only governance context.
- Added source-contract tests for routing, read-only reporting sources, immutable settings RPC, and locked rules.

## Safety boundaries

- No database migration was added.
- No customer refund/return allocation, cashier-session lifecycle, late provider-fee adjustment, scheduled alert delivery, backup/restore claim, or POS Phase 7 feature is declared complete.
- Reports are bounded to 500 paid sales and 250 settlement/journal rows per query; they are an operational view, not a full audited export.
- Settings creation still depends on the database permission `settings.manage` and the existing owner/RLS policies.
- Runtime acceptance against a real Supabase project remains outstanding.

## Release status

Phase 0–4 remain **NOT accepted** until database integration, RLS, concurrency, full build, E2E, backup/restore, accounting review, and owner acceptance gates pass.
