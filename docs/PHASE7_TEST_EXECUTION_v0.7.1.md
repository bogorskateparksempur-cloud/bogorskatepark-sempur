# Phase 7 test execution — v0.7.1

## Automated source tests
Run `npm test`. Latest result: **54 passed, 0 failed**. The suite verifies route separation, server-authoritative checkout, stable offline idempotency, IndexedDB queue semantics, conflict handling, barcode lookup, paid-only receipt eligibility, append-only print/reprint audit, existing cashier-session rules, and the database 85/15 allocation contract.

## Syntax check
The changed TSX and TypeScript source files were transpiled with the globally available TypeScript compiler in the build environment. This checks parser/transpilation syntax only; it is not a full semantic typecheck or production build.

## Not executed / blocked
- `npm run typecheck` was attempted but is blocked because `react`, `@supabase/supabase-js`, `lucide-react` and their type declarations are missing from this runtime. A full `npm run build` cannot be truthfully reported as passed in this environment.
- Supabase migrations and SQL smoke tests against disposable PostgreSQL/Supabase.
- Browser integration, offline/reconnect race testing, browser storage quota/eviction testing.
- Physical barcode scanner, thermal printer, print dialog and paper-size QA.
- RLS role matrix, concurrent cashier sessions, duplicate submission/replay and real payment reconciliation.

Do not treat missing tests as passed. Phase 7 remains NOT production accepted until these gates pass.
