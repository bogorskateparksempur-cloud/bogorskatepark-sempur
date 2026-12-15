-- Read-only cross-ledger reconciliation. Requires representative staging data;
-- zero-row checks are reported as warnings by the caller, not accepted as proof.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
DECLARE
  v_paid_sales bigint;
  v_paid_mismatch bigint;
  v_journal_mismatch bigint;
  v_sale_allocation_mismatch bigint;
  v_stock_mismatch bigint;
  v_return_mismatch bigint;
  v_refund_mismatch bigint;
  v_settlement_mismatch bigint;
  v_provider_fee_mismatch bigint;
  v_all_journal_line_mismatch bigint;
  v_return_stock_mismatch bigint;
  v_return_adjustment_mismatch bigint;
  v_fee_adjustment_mismatch bigint;
BEGIN
  SELECT count(*) INTO v_paid_sales FROM public.sales WHERE status='paid';
  SELECT count(*) INTO v_paid_mismatch
  FROM public.sales s
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(sp.amount) FILTER (WHERE sp.status='paid' AND sp.verified_at IS NOT NULL),0)
      + coalesce(sum(sp.amount) FILTER (WHERE sp.status='unknown' AND r.resolution_status='paid'),0) AS verified_total
    FROM public.sale_payments sp
    LEFT JOIN public.sale_payment_reconciliations r ON r.organization_id=sp.organization_id AND r.payment_id=sp.id
    WHERE sp.organization_id=s.organization_id AND sp.sale_id=s.id
  ) p ON true
  WHERE s.status='paid' AND p.verified_total<>s.amount_due;
  IF v_paid_mismatch>0 THEN RAISE EXCEPTION 'Paid sale payment mismatch: %',v_paid_mismatch; END IF;

  SELECT count(*) INTO v_journal_mismatch
  FROM public.sales s
  LEFT JOIN public.journal_entries j ON j.organization_id=s.organization_id AND j.source_type='sale' AND j.source_id=s.id
  WHERE s.status='paid' AND (j.id IS NULL OR j.total_debit<>j.total_credit OR j.status<>'posted'
    OR (SELECT coalesce(sum(debit),0) FROM public.journal_lines jl WHERE jl.organization_id=j.organization_id AND jl.journal_id=j.id)
       <>
       (SELECT coalesce(sum(credit),0) FROM public.journal_lines jl WHERE jl.organization_id=j.organization_id AND jl.journal_id=j.id));
  IF v_journal_mismatch>0 THEN RAISE EXCEPTION 'Paid sale journal mismatch: %',v_journal_mismatch; END IF;

  SELECT count(*) INTO v_sale_allocation_mismatch
  FROM public.sales s
  WHERE s.status='paid' AND (
    abs((SELECT coalesce(sum(sl.brand_entitlement+sl.store_share),0) FROM public.sale_lines sl WHERE sl.organization_id=s.organization_id AND sl.sale_id=s.id)-s.amount_due)>0.0001
    OR coalesce((s.rule_snapshot->>'brand_share_percent')::numeric,0)<>85
    OR coalesce((s.rule_snapshot->>'store_share_percent')::numeric,0)<>15
  );
  IF v_sale_allocation_mismatch>0 THEN RAISE EXCEPTION '85/15 allocation mismatch: %',v_sale_allocation_mismatch; END IF;

  SELECT count(*) INTO v_stock_mismatch
  FROM public.sales s
  WHERE s.status='paid' AND (
    (SELECT coalesce(sum(sl.quantity),0) FROM public.sale_lines sl WHERE sl.organization_id=s.organization_id AND sl.sale_id=s.id)
    <>
    (SELECT coalesce(-sum(ledger.quantity_delta),0) FROM public.stock_ledger ledger WHERE ledger.organization_id=s.organization_id AND ledger.source_type='sale' AND ledger.source_id=s.id::text)
  );
  IF v_stock_mismatch>0 THEN RAISE EXCEPTION 'Paid sale stock posting mismatch: %',v_stock_mismatch; END IF;

  SELECT count(*) INTO v_return_mismatch
  FROM public.customer_returns r
  WHERE r.status IN ('refunded','exchanged') AND (
    r.journal_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.journal_entries j WHERE j.organization_id=r.organization_id AND j.id=r.journal_id AND j.total_debit=j.total_credit)
  );
  IF v_return_mismatch>0 THEN RAISE EXCEPTION 'Finalized return journal mismatch: %',v_return_mismatch; END IF;

  SELECT count(*) INTO v_refund_mismatch
  FROM public.customer_returns r
  LEFT JOIN public.customer_refund_payouts p ON p.organization_id=r.organization_id AND p.return_id=r.id
  WHERE r.status IN ('refunded','exchanged') AND (p.id IS NULL OR p.amount<>r.refund_amount OR p.amount<=0 OR p.journal_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.journal_entries j WHERE j.organization_id=p.organization_id AND j.id=p.journal_id AND j.total_debit=j.total_credit));
  IF v_refund_mismatch>0 THEN RAISE EXCEPTION 'Refund payout mismatch: %',v_refund_mismatch; END IF;

  SELECT count(*) INTO v_settlement_mismatch
  FROM public.brand_settlements s
  WHERE s.status='paid' AND (s.journal_id IS NULL OR nullif(btrim(s.payment_reference),'') IS NULL OR nullif(btrim(s.payment_evidence_path),'') IS NULL
    OR abs(s.total_due-(s.brand_payable+s.other_adjustments+s.compensation_payable-s.transaction_fees-s.post_settlement_fee_adjustments-s.return_adjustments))>0.0001
    OR abs(s.brand_payable-(SELECT coalesce(sum(l.brand_entitlement),0) FROM public.brand_settlement_lines l WHERE l.organization_id=s.organization_id AND l.settlement_id=s.id))>0.0001
    OR NOT EXISTS(SELECT 1 FROM public.journal_entries j WHERE j.organization_id=s.organization_id AND j.id=s.journal_id AND j.total_debit=j.total_credit));
  IF v_settlement_mismatch>0 THEN RAISE EXCEPTION 'Paid settlement mismatch: %',v_settlement_mismatch; END IF;

  SELECT count(*) INTO v_provider_fee_mismatch
  FROM public.provider_fee_adjustments f
  WHERE f.status='applied' AND (f.journal_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.journal_entries j WHERE j.organization_id=f.organization_id AND j.id=f.journal_id AND j.total_debit=j.total_credit));
  IF v_provider_fee_mismatch>0 THEN RAISE EXCEPTION 'Applied provider fee journal mismatch: %',v_provider_fee_mismatch; END IF;

  SELECT count(*) INTO v_all_journal_line_mismatch
  FROM public.journal_entries j
  WHERE j.status='posted' AND (
    (SELECT coalesce(sum(l.debit),0) FROM public.journal_lines l WHERE l.organization_id=j.organization_id AND l.journal_id=j.id)<>j.total_debit
    OR (SELECT coalesce(sum(l.credit),0) FROM public.journal_lines l WHERE l.organization_id=j.organization_id AND l.journal_id=j.id)<>j.total_credit
  );
  IF v_all_journal_line_mismatch>0 THEN RAISE EXCEPTION 'Journal line/header mismatch: %',v_all_journal_line_mismatch; END IF;

  SELECT count(*) INTO v_return_stock_mismatch
  FROM public.customer_return_lines rl
  JOIN public.customer_returns r ON r.organization_id=rl.organization_id AND r.id=rl.return_id
  WHERE r.status IN ('approved_pending_payout','refunded','exchanged')
    AND (rl.restocked_qty+rl.quarantined_qty<>rl.quantity
      OR rl.restocked_qty<>(SELECT coalesce(sum(a.quantity),0) FROM public.customer_return_stock_allocations a WHERE a.organization_id=rl.organization_id AND a.return_line_id=rl.id));
  IF v_return_stock_mismatch>0 THEN RAISE EXCEPTION 'Return stock allocation mismatch: %',v_return_stock_mismatch; END IF;

  SELECT count(*) INTO v_return_adjustment_mismatch
  FROM public.brand_return_adjustments a
  WHERE abs(a.applied_amount-(SELECT coalesce(sum(l.amount),0) FROM public.brand_settlement_return_adjustment_lines l WHERE l.organization_id=a.organization_id AND l.adjustment_id=a.id))>0.0001
    OR (a.status='applied' AND abs(a.applied_amount-a.amount)>0.0001);
  IF v_return_adjustment_mismatch>0 THEN RAISE EXCEPTION 'Brand return settlement adjustment mismatch: %',v_return_adjustment_mismatch; END IF;

  SELECT count(*) INTO v_fee_adjustment_mismatch
  FROM public.provider_fee_adjustments f
  WHERE f.status='applied' AND abs(f.fee_amount-(SELECT coalesce(sum(l.amount),0) FROM public.brand_settlement_fee_adjustment_lines l WHERE l.organization_id=f.organization_id AND l.adjustment_id=f.id))>0.0001;
  IF v_fee_adjustment_mismatch>0 THEN RAISE EXCEPTION 'Provider fee settlement adjustment mismatch: %',v_fee_adjustment_mismatch; END IF;

  RAISE NOTICE 'RECONCILIATION PASS: paid_sales=%, payment_mismatch=0, sale_journal_mismatch=0, allocation_mismatch=0, stock_mismatch=0, return_mismatch=0, refund_mismatch=0, settlement_mismatch=0, provider_fee_mismatch=0, journal_line_mismatch=0, return_stock_mismatch=0, return_adjustment_mismatch=0, fee_adjustment_mismatch=0',v_paid_sales;
  IF v_paid_sales=0 THEN RAISE NOTICE 'WARNING: no paid sales exist; transaction reconciliation is structurally checked but not evidenced by representative transactions'; END IF;
END $$;
ROLLBACK;
