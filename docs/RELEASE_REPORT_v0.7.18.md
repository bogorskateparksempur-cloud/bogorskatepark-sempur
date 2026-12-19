# BCM Core v0.7.18 — Working Source Repair Report

- Fixed migration chain inconsistency by placing the trigger-function privilege hardening in ordered migration 025 and updating release gates.
- Added migration 026 to enforce at most one active outlet per organization, with a fail-closed duplicate preflight.
- Advanced the POS contract floor to schema revision 25 and required the single-active-store capability.
- Updated standalone POS to v0.18.0 and aligned its contract check.
- Core source tests: 129/129 PASS.
- POS source tests: 46/46 PASS.
- Static SQL audit: 0 errors, 0 warnings.
- Production build, live database replay, RLS/concurrency, browser/device and printer acceptance: BLOCKED / NOT RUN.

This is not a production release. No production database, GitHub repository or Netlify site was modified.
