#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to a disposable staging database}"
: "${BCM_STAGING_CONFIRM:?Set BCM_STAGING_CONFIRM=YES after verifying staging}"
: "${BCM_CASHIER_USER_ID:?Existing cashier auth.users UUID required}"
: "${BCM_TEST_SALE_ID_A:?First disposable pending-payment sale UUID required}"
: "${BCM_TEST_SALE_ID_B:?Second disposable pending-payment sale UUID required}"
: "${BCM_TEST_IDEMPOTENCY_KEY_A:?First unique idempotency key required}"
: "${BCM_TEST_IDEMPOTENCY_KEY_B:?Second unique idempotency key required}"
: "${BCM_TEST_PAYMENT_AMOUNT:?Positive payment amount required}"
: "${BCM_TEST_PROVIDER_REFERENCE:?Unique provider transaction reference required}"
: "${BCM_TEST_TENDER_TYPE:=qris}"
[[ "$BCM_STAGING_CONFIRM" == YES ]] || { echo 'Refusing: staging confirmation missing.' >&2; exit 2; }
[[ "$BCM_TEST_SALE_ID_A" != "$BCM_TEST_SALE_ID_B" ]] || { echo 'Two distinct sale fixtures are required.' >&2; exit 2; }
for key in "$BCM_TEST_IDEMPOTENCY_KEY_A" "$BCM_TEST_IDEMPOTENCY_KEY_B"; do
  [[ ${#key} -ge 16 && ${#key} -le 160 ]] || { echo 'Idempotency keys must be 16-160 characters.' >&2; exit 2; }
done
[[ "$BCM_TEST_IDEMPOTENCY_KEY_A" != "$BCM_TEST_IDEMPOTENCY_KEY_B" ]] || { echo 'Use two distinct idempotency keys.' >&2; exit 2; }
[[ "$BCM_TEST_TENDER_TYPE" =~ ^(edc|qris|bank_transfer|e_wallet|virtual_account)$ ]] || { echo 'Use a non-cash tender supported by the payment engine.' >&2; exit 2; }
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
[[ -n "$(printf '%s' "$BCM_TEST_PROVIDER_REFERENCE" | tr -d '[:space:]')" ]] || { echo 'Provider reference must not be blank.' >&2; exit 2; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
PRE="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 \
  -v sale_a="$BCM_TEST_SALE_ID_A" -v sale_b="$BCM_TEST_SALE_ID_B" \
  -v cashier_id="$BCM_CASHIER_USER_ID" -v amount="$BCM_TEST_PAYMENT_AMOUNT" \
  -v idem_a="$BCM_TEST_IDEMPOTENCY_KEY_A" -v idem_b="$BCM_TEST_IDEMPOTENCY_KEY_B" \
  -v provider_ref="$BCM_TEST_PROVIDER_REFERENCE" -v tender="$BCM_TEST_TENDER_TYPE" -f - <<'SQL'
select count(*) from public.sales s
join public.cashier_sessions cs on cs.id=s.cashier_session_id and cs.organization_id=s.organization_id
where s.id in (:'sale_a'::uuid, :'sale_b'::uuid)
  and s.organization_id=(select organization_id from public.sales where id=:'sale_a'::uuid)
  and s.status='pending_payment' and s.cashier_user_id=:'cashier_id'::uuid
  and cs.cashier_user_id=:'cashier_id'::uuid and cs.status='open'
  and s.amount_due >= :'amount'::numeric;
SQL
)"
[[ "$PRE" == 2 ]] || { echo 'Fixture rejected: need two distinct pending sales owned by this cashier with open sessions and sufficient amount due.' >&2; exit 2; }
EXISTING="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 \
  -v sale_a="$BCM_TEST_SALE_ID_A" -v sale_b="$BCM_TEST_SALE_ID_B" \
  -v idem_a="$BCM_TEST_IDEMPOTENCY_KEY_A" -v idem_b="$BCM_TEST_IDEMPOTENCY_KEY_B" \
  -v provider_ref="$BCM_TEST_PROVIDER_REFERENCE" -v tender="$BCM_TEST_TENDER_TYPE" -f - <<'SQL'
select
  (select count(*) from public.sale_payments where idempotency_key in (:'idem_a',:'idem_b'))
  +
  (select count(*) from public.sale_payments sp join public.sales s on s.id=sp.sale_id and s.organization_id=sp.organization_id
    where s.organization_id=(select organization_id from public.sales where id=:'sale_a'::uuid)
      and sp.tender_type=:'tender'
      and lower(btrim(sp.provider_reference))=lower(btrim(:'provider_ref')));
SQL
)"
[[ "$EXISTING" == 0 ]] || { echo 'Use fresh sale fixtures, idempotency keys and provider reference.' >&2; exit 2; }
run_once() {
  local sale="$1" idem="$2" output="$3"
  python3 scripts/pg-run.py DATABASE_URL -- psql -XAtq --no-psqlrc -v ON_ERROR_STOP=1 \
    -v cashier_id="$BCM_CASHIER_USER_ID" -v sale_id="$sale" \
    -v amount="$BCM_TEST_PAYMENT_AMOUNT" -v idem="$idem" \
    -v tender="$BCM_TEST_TENDER_TYPE" -v provider_ref="$BCM_TEST_PROVIDER_REFERENCE" >"$output" 2>&1 <<'SQL'
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'cashier_id', true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', :'cashier_id', 'role', 'authenticated')::text, true);
SELECT public.record_sale_payment(:'sale_id'::uuid, :'tender', :'amount'::numeric, 'unknown', :'idem', NULL, :'provider_ref', NULL, NULL);
COMMIT;
SQL
}
set +e
run_once "$BCM_TEST_SALE_ID_A" "$BCM_TEST_IDEMPOTENCY_KEY_A" "$TMP/a" & P1=$!
run_once "$BCM_TEST_SALE_ID_B" "$BCM_TEST_IDEMPOTENCY_KEY_B" "$TMP/b" & P2=$!
wait "$P1"; A_STATUS=$?
wait "$P2"; B_STATUS=$?
set -e
# Query both fixture IDs explicitly after both competing transactions have completed.
COUNT="$(python3 scripts/pg-run.py DATABASE_URL -- psql -XAt --no-psqlrc -v ON_ERROR_STOP=1 \
  -v sale_a="$BCM_TEST_SALE_ID_A" -v sale_b="$BCM_TEST_SALE_ID_B" \
  -v tender="$BCM_TEST_TENDER_TYPE" -v provider_ref="$BCM_TEST_PROVIDER_REFERENCE" -f - <<'SQL'
select count(*) from public.sale_payments sp
join public.sales s on s.id=sp.sale_id and s.organization_id=sp.organization_id
where s.id in (:'sale_a'::uuid, :'sale_b'::uuid)
  and sp.tender_type=:'tender'
  and lower(btrim(sp.provider_reference))=lower(btrim(:'provider_ref'));
SQL
)"
[[ "$COUNT" == 1 ]] || { echo "Expected exactly one payment row for the shared provider reference; found $COUNT." >&2; cat "$TMP/a" "$TMP/b" >&2; exit 1; }
if [[ $A_STATUS -eq 0 && $B_STATUS -eq 0 ]] || [[ $A_STATUS -ne 0 && $B_STATUS -ne 0 ]]; then
  echo 'Expected exactly one concurrent request to succeed and one to be rejected by the database uniqueness guard.' >&2
  cat "$TMP/a" "$TMP/b" >&2
  exit 1
fi
printf '[PROVIDER REFERENCE CONCURRENCY] PASS: one request succeeded, one was rejected, and exactly one payment row owns the shared reference.\n'
printf 'The winning payment remains UNKNOWN on a disposable fixture and must be reconciled before fixture reuse.\n'
