-- Extend cross-table provider-reference protection to UPDATE operations.
-- This closes a bypass where an existing payment/reconciliation row could be
-- edited to claim a reference already owned by another payment.
-- No historical rows are rewritten by this migration.

drop trigger if exists sale_payments_cross_table_provider_reference_guard on public.sale_payments;
create trigger sale_payments_cross_table_provider_reference_guard
before insert or update on public.sale_payments
for each row execute function public.guard_cross_table_provider_reference();

drop trigger if exists sale_payment_reconciliations_cross_table_provider_reference_guard on public.sale_payment_reconciliations;
create trigger sale_payment_reconciliations_cross_table_provider_reference_guard
before insert or update on public.sale_payment_reconciliations
for each row execute function public.guard_cross_table_provider_reference();

comment on trigger sale_payments_cross_table_provider_reference_guard on public.sale_payments is
  'Prevents INSERT or UPDATE from claiming a provider reference already assigned to another payment.';
comment on trigger sale_payment_reconciliations_cross_table_provider_reference_guard on public.sale_payment_reconciliations is
  'Prevents INSERT or UPDATE from claiming a provider reference already assigned to another payment.';
