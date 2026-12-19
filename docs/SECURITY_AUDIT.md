# BCM Security Audit — corrected internal operating boundary

> Historical checkpoint (2026-12-16, v0.7.22 / POS v0.18.1): counts, test results and revision numbers below describe that supplied baseline, not the current v0.7.23 source. See `RELEASE_REPORT_v0.7.23.md`, `TEST_EXECUTION_v0.7.23.md` and `AUDIT_ARSITEKTUR_CLONING_BCM_2026-12-19.md` for the current status.

Audit date: 2026-12-16  
Source baseline: BCM Core/Management v0.7.22 and BCM POS v0.18.1.

## Product access decision (confirmed)

BCM is an **internal store operations and finance system**. Authorized BCM staff use Management and POS to record and monitor store activity. Individual Brand owners are external business counterparties represented by Brand master/contact and consignment records; they are **not BCM application users** and must not receive login accounts, portal access, or access to internal transactions, inventory, reports, accounting, or settlement screens.

The database role named `owner` means the authorized owner-level user of the BCM organization/store. It does **not** mean an individual owner of a consigned Brand. Keep that distinction explicit in requirements, UI labels, onboarding, access control, and audit reports.

## Source-level evidence

- `user_profiles` links authenticated users to a BCM `organization_id` and an internal role: `owner`, `admin`, `supervisor`, `cashier`, or `staff` (migration 001).
- `brand_owners` stores Brand contact/master data (`full_name`, `phone`, `email`, `identity_note`, `is_active`) and is linked to `brands.owner_id` (migration 002). It is not an Auth account mapping.
- Brand/catalog administration and sensitive finance records are organization-scoped and protected by RLS and permission/RPC checks in the supplied migrations.
- POS reads the operational catalog and canonical Core sales/inventory models. It does not query `brand_owners` or `brand_settlement_accounts`.
- The source contains no Brand-owner login or external portal. This is intentional and **not a release gap** under the confirmed product scope.

## Security findings

### SEC-01 — Internal role and permission enforcement needs live verification

**Priority: HIGH / production acceptance gate**

The source defines internal roles and permission keys. Source tests and static SQL parsing cannot prove that the live Supabase project has the expected users, role assignments, RLS policies, grants, and SECURITY DEFINER behavior. Execute the RLS role matrix with distinct internal BCM accounts (owner, admin, supervisor, cashier, staff) and negative cross-organization fixtures on disposable staging.

### SEC-02 — Brand-owner external access is out of scope

**Status: NOT A DEFECT / NO IMPLEMENTATION REQUIRED**

Do not add Auth-user-to-Brand mapping, Brand-owner invitations, Brand-scoped portal routes, external Brand-owner sessions, or external access to settlement/bank/report data unless the product owner explicitly changes this requirement. `brand_owners` remains internal master/contact data used by BCM staff.

### SEC-03 — One active outlet invariant

Migration 026 adds a duplicate-active-outlet preflight and a unique partial index per organization. Source verification passes, but staging replay and actual data preflight have not been run. The migration intentionally fails closed if existing duplicate active outlets are found.

### SEC-04 — SECURITY DEFINER trigger function EXECUTE hygiene

Migration 025 revokes PUBLIC/anon execution on trigger-only functions. This is source-patched; PostgreSQL behavior must be verified after staging replay.

### SEC-05 — POS printer bridge credential persistence

POS v0.18.1 removes restoration/persistence of the printer bridge bearer token in browser storage. Runtime browser/device verification remains outstanding; the cashier must re-enter the token after reload.

### SEC-06 — Reproducible dependency installation and real build

Neither app currently ships a `package-lock.json`. Real dependency-backed typecheck/build is therefore not verified. Generate lockfiles from the pinned manifests in a network-enabled controlled environment, then prove clean `npm ci`, real typecheck, and production build for each app. Do not fabricate lock data.

## Controls observed in source

- Frontend environment templates use Supabase URL and anon key; no service-role key is embedded in client code.
- POS checkout uses canonical Core RPCs; POS does not directly write stock, payment ledger, journals, or settlement records.
- Non-cash payment remains unresolved/unknown until trusted reconciliation; a screenshot or client-side success signal does not independently confirm payment.
- Offline mode does not finalize sales, consume stock, or post journals.
- Payment idempotency payload binding and provider-reference collision protections exist in Core migrations 019–024.
- SQL static audit reports 27 migrations, 60/60 public tables with RLS, 0 static errors and 0 static warnings. This is source parsing, not live authorization proof.

## Required production security acceptance

1. Replay migrations 001–026 on a disposable PostgreSQL/Supabase staging project.
2. Execute all 25 SQL smoke files and resolve any failures.
3. Run internal-role RLS/RPC matrix for owner/admin/supervisor/cashier/staff, including inactive users and cross-organization denial.
4. Verify that no Brand-owner external login/portal route or policy is introduced; do not test or provision Brand owners as users.
5. Test payment idempotency, provider-reference concurrency, financial reconciliation, and stock exactly-once behavior.
6. Verify private Storage access for payment evidence and receipts.
7. Complete dependency-backed typecheck/build, browser authentication checks, and POS device/printer acceptance.

## Release decision

**Development/source-audit candidate only — NOT production-approved.** No live database, deployment, or production data was changed in this audit pass.
