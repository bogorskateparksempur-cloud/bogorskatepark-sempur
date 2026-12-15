# BCM Phase Status — v0.4.8

Date: 2026-12-14  
Status: development continuation checkpoint; **Phase 0–4 not accepted**.

## Source implementation added

- Customer return/refund/exchange request, approval, exact original-lot restock allocations, quarantine quantities, payout evidence, line-level reversal journals and brand-return receivables netted against current/later settlements.
- Post-settlement provider fee adjustment, brand receivable journal and application to later same-brand settlement.
- Scheduled in-app consignment expiry notification queue with `pg_cron` optional scheduling and user-scoped RLS.
- Multi-user cashier permissions, owner/admin/supervisor/cashier workspace access, per-user sessions, payment/session binding and owner-managed role assignment.
- Backup/restore scripts and operational runbook.
- UI for return requests/approvals/payouts, provider fee adjustments and user-role management.

## Automated source tests

`npm test`: 38 tests passed in the local execution environment.

A temporary TypeScript syntax/type pass using local declaration stubs reported no source errors for the edited TSX files. This is not equivalent to the project typecheck because React, Supabase and Lucide dependencies are not installed.

## Not verified

- Migration 014 and SQL smoke tests were not executed on PostgreSQL/Supabase.
- RLS behavior across real owner/admin/supervisor/cashier/anon sessions was not integration-tested.
- `npm run typecheck` and `npm run build` were attempted but stop on missing React, Supabase and Lucide packages; dependency installation timed out with a registry/network error.
- No live backup/restore drill was possible without database credentials and an isolated restore target.
- `pg_cron` availability is project-specific; if absent, a trusted external scheduler must invoke the job.
- Email/SMS/push, store-credit netting, chargeback automation, and mixed-tender partial refund are outside this increment.

## Gate decision

Phase 0–4 remain **BLOCKED / NOT ACCEPTED** pending migration execution, role-based RLS tests, financial reconciliation tests, full dependency-backed build, and a successful backup/restore drill.
