# Phase 0–4 Changelog — v0.4.8

- Added migration 014 for customer return/refund/exchange lifecycle and journal reversal.
- Added private-evidence refund payout recording and payout journal.
- Added post-settlement provider-fee adjustment and future-settlement application.
- Added scheduled/deduplicated in-app consignment expiry notifications and per-user notification access.
- Expanded POS session and payment operations to multi-user role-based operation.
- Added cashier-scoped RLS, manager visibility and owner role assignment RPC/UI.
- Added session-aware cash refund accounting for drawer reconciliation.
- Added return/provider adjustment UI and backup/restore scripts.
- Added SQL smoke-test contract and source-contract tests.

This changelog records source changes only. It does not claim PostgreSQL migration success or production acceptance.
