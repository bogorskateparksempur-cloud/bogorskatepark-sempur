# BCM Phase 8 — Payment idempotency payload binding (v0.7.13)

Date: 2026-12-14

## Defect

`record_sale_payment` previously treated an existing `(organization_id, idempotency_key)` row as a replay when only the sale ID matched. A caller could accidentally or maliciously reuse the key with a different tender, amount, status, provider name/reference, evidence path, or verification source and receive a successful-looking replay response for a different request.

The prior function also checked `sales.status = 'pending_payment'` and required an open cashier session before looking up the idempotency key. Consequently, a legitimate retry after a successful checkout or session closure could be rejected even though the original payment had already committed.

## Implementation

Migration `202612140021_phase8_payment_idempotency_payload_binding.sql` replaces only `public.record_sale_payment` and preserves its signature, permission boundary, trusted non-cash verification policy, canonical sale calculations, and transaction model.

- An existing key is replayed only when sale ID, tender, amount, status, provider name, provider reference, evidence path, and effective verification source match the stored payment.
- A changed payload is rejected with SQLSTATE `22023` and an explicit idempotency-binding error.
- A matching retry is resolved before the sale-pending/open-session requirements, so retries after committed checkout can safely retrieve the original payment result.
- Cashier replay remains limited to the original cashier who owns the sale/session; it does not grant access to another cashier's sale.
- No payment, journal, settlement, stock, or historical transaction row is rewritten by this migration.
- Added SQL deployed-function smoke coverage and Node source-contract regression tests.

## Preserved business rules

- Brand allocation remains 85%; Store allocation remains 15%.
- Existing historical financial records are not recalculated.
- Payment confirmation for non-cash methods remains subject to trusted owner-controlled reconciliation.

## Local verification

| Check | Result |
|---|---|
| Node automated suite | Re-run after corrections; see release report |
| Migration inventory | 21 ordered additive migrations |
| SQL smoke inventory | 20 scripts (includes new function-definition check) |
| PostgreSQL migration replay | BLOCKED — PostgreSQL/Supabase CLI not available in this environment |
| Live transaction/retry test | BLOCKED — requires disposable PostgreSQL staging |
| TypeScript / production build | BLOCKED — dependencies unavailable locally |

Static source tests are not evidence of PostgreSQL execution. The release remains a development checkpoint, not production-ready.
