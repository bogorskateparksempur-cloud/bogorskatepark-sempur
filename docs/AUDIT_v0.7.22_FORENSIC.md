# BCM v0.7.22 Forensic Change Audit

## Inputs and scope

Reviewed the supplied Core v0.7.21 source and dual-application bundle, then prepared the Core v0.7.22 source increment. The source ZIPs passed CRC checks. Core and POS are separate clients over one BCM Core/Supabase authority.

## Confirmed business boundary

BCM is for internal BCM store management and finance staff. Brand owners do not log in or access internal systems. `brand_owners` is internal contact/master data. The internal role `owner` is not an individual Brand owner.

## Material issue found and addressed in source

POS already uploads non-cash payment evidence to the private `financial-evidence` bucket. The supplied Core migration chain had owner-only upload/read policies for that bucket, while the POS package carried a separate unpromoted proposal for cashier evidence access. This meant a normal cashier could be blocked from uploading evidence.

Core v0.7.22 promotes that policy into migration 027. The new policy requires `sales.operate`, the current organization folder, `sale-payment` path, and a sale owned by the authenticated cashier (or internal organization owner). It does not grant payment verification, sale finalization, journal, settlement, update or delete authority.

## Other corrections

- Removed the false Brand-owner portal release blocker from current audit/roadmap documents.
- Added manual event capture / automatic downstream processing operating contract.
- Updated staging runner, migration verifier and tests for 27 migrations / 25 SQL smoke files.
- Added regression coverage for the payment-evidence access policy and Brand-owner no-access boundary.

## Verification

- Core Node tests: 139 passed / 0 failed.
- POS Node tests: 55 passed / 0 failed.
- SQL static audit: 0 errors / 0 warnings; 27 migrations, 901 parsed statements, 60/60 tables with RLS, 79 policies.
- Migration inventory verifier: PASS.
- Offline proxy typechecks: 0 diagnostics using stub declarations only.

## Remaining blockers

No lockfiles or dependency-backed build; no PostgreSQL/Supabase replay or SQL smoke execution; no live RLS/Storage test; no concurrency/reconciliation/backup restore; no browser, Realtime or physical printer acceptance. Do not call this production-ready.
