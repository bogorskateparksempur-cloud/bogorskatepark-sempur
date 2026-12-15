# BCM v0.7.13 — Payment idempotency payload binding

Date: 2026-12-14

## Defect addressed

The previous payment RPC returned the existing payment when a request reused an idempotency key for the same sale, but did not compare all material request fields. A caller could accidentally or maliciously reuse the key with a different tender, amount, status, provider reference, evidence path, provider name, or verification source and receive a replay response that concealed the payload mismatch. Also, a valid network retry after successful checkout could be rejected because the cashier session was no longer open.

## Implementation

- Added migration `202612140021_phase8_payment_idempotency_payload_binding.sql`.
- Existing idempotency key replay now compares tender type, amount, status, provider name, provider reference, evidence path and normalized verification source.
- A key bound to a different sale or different material payment payload is rejected with SQLSTATE `22023`.
- A matching replay is resolved before the open-session and pending-sale checks, but cashier replay remains restricted to the original cashier's sale. This does not authorize a new payment against a closed session.
- The payment record, sale facts, inventory, journals and historical settlements are not rewritten.
- Added structural SQL smoke and source-contract tests.

## Acceptance boundary

The change is not accepted as a live guarantee until migration 021 is applied to disposable PostgreSQL/Supabase staging and integration tests prove both matching retries and mismatched payload rejection through authenticated RPC calls. The migration does not change the Brand 85% / Store 15% allocation. No production-readiness claim is made.
