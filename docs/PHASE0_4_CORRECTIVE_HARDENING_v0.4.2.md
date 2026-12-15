# BCM Phase 0–4 corrective hardening — v0.4.2

Date: 14 December 2026. Development package only.

## Defects confirmed during source audit

1. `record_sale_payment` accepted non-cash `paid` values when a caller supplied a provider reference and arbitrary verification-source text. This was weaker than the operating rule that QRIS, transfer, e-wallet and EDC cannot be treated as paid from customer assertions or screenshots.
2. Monthly settlement due date used `period_end + 5 days`, which produces the wrong date for some calendar months. The due date must be the fifth day of the month after the settlement period, shifted forward when it falls on a weekend.

## Changes

- Added migration `202612140010_phase0_4_control_fixes.sql`.
- Database trigger rejects direct insertion of non-cash payments as `paid`; non-cash tenders must remain unresolved until an owner reconciliation record is created.
- Reconciliation source is allow-listed to merchant dashboard, bank statement, EDC terminal batch, or written bank confirmation. Paid resolution requires a provider/bank reference and evidence path.
- Sales UI records cash as `paid`, and non-cash tenders as `unknown`.
- Added owner-controlled UI to reconcile unknown tenders. A paid resolution finalizes the sale and posts its journal only when verified total exactly matches the amount due.
- Corrected settlement due date to day 5 of the following calendar month, moving weekends forward.

## Important limitations

- Evidence fields still accept a private-storage path; the upload workflow and private bucket policies are not implemented yet.
- A manually selected source allow-list is not equivalent to an authenticated provider webhook integration. Until provider integration exists, owner must independently inspect official merchant/bank records.
- Official Indonesian bank holidays are not automatically handled.
- Return/refund/reversal workflows, accounting period close, journal reversal, complete statements, accountant validation, and full database runtime tests remain open.
- The original master prompt's final Section 9 content was truncated in the supplied message and remains an unresolved requirements input. This package does not invent that missing text.

## Verification

- `node --test tests/*.test.mjs`: recorded separately at package build time.
- PostgreSQL/Supabase migration execution is not claimed; no disposable database is available in this environment.
- Full TypeScript typecheck and production build are not claimed unless dependencies are installed and commands pass.
- No production database, payment, or deployment was touched.
