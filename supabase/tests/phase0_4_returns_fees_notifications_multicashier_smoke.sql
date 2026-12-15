-- Run after all migrations on a disposable Supabase project with test users.
-- This smoke suite verifies schema contracts and grants without manufacturing business transactions.
do $$
begin
 if not exists(select 1 from pg_proc where proname='request_customer_return' and pg_get_function_identity_arguments(oid)='p_sale_id uuid, p_return_number text, p_reason text, p_resolution text, p_lines jsonb, p_exchange_sale_id uuid') then raise exception 'Customer return request RPC missing'; end if;
 if not exists(select 1 from pg_proc where proname='approve_customer_return') then raise exception 'Customer return approval RPC missing'; end if;
 if not exists(select 1 from pg_proc where proname='record_customer_refund_payout' and pg_get_function_identity_arguments(oid) like '%p_cashier_session_id uuid%') then raise exception 'Customer refund payout RPC missing'; end if;
 if not exists(select 1 from pg_proc where proname='record_post_settlement_provider_fee') then raise exception 'Post-settlement provider fee RPC missing'; end if;
 if not exists(select 1 from pg_proc where proname='apply_provider_fee_adjustment_to_settlement') then raise exception 'Provider fee settlement application RPC missing'; end if;
 if not exists(select 1 from pg_proc where proname='enqueue_consignment_expiry_notifications') then raise exception 'Scheduled notification job missing'; end if;
 if not exists(select 1 from pg_proc where proname='set_organization_user_access') then raise exception 'User role assignment RPC missing'; end if;
 if not exists(select 1 from pg_class where relname='operational_notifications' and relrowsecurity) then raise exception 'Operational notification RLS is not enabled'; end if;
 if not exists(select 1 from pg_class where relname='customer_returns' and relrowsecurity) then raise exception 'Customer return RLS is not enabled'; end if;
 if not exists(select 1 from pg_class where relname='customer_return_stock_allocations' and relrowsecurity) then raise exception 'Return stock allocation RLS is not enabled'; end if;
 if not exists(select 1 from pg_class where relname='provider_fee_adjustments' and relrowsecurity) then raise exception 'Provider fee adjustment RLS is not enabled'; end if;
 if not exists(select 1 from pg_class where relname='brand_return_adjustments' and relrowsecurity) then raise exception 'Brand return receivable RLS is not enabled'; end if;
 if not exists(select 1 from pg_class where relname='brand_settlement_return_adjustment_lines' and relrowsecurity) then raise exception 'Brand return settlement line RLS is not enabled'; end if;
 if has_table_privilege('anon','public.customer_returns','select') then raise exception 'Anonymous customer return read access must be denied'; end if;
 if has_table_privilege('anon','public.provider_fee_adjustments','select') then raise exception 'Anonymous provider fee adjustment read access must be denied'; end if;
 if has_table_privilege('anon','public.brand_return_adjustments','select') then raise exception 'Anonymous brand return receivable read access must be denied'; end if;
 if has_table_privilege('anon','public.operational_notifications','select') then raise exception 'Anonymous notification read access must be denied'; end if;
 if not has_function_privilege('authenticated','public.open_cashier_session(uuid,numeric,text)','execute') then raise exception 'Authenticated cashier session open RPC grant missing'; end if;
 if has_function_privilege('anon','public.open_cashier_session(uuid,numeric,text)','execute') then raise exception 'Anonymous cashier session RPC must be denied'; end if;
 if not exists(select 1 from pg_class where relname='cashier_sessions' and relrowsecurity) then raise exception 'Cashier session RLS is not enabled'; end if;
 if not exists(select 1 from public.finance_accounts where account_code='2030') then raise exception 'Refund payable account missing'; end if;
 if not exists(select 1 from public.finance_accounts where account_code='1060') then raise exception 'Brand provider-fee receivable account missing'; end if;
 if not exists(select 1 from public.finance_accounts where account_code='1070') then raise exception 'Brand return receivable account missing'; end if;
 if not exists(select 1 from pg_proc where proname='apply_brand_return_adjustment_to_settlement') then raise exception 'Brand return settlement application RPC missing'; end if;
end $$;

-- Explicitly validate no journal can be inserted unbalanced through constraints.
do $$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.journal_entries'::regclass and pg_get_constraintdef(oid) ilike '%total_debit = total_credit%') then raise exception 'Journal balancing constraint missing'; end if;
end $$;

do $$
begin
 if not exists(select 1 from public.role_permissions where role='cashier' and permission_key='sales.operate') then raise exception 'Cashier sales.operate permission missing'; end if;
 if not exists(select 1 from public.role_permissions where role='supervisor' and permission_key='sales.operate') then raise exception 'Supervisor sales.operate permission missing'; end if;
 if not exists(select 1 from public.role_permissions where role='admin' and permission_key='sales.return.approve') then raise exception 'Admin return approval permission missing'; end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='customer_refund_payouts' and column_name='cashier_session_id') then raise exception 'Cash refund session reconciliation column missing'; end if;
 if not has_function_privilege('authenticated','public.record_customer_refund_payout(uuid,text,text,text,uuid)','execute') then raise exception 'Authenticated refund payout RPC grant missing'; end if;
 if has_function_privilege('anon','public.record_customer_refund_payout(uuid,text,text,text,uuid)','execute') then raise exception 'Anonymous refund payout RPC must be denied'; end if;
 if not has_function_privilege('service_role','public.enqueue_consignment_expiry_notifications(date)','execute') then raise exception 'Trusted scheduler service role grant missing'; end if;
 if has_table_privilege('authenticated','public.operational_notifications','insert') then raise exception 'Browser must not insert scheduled notifications directly'; end if;
 if not has_column_privilege('authenticated','public.operational_notifications','read_at','update') then raise exception 'User read_at update grant missing'; end if;
 if has_column_privilege('authenticated','public.operational_notifications','body','update') then raise exception 'User must not edit notification body'; end if;
end $$;
