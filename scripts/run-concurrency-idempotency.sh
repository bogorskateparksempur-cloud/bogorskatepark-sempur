#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to a disposable staging database}"
: "${BCM_STAGING_CONFIRM:?Set BCM_STAGING_CONFIRM=YES after verifying staging}"
: "${BCM_CASHIER_USER_ID:?Existing cashier auth.users UUID required}"
: "${BCM_TEST_PENDING_SALE_ID:?Disposable pending-payment sale UUID required}"
: "${BCM_TEST_PAYMENT_IDEMPOTENCY_KEY:?Unique 16-160 character test key required}"
: "${BCM_TEST_PAYMENT_AMOUNT:?Positive payment amount required}"
[[ "$BCM_STAGING_CONFIRM" == YES ]] || { echo 'Refusing: staging confirmation missing.' >&2; exit 2; }
[[ ${#BCM_TEST_PAYMENT_IDEMPOTENCY_KEY} -ge 16 && ${#BCM_TEST_PAYMENT_IDEMPOTENCY_KEY} -le 160 ]] || { echo 'Invalid idempotency key length.' >&2; exit 2; }
[[ "$BCM_TEST_PAYMENT_AMOUNT" =~ ^[0-9]+([.][0-9]{1,2})?$ ]] || { echo 'Payment amount must be a positive decimal.' >&2; exit 2; }
python3 - "$BCM_TEST_PAYMENT_AMOUNT" <<'PYAMOUNT'
from decimal import Decimal, InvalidOperation
import sys
try:
    amount = Decimal(sys.argv[1])
except InvalidOperation:
    raise SystemExit('Payment amount must be a positive decimal.')
if not amount.is_finite() or amount <= 0:
    raise SystemExit('Payment amount must be greater than zero.')
PYAMOUNT
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
EXISTING="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v idem="$BCM_TEST_PAYMENT_IDEMPOTENCY_KEY" -f - <<'SQL'
select count(*) from public.sale_payments where idempotency_key=:'idem';
SQL
)"
[[ "$EXISTING" == 0 ]] || { echo 'Use a fresh unique idempotency key; this key already exists.' >&2; exit 2; }
PRE="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v sale_id="$BCM_TEST_PENDING_SALE_ID" -v cashier_id="$BCM_CASHIER_USER_ID" -f - <<'SQL'
select count(*) from public.sales s
join public.cashier_sessions cs on cs.id=s.cashier_session_id and cs.organization_id=s.organization_id
where s.id=:'sale_id'::uuid and s.status='pending_payment'
  and s.cashier_user_id=:'cashier_id'::uuid and cs.cashier_user_id=:'cashier_id'::uuid and cs.status='open';
SQL
)"
[[ "$PRE" == 1 ]] || { echo 'Fixture rejected: sale must be pending_payment and owned by this cashier with an open session.' >&2; exit 2; }
run_once() {
  local out="$1"
  python3 scripts/pg-run.py DATABASE_URL -- psql -XAtq --no-psqlrc -v ON_ERROR_STOP=1 \
    -v cashier_id="$BCM_CASHIER_USER_ID" -v sale_id="$BCM_TEST_PENDING_SALE_ID" \
    -v amount="$BCM_TEST_PAYMENT_AMOUNT" -v idem="$BCM_TEST_PAYMENT_IDEMPOTENCY_KEY" >"$out" <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'cashier_id', true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', :'cashier_id', 'role', 'authenticated')::text, true);
SELECT (public.record_sale_payment(:'sale_id'::uuid,'cash',:'amount'::numeric,'pending',:'idem')->>'payment_id');
COMMIT;
SQL
}
run_once "$TMP/a" & P1=$!
run_once "$TMP/b" & P2=$!
wait "$P1"; wait "$P2"
A="$(tail -n 1 "$TMP/a" | tr -d '[:space:]')"; B="$(tail -n 1 "$TMP/b" | tr -d '[:space:]')"
[[ -n "$A" && "$A" == "$B" ]] || { echo 'Concurrent calls did not return the same payment id.' >&2; cat "$TMP/a" "$TMP/b" >&2; exit 1; }
COUNT="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 -v idem="$BCM_TEST_PAYMENT_IDEMPOTENCY_KEY" -f - <<'SQL'
select count(*) from public.sale_payments where idempotency_key=:'idem';
SQL
)"
[[ "$COUNT" == 1 ]] || { echo "Expected exactly one payment row, got $COUNT." >&2; exit 1; }
printf '[CONCURRENCY] PASS: two concurrent requests returned payment %s; exactly one payment row exists.\n' "$A"
printf 'The test leaves one PENDING payment on the disposable fixture sale; do not use a real customer sale.\n'
