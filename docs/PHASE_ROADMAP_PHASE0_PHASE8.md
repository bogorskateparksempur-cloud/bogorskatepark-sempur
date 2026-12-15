# BCM — Execution Roadmap Phase 0–8

The roadmap is sequential but implementation may prepare later contracts where doing so does not bypass earlier acceptance gates.

1. **Phase 0 — Requirements, audit and architecture:** source inventory, business rules, data dictionary, ERD, accounting flows, API contracts, security model, risk register, acceptance checklist. No destructive migrations.
2. **Phase 1 — Core Management System:** auth/bootstrap, org/outlet, RBAC, audit, versioned settings, notification/error foundation, backup/recovery plan, responsive design system.
3. **Phase 2 — Brand, product and inventory:** complete existing catalog, receiving/inspection, stock ledger, damage/loss, brand return, 30-day expiry alerts, monthly stocktake and approval.
4. **Phase 3 — Sales engine and POS readiness:** server-side quote/discount/allocation, transaction/payment lifecycle, idempotency, cancellation/reversal, returns/exchanges, POS API.
5. **Phase 4 — Finance, accounting and settlement:** accounts, cash/bank, provider reconciliation, expenses approval, brand settlement, journal/ledger, period lock and statements.
6. **Phase 5 — Promotional services:** catalog, orders, talent, scheduling, evidence, invoices and payment tracking isolated from consignment commission.
7. **Phase 6 — Dashboard, reports and documents:** ledger-derived metrics, reconciled reports, official document templates and exports.
8. **Phase 7 — Separate POS:** cashier PIN and session, checkout, tender, receipt/PDF/print queue, offline queue and sync conflict handling.
9. **Phase 8 — End-to-end hardening:** realistic operations simulation, security/performance/recovery tests, reconciliation, acceptance sign-off and release package.

Each phase produces: code/migrations, automated tests, operator documentation, change log, audit findings, explicit pass/block status, and a versioned ZIP. No “complete” label without evidence.
