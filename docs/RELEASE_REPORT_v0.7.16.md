# BCM Management System — v0.7.16 implementation report

## Scope
Authentication/Supabase failure resilience and backend availability diagnostics. Existing POS, payment, stock, ledger, settlement, and historical financial logic was not changed. The Brand 85% / Store 15% invariant is unchanged.

## Implemented
- 12-second bounded Supabase session bootstrap and password-login requests.
- Auth-state listener registration and cleanup.
- Actionable login error mapping for invalid credentials, unconfirmed email, rate limiting, timeout, and network failure.
- Separate `unavailable` state for user-profile verification failures; a temporary database outage no longer looks like a permission denial. Missing-table and RLS/permission failures now have distinct guidance.
- Retry controls for session and profile checks.
- Explicit fail-closed configuration message when `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` is missing at build time.
- No local/demo bypass for production operational data.

## Additional v0.7.16 implementation
- Authenticated workspace has a read-only database health check with an 8-second timeout.
- Status distinguishes browser offline, backend unreachable, and access/configuration problems.
- Rechecks on explicit request, browser online/offline events, and tab visibility return; no periodic keep-alive traffic is generated.
- Provides specific guidance for HTTP 540 paused-project and HTTP 402 usage/billing signals when exposed by the SDK response.
- Added a Supabase Free recovery runbook, including post-resume validation and backup/restore cautions.

## Verification performed
- `node --test tests/*.test.mjs`: **97 passed, 0 failed**.
- `npm run verify:migrations`: **PASS** — 24 ordered migrations, 23 SQL smoke files inventoried.
- `npm run typecheck` / `npm run build`: **BLOCKED** — dependencies are not installed (`react`, `@supabase/supabase-js`, `lucide-react` and corresponding type packages unavailable); not claimed as a source failure or a pass.
- `npm run build`: **BLOCKED** for the same missing dependency environment.
- PostgreSQL replay, real RLS roles, staging concurrency, live Supabase Auth/email, Netlify deployment, and browser/device acceptance: **NOT VERIFIED**.

## Deployment requirement
Ensure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are configured in the production build environment and trigger a fresh deployment after changes. Only the public publishable/anon key belongs in Vite variables. Never expose service-role credentials to the browser.


## v0.7.16 — Backend health diagnostics
- Added a read-only `user_profiles` connectivity check with an 8-second timeout.
- Added online/offline/visibility recovery listeners and manual recheck.
- Added actionable messaging for Supabase paused-project (HTTP 540) and usage/billing (HTTP 402) responses when status/code metadata is available.
- Added Supabase Free recovery runbook and explicit warning that periodic browser pings are not a reliable anti-pause strategy.
- No database migrations or financial data changes.
- Verification: 97/97 Node contract tests and migration inventory verification pass. Dependency-based TypeScript/build verification is blocked in this workspace because `node_modules` is empty and the archive contains no lockfile. Live Supabase, RLS, SMTP, Netlify, PostgreSQL replay, and backup/restore drills remain external acceptance gates.
