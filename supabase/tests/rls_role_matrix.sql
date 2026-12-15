-- Parameterized, read-only RLS/permission matrix. Run once per role with psql:
-- psql "$DATABASE_URL" -v test_uid=... -v expected_role=owner -f this_file
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'test_uid', true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', :'test_uid', 'role', 'authenticated')::text, true);
SELECT set_config('bcm.expected_role', :'expected_role', true);
SELECT set_config('bcm.other_org_uid', :'other_org_uid', true);
SELECT set_config('bcm.other_org_id', :'other_org_id', true);
DO $$
DECLARE
  v_expected text := current_setting('bcm.expected_role', true);
  v_role text := public.current_user_role();
  v_org uuid := public.current_user_org_id();
  v_profiles bigint;
  v_orgs bigint;
  v_outlets bigint;
  v_permissions bigint;
  v_other_profiles bigint;
  v_other_orgs bigint;
  v_other_outlets bigint;
BEGIN
  -- Expected role is injected safely by the runner through a transaction-local setting.
  IF v_expected IS NULL THEN RAISE EXCEPTION 'bcm.expected_role is required'; END IF;
  IF v_role IS DISTINCT FROM v_expected THEN RAISE EXCEPTION 'Role mismatch: expected %, got %',v_expected,v_role; END IF;
  IF v_org IS NULL THEN RAISE EXCEPTION 'User has no active organization profile'; END IF;
  SELECT count(*) INTO v_orgs FROM public.organizations;
  IF v_orgs <> 1 THEN RAISE EXCEPTION 'RLS organization isolation expected 1 visible organization, got %',v_orgs; END IF;
  SELECT count(*) INTO v_outlets FROM public.outlets WHERE organization_id=v_org;
  IF v_outlets < 1 THEN RAISE EXCEPTION 'No outlet visible in caller organization'; END IF;
  SELECT count(*) INTO v_other_profiles FROM public.user_profiles WHERE user_id=current_setting('bcm.other_org_uid')::uuid;
  SELECT count(*) INTO v_other_orgs FROM public.organizations WHERE id=current_setting('bcm.other_org_id')::uuid;
  SELECT count(*) INTO v_other_outlets FROM public.outlets WHERE organization_id=current_setting('bcm.other_org_id')::uuid;
  IF v_other_profiles<>0 OR v_other_orgs<>0 OR v_other_outlets<>0 THEN RAISE EXCEPTION 'Cross-organization RLS leak detected'; END IF;
  SELECT count(*) INTO v_profiles FROM public.user_profiles;
  IF v_expected='owner' THEN
    IF v_profiles < 4 THEN RAISE EXCEPTION 'Owner fixture must see at least the four role profiles; visible=%',v_profiles; END IF;
    SELECT count(*) INTO v_permissions FROM public.permission_catalog;
    IF v_permissions < 1 THEN RAISE EXCEPTION 'Owner cannot read permission catalog'; END IF;
  ELSE
    IF v_profiles <> 1 THEN RAISE EXCEPTION '% should only read own profile; visible profiles=%',v_expected,v_profiles; END IF;
    SELECT count(*) INTO v_permissions FROM public.permission_catalog;
    IF v_permissions <> 0 THEN RAISE EXCEPTION '% unexpectedly reads owner-only permission catalog',v_expected; END IF;
    SELECT count(*) INTO v_permissions FROM public.role_permissions;
    IF v_permissions <> 0 THEN RAISE EXCEPTION '% unexpectedly reads owner-only role permissions',v_expected; END IF;
  END IF;

  IF NOT public.has_permission('workspace.read') THEN RAISE EXCEPTION '% missing workspace.read',v_expected; END IF;
  IF public.has_permission('sales.operate') IS DISTINCT FROM (v_expected IN ('owner','cashier')) THEN
    RAISE EXCEPTION 'Unexpected sales.operate grant for %',v_expected;
  END IF;
  IF public.has_permission('finance.settlement.manage') IS DISTINCT FROM (v_expected='owner') THEN
    RAISE EXCEPTION 'Unexpected finance.settlement.manage grant for %',v_expected;
  END IF;
  IF public.has_permission('sales.reverse.approve') IS DISTINCT FROM (v_expected='owner') THEN
    RAISE EXCEPTION 'Unexpected sales.reverse.approve grant for %',v_expected;
  END IF;
  IF public.has_permission('sales.reverse.request') IS DISTINCT FROM (v_expected IN ('owner','supervisor','cashier')) THEN
    RAISE EXCEPTION 'Unexpected sales.reverse.request grant for %',v_expected;
  END IF;
END $$;
ROLLBACK;
