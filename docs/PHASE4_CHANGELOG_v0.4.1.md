# Changelog v0.4.1 — Phase 4 finance/accounting foundation

- Added chart-of-accounts seed for cash/clearing, brand payable, provider-fee receivable baseline, equity, store share revenue and expense accounts.
- Added double-entry journal headers and lines with source idempotency and immutable line protection.
- Added paid-sale journal posting and recovery path.
- Added verified brand-borne provider fee recording with tender matching and settlement deduction.
- Added closed-month full brand settlement generation, owner approval and verified full-payment journal.
- Added idempotent expense requests, approval/rejection and payment posting workflow.
- Added per-tender and per-brand provider-fee caps, payload-bound retry keys, and immutable provider-fee/settlement/journal details.
- Added FinanceWorkspace to existing payment, settlement and expense navigation.
- Added source-contract and SQL security smoke coverage.
- No external services or production data were changed.
