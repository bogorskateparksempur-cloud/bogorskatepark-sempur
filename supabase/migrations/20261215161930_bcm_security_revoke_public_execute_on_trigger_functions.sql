-- Restrict trigger-only SECURITY DEFINER functions from direct API invocation.
-- These functions remain executable by their owning trigger context.
REVOKE EXECUTE ON FUNCTION public.audit_row_change() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.audit_row_change() FROM anon;
REVOKE EXECUTE ON FUNCTION public.enforce_open_cashier_session_for_cash_payment() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.enforce_open_cashier_session_for_cash_payment() FROM anon;
REVOKE EXECUTE ON FUNCTION public.enforce_open_cashier_session_for_sale() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.enforce_open_cashier_session_for_sale() FROM anon;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM anon;
