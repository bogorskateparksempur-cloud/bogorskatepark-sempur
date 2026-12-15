# BCM Phase 0–4 continuation bundle — v0.4.8

Date: 2026-12-14  
Baseline: `BCM-Management-System-v0.4.7-CASHIER-SESSION-CONTINUED.zip`  
Status: implementation checkpoint; **not production accepted**.

## Implemented in source

### Customer returns, refunds and exchanges
- New request, return-line, approval, payout and audit records.
- Return quantities are bounded against the original paid sale line and previous non-rejected return requests.
- Resalable goods are allocated back to the exact original unexpired consignment lots, net of prior approved returns; expired or damaged/defective quantities are tracked as quarantined and are not made sellable.
- Approval creates a separate immutable `sale_return` journal reversal by returned sale-line allocation (brand receivable, store revenue reversal and customer refund payable). The original sale and original journal are not edited. Brand receivables are netted against a same-period unsettled or later same-brand settlement with a separate journal; partial application across multiple settlements is supported.
- Refund payout requires a private `financial-evidence` object and creates a separate `refund_payout` journal (refund liability debit; cash/clearing credit).
- Exchange is deliberately implemented as a controlled return plus a separately paid replacement sale, with the original sale refund leg evidenced and journaled; completion changes the return to exchanged after payout and the separately paid replacement is linked. It is not a no-cash swap or automatic price-netting engine.

### Post-settlement provider fees
- A fee adjustment may only refer to a verified paid sale and an already-paid settlement that contains that sale and brand.
- Evidence is required in the private financial-evidence bucket.
- The adjustment creates a brand receivable and a separate journal. Paid historical settlement records are not edited; adjustments are applied to a prepared/approved later settlement and force re-approval after the amount changes.
- An open adjustment can be applied to a later prepared/approved settlement for the same brand. The settlement total is reduced and a separate clearing journal is posted.

### Scheduled consignment notifications
- A daily in-app notification job creates deduplicated H-7, H-3, due-today and overdue notifications.
- `pg_cron` is installed/scheduled only when the extension is available. Otherwise an external scheduler must call the job using a service-role credential from a trusted server; never from the browser.
- Recipients are active owner/admin/supervisor profiles. The browser can read only its own notifications and can update only `read_at`.
- Email, SMS and push delivery are not enabled because no provider credentials or delivery contract were supplied. The in-app queue is the implemented channel.

### Multi-user cashier sessions
- Active cashier permission is used for opening/closing a user's own session, creating sale drafts, recording tender and finalizing paid sales.
- Sale and payment rows are scoped to the cashier, with owner/admin/supervisor visibility as policy allows.
- POS reference data is read-only for users with `sales.operate`.
- A cashier cannot close another user's session or record a payment against another cashier's session.
- Owner-only reconciliation and discount-approval controls remain restricted.
- Owner can assign admin/supervisor/cashier/staff roles to already-authenticated organization users. User invitation itself must be done through Supabase Auth's trusted admin workflow; no service-role key is placed in the browser.

## Database changes

Migration `202612140014_returns_fees_notifications_multicashier.sql` is additive and follows migration 013. It introduces new RPCs, tables, indexes, permission keys, RLS policies and journal source types.

Before production use:
1. Apply all migrations 001–014 to an isolated Supabase project.
2. Run every SQL smoke test under `supabase/tests/` with separate owner, admin, supervisor, cashier and anonymous sessions.
3. Verify migration ordering and function grants.
4. Run positive and negative RLS tests, including cross-organization and cross-cashier access attempts.
5. Execute end-to-end test transactions only in disposable test data, including partial returns, multiple returns, damaged returns, exchange replacement, refund payout, late provider fees, and two concurrent cashier sessions.

## Important limitations / release gates

- No PostgreSQL server or Supabase project was available in this workspace; migration 014 and SQL smoke tests have **not** been executed against PostgreSQL. Static source tests do not prove SQL runtime correctness.
- No real private storage bucket, provider settlement file, merchant payout, or external notification provider was available for integration testing.
- `pg_cron` availability varies by Supabase plan/project configuration. If unavailable, configure the trusted external scheduler as described above.
- Exchange is return + separate replacement sale; automatic store-credit netting and mixed-tender partial refunds are not implemented.
- Return approval requires a posted original sale journal and fails closed if returned line-level brand/store allocations do not reconcile exactly. The original journal is never mutated; brand receivables remain visible until applied to a settlement.
- Backup/restore scripts are supplied, but a real database backup and restore drill still requires a configured `DATABASE_URL` and an isolated target.
- Typecheck and production build remain unverified while dependencies are unavailable in the execution environment.

## Release decision

The requested source-level implementation is present, but Phase 0–4 remain **BLOCKED / NOT ACCEPTED** until migration execution, RLS tests, database backup/restore drill, full typecheck/build, and end-to-end reconciliation pass in a real staging environment.
