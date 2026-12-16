# BCM Management System v0.7.22 — source package manifest (corrected scope)

- Source baseline: BCM Management System/Core v0.7.22.
- Ordered migrations: 001–027 (27 files).
- SQL smoke inventory: 25 files.
- Automated source tests: 139 passed, 0 failed.
- Static SQL audit: 0 errors, 0 warnings (source-level only).
- Offline proxy typecheck: 0 diagnostics (stub declarations; not authoritative).
- Full dependency-backed typecheck/build: blocked; required dependencies are absent and package-lock is not included.
- PostgreSQL replay, RLS, concurrency, reconciliation, backup/restore, browser/device and printer acceptance: not run.
- Migration 026 preflights multiple active outlets and then enforces at most one active outlet per organization.
- POS contract schema floor: 25; 85:15 allocation unchanged.
- BCM POS is a separate frontend repository/site and release; Core shares Supabase contracts but does not bundle POS source or build output.
- Product boundary: internal BCM staff only. Individual Brand owners do not log in or access the application. `brand_owners` is internal contact/master data; `user_profiles.role='owner'` is an internal BCM organization role.
- No production data or deployment was modified.

This is a complete source delivery candidate, not a production-approved release.
