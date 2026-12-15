# BCM phase status — v0.7.2

| Phase | Status |
|---|---|
| 0–4 | Source implementation carried forward; **NOT ACCEPTED** pending staging migration replay, RLS/role tests, financial reconciliation and verified backup/restore. |
| 5 | HR & payroll source checkpoint; **NOT ACCEPTED** pending dependency-backed build and database/RLS/runtime tests. |
| 6 | Dashboard, reports and documents source checkpoint; **NOT ACCEPTED** pending runtime, permission and export validation. |
| 7 | Dedicated POS, offline uncommitted intents, manual server validation, barcode keyboard-wedge input, paid-only receipts and scoped idempotency replay implemented in source; **NOT ACCEPTED** pending staging database, concurrency, PWA/device/printer and end-to-end tests. |
| 8 | Not started; remains gated on earlier phase acceptance. |

The canonical sales engine remains authoritative. The new POS RPC wrapper does not duplicate pricing, stock, payment or accounting logic. Existing 85% brand / 15% store allocation remains unchanged. No phase is declared production accepted by this checkpoint.
