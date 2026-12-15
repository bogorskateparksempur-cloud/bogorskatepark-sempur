# BCM phase status — v0.7.3

| Phase | Status |
|---|---|
| 0–4 | Source implementation carried forward; **NOT ACCEPTED** pending staging migration replay, RLS/role tests, financial reconciliation and verified backup/restore. |
| 5 | HR & payroll source checkpoint; **NOT ACCEPTED** pending dependency-backed build and database/RLS/runtime tests. |
| 6 | Dashboard, reports and documents source checkpoint; **NOT ACCEPTED** pending runtime, permission and export validation. |
| 7 | POS draft, offline intent queue, barcode keyboard-wedge, paid-only receipt, scoped draft idempotency, cashier checkout authorization and non-cash verification guard implemented in source; **NOT ACCEPTED** pending staging migration replay, RLS, concurrency, payment-provider, PWA/device/printer and end-to-end tests. |
| 8 | Not started; remains gated on earlier phase acceptance. |

## v0.7.3 security correction

The cashier checkout path now authorizes payment recording, paid-sale finalization and sale-journal posting only for a cashier's own sale while the cashier's own session is still open. Owners/admin/supervisors with `sales.operate` retain organization-scoped management access. Cashiers and non-owner managers cannot self-verify non-cash tenders as paid; those payments remain subject to owner-controlled trusted reconciliation. Receipt print audit visibility is scoped to the cashier who owns the sale or an authorized manager.

The existing canonical sales, stock and accounting calculations were carried forward rather than reimplemented. The 85% brand / 15% store allocation is unchanged. No phase is declared production accepted.
