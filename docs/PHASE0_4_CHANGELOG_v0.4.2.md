# Changelog v0.4.2 — Phase 0–4 corrective hardening

- Added migration 010 to prevent non-cash payment rows from being inserted as paid before independent owner reconciliation.
- Added allow-listed official manual reconciliation channels and required evidence/reference checks.
- Updated Sales UI to place EDC, QRIS, bank transfer, e-wallet and virtual-account tenders in UNKNOWN, with a separate reconciliation workflow.
- Corrected monthly settlement due date to the fifth day of the following month, rolling weekends forward.
- Added migration smoke SQL and source-contract coverage.
- No new phase beyond Phase 4 was started. The release remains a development checkpoint, not phase acceptance or production-ready software.
