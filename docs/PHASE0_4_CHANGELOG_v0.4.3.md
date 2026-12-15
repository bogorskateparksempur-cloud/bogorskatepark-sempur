# BCM Phase 0–4 Changelog — v0.4.3

- Added migration `202612140011_phase0_4_accounting_completion.sql`.
- Fixed sales journal posting to include immutable non-cash payment reconciliations resolved as paid.
- Fixed provider-fee accounting to validate and cap against effective verified tenders, including reconciled non-cash tenders.
- Added private financial evidence bucket and browser upload helper for sales/finance evidence.
- Added official bank-holiday calendar and due-date roll-forward logic.
- Added immutable accounting period close records and journal posting guard with shared advisory locking to prevent concurrent close/post races.
- Added deferred journal-line balancing constraints and a pre-existing-ledger integrity check.
- Standardized business date boundaries to Asia/Jakarta local date.
- Added ledger-derived trial balance, profit-and-loss, cumulative balance sheet (including current earnings) and cash/bank movement views.
- Limited the in-app consignment aging queue to remaining lots due within seven days or overdue.
- Added finance UI for reports, period close, holiday calendar and private evidence upload.
- Added one-time administrator-run owner bootstrap SQL.
- Added SQL smoke checks and source-contract regression test.

This is an engineering checkpoint, not a production release. SQL migrations, RLS, build and runtime behavior still require disposable Supabase integration tests.
