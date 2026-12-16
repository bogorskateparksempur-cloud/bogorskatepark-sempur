-- BCM Phase 8 continuation: allow internal cashiers to attach evidence to their own POS sale.
-- Brand owners remain external non-users. This policy does not grant payment verification,
-- sale finalization, journal, settlement, or cross-cashier access.

DROP POLICY IF EXISTS financial_evidence_pos_payment_upload ON storage.objects;
CREATE POLICY financial_evidence_pos_payment_upload
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'financial-evidence'
  AND (storage.foldername(name))[1] = public.current_user_org_id()::text
  AND (storage.foldername(name))[2] = 'sale-payment'
  AND public.has_permission('sales.operate')
  AND EXISTS (
    SELECT 1
    FROM public.sales s
    WHERE s.id::text = (storage.foldername(name))[3]
      AND s.organization_id = public.current_user_org_id()
      AND (s.cashier_user_id = auth.uid() OR public.is_owner())
  )
);

DROP POLICY IF EXISTS financial_evidence_pos_payment_read ON storage.objects;
CREATE POLICY financial_evidence_pos_payment_read
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'financial-evidence'
  AND (storage.foldername(name))[1] = public.current_user_org_id()::text
  AND (storage.foldername(name))[2] = 'sale-payment'
  AND public.has_permission('sales.operate')
  AND EXISTS (
    SELECT 1
    FROM public.sales s
    WHERE s.id::text = (storage.foldername(name))[3]
      AND s.organization_id = public.current_user_org_id()
      AND (s.cashier_user_id = auth.uid() OR public.is_owner())
  )
);

-- Intentionally no UPDATE/DELETE policy: evidence is append-only.
-- Existing owner-only financial_evidence policies remain for other finance evidence paths.
