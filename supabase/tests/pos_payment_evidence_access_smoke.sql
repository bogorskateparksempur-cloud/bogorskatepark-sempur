-- Read-only structural smoke test for POS payment-evidence Storage policies.
DO $$
DECLARE
  v_upload record;
  v_read record;
BEGIN
  SELECT policyname, cmd, roles, with_check
    INTO v_upload
    FROM pg_policies
   WHERE schemaname = 'storage'
     AND tablename = 'objects'
     AND policyname = 'financial_evidence_pos_payment_upload';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing financial_evidence_pos_payment_upload policy';
  END IF;
  IF v_upload.cmd <> 'INSERT' OR NOT ('authenticated' = ANY(v_upload.roles)) THEN
    RAISE EXCEPTION 'POS evidence upload policy must be INSERT for authenticated users';
  END IF;
  IF v_upload.with_check NOT LIKE '%sales.operate%'
     OR v_upload.with_check NOT LIKE '%cashier_user_id%'
     OR v_upload.with_check NOT LIKE '%sale-payment%' THEN
    RAISE EXCEPTION 'POS evidence upload policy is missing permission, cashier ownership, or path scope';
  END IF;

  SELECT policyname, cmd, roles, qual
    INTO v_read
    FROM pg_policies
   WHERE schemaname = 'storage'
     AND tablename = 'objects'
     AND policyname = 'financial_evidence_pos_payment_read';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Missing financial_evidence_pos_payment_read policy';
  END IF;
  IF v_read.cmd <> 'SELECT' OR NOT ('authenticated' = ANY(v_read.roles)) THEN
    RAISE EXCEPTION 'POS evidence read policy must be SELECT for authenticated users';
  END IF;
  IF v_read.qual NOT LIKE '%sales.operate%'
     OR v_read.qual NOT LIKE '%cashier_user_id%'
     OR v_read.qual NOT LIKE '%sale-payment%' THEN
    RAISE EXCEPTION 'POS evidence read policy is missing permission, cashier ownership, or path scope';
  END IF;
END;
$$;
