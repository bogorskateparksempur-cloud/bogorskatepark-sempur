# BCM Owner Decisions — v0.7.21

## Preserved decisions
- BCM Management and BCM POS remain separate applications over one authoritative BCM Core/Supabase data source.
- The 85:15 brand/store allocation and existing locked contract terms are unchanged.
- POS remains cashier-first; accounting, settlement, margin and business intelligence remain in Management.
- No production migration, data mutation, or deployment is authorized by this development increment.

## Reporting definition
- Paid sales trend and Brand/SKU performance deduct returns only when the return status is `refunded` or `exchanged`.
- Requested, approved-pending-payout and rejected returns do not reverse realized sales.
- Return values are attributed to the original sale line. Runtime confirmation against staging remains required.
