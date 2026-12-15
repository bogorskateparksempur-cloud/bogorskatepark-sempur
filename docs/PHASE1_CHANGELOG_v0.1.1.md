# Phase 1 changelog — v0.1.1

Date: 14 December 2026

## Changes
- Hardened login against thrown network/auth errors; busy state always clears.
- Hardened initial session restoration; rejected session lookup no longer strands the UI on the boot screen.
- Hardened logout busy-state cleanup.
- Updated package/UI version to 0.1.1.

## Not claimed
- No successful npm install, full TypeScript typecheck, Vite production build, Supabase migration, RLS integration test, browser QA, or Android device QA is claimed.
- No deployment or production data connection has occurred.

## Next release gate
Install dependencies in a package-registry-enabled environment, generate a lockfile, run typecheck/build, then test the migration and RLS on a disposable Supabase project. Only after Phase 1 passes its gate should Brand & Owner and Product & SKU tables be added.
