# Security hygiene repair — historical checkpoint (superseded 2026-12-16)

The trigger-function privilege hardening is now part of ordered migration 025.
Migration 026 adds the database single-active-store invariant. See
`SECURITY_AUDIT.md` and `VALIDATION_CONTINUATION_2026-12-16.md` for current source
findings and verification.

No production database migration was executed. PostgreSQL replay, trigger behavior,
RLS, payment concurrency and restore acceptance remain unverified.
