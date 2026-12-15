\set ON_ERROR_STOP on
SELECT jsonb_build_object(
  'organizations',(SELECT count(*) FROM public.organizations),
  'outlets',(SELECT count(*) FROM public.outlets),
  'profiles',(SELECT count(*) FROM public.user_profiles),
  'sales',(SELECT count(*) FROM public.sales),
  'paid_sales',(SELECT count(*) FROM public.sales WHERE status='paid'),
  'paid_sales_amount',(SELECT coalesce(sum(amount_due),0) FROM public.sales WHERE status='paid'),
  'payments',(SELECT count(*) FROM public.sale_payments),
  'stock_ledger',(SELECT count(*) FROM public.stock_ledger),
  'journals',(SELECT count(*) FROM public.journal_entries),
  'journal_debit',(SELECT coalesce(sum(total_debit),0) FROM public.journal_entries WHERE status='posted'),
  'journal_credit',(SELECT coalesce(sum(total_credit),0) FROM public.journal_entries WHERE status='posted'),
  'returns',(SELECT count(*) FROM public.customer_returns),
  'refund_payouts',(SELECT count(*) FROM public.customer_refund_payouts),
  'settlements',(SELECT count(*) FROM public.brand_settlements),
  'provider_fee_adjustments',(SELECT count(*) FROM public.provider_fee_adjustments),
  'migrations',(SELECT count(*) FROM supabase_migrations.schema_migrations)
)::text;
