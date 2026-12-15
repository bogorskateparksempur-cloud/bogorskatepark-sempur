# BCM Phase status — v0.7.12

Date: 2026-12-14

## Checkpoint

Phase 8 continuation adds database-level uniqueness for provider transaction references. It is an additive migration and preserves historical financial rows. The Brand 85% / Store 15% allocation is unchanged.

## Local verification

- `npm test`: **79 passed, 0 failed, 0 skipped**.
- `npm run verify:migrations`: **19 ordered migrations, 18 SQL smoke tests**.
- `bash -n scripts/*.sh`: passed.
- `python3 -m py_compile scripts/*.py`: passed.
- `npm run typecheck`: blocked because project dependencies are not installed and registry access was unavailable in the prior attempt.
- `npm run build`: blocked for the same dependency reason.

## External acceptance still open

- Clean PostgreSQL/Supabase migration replay 001–019.
- Four-role RLS acceptance using isolated authenticated identities.
- Real concurrent checkout/payment/provider-reference tests (a dedicated provider-reference race harness is included but not yet run).
- Financial reconciliation fixtures including 85:15, refunds, returns, fees and settlements.
- Backup and independent restore drill.
- Deployed browser acceptance and physical cashier-device testing.
- Security review against a live staging deployment.

No production readiness claim is made. The 19th migration deliberately aborts if existing duplicate provider references are found; reconcile them with traceable adjustment records before retrying. No historical record is silently changed.
