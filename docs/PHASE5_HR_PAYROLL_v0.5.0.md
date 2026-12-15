# Phase 5 — HR & Payroll (development implementation)

## Included
- Employee directory with employment type, job title, start/end dates and active status.
- Separate `employee_compensation` table for salary and bank details; access is limited to `hr.payroll.read` / `hr.payroll.manage` and changes are audited.
- Daily attendance with unique employee/date key, status, clock-in/out and late minutes.
- Leave requests with pending/approved/rejected lifecycle and server-side approval RPC.
- Payroll periods, concurrency-safe draft-run creation, per-employee pay components, database-generated gross/net values, server-derived totals, approval and paid-state RPC.
- Organization-scope validation, RLS policies, conservative role grants, and immutable approved/paid payroll values.

## Important boundaries
- Payroll values are manually entered. No statutory tax, BPJS, overtime, leave accrual or deduction formula is assumed.
- Marking a payroll run `paid` is an audited status operation, not a bank transfer instruction.
- Bank transfer integration, payslip PDF, tax/BPJS rule engine, payroll-to-general-ledger posting, employee self-service identity linking and biometric/timeclock integrations are not included in this implementation slice.
- Staff/cashier do not receive broad employee or payroll visibility. HR workspace is shown to owner/admin/supervisor; payroll is owner/admin only.
- Phase 0–4 acceptance remains independent and is still blocked pending real PostgreSQL/Supabase validation and backup-restore drill.

## Apply and test
1. Back up a disposable development database.
2. Apply migrations `001` through `015` in lexical order.
3. Run `supabase/tests/phase5_hr_payroll_smoke.sql`.
4. Test with separate owner, admin, supervisor, cashier and staff sessions: verify org isolation, no payroll/compensation reads for supervisor/staff, leave approval permissions, draft-only payroll item writes, approval lock, and paid transition.
5. Run app typecheck/build and full regression suite before accepting Phase 5.

## Status
Source implementation and contract tests are present. SQL runtime/RLS integration and full frontend build are not certified in this environment. This is not a production payroll release.
