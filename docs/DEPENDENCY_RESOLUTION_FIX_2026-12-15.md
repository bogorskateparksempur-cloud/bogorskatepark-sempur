# BCM dependency resolution note — 2026-12-15

The GitHub Actions log previously failed because a transitive dependency requested `@babel/helpers@^7.29.20`, a range that did not resolve in the npm registry.

This package pins the Babel 7 line using npm overrides:

- `@babel/core`: `7.29.19`
- `@babel/helpers`: `7.29.15`

These exact releases were checked against the npm package version listings on 2026-12-15. The override is a targeted dependency-resolution mitigation; it is not a substitute for a registry-backed clean install.

## Still required before production

1. Run a clean `npm install --no-audit --no-fund` on GitHub Actions or another machine with npm registry access.
2. Confirm `npm run build` completes with the pinned project toolchain.
3. Commit the generated `package-lock.json` only after a successful install, then switch CI to `npm ci`.
4. Replay and test the SQL migrations in a dedicated staging database, including RLS, concurrency/idempotency, financial reconciliation, and backup/restore.

No database migration, production deployment, or live service change is performed by preparing this archive.
