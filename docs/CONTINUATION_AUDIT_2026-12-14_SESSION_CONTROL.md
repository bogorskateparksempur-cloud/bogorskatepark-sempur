# BCM continuation — cashier session control

## Implemented in source
- Added migration `202612140013_cashier_session_control.sql` with `cashier_sessions`, one-open-session uniqueness, RLS, owner-only open/close RPCs, audit trigger, and database enforcement triggers.
- Sales UI can open a session with opening cash, bind drafts to the active session, and close the session with a physical cash count.
- Expected cash is computed from opening float plus verified cash payments associated with sales in that session; the database records cash variance.
- A session cannot be closed while any linked sale remains in `pending_payment`.
- Sale creation and cash payment triggers lock the session row, serializing those operations against session close to reduce race conditions.
- Added SQL smoke checks and source-contract coverage.

## Validation performed
- `node --test tests/*.test.mjs`: **32 passed, 0 failed**.
- TypeScript TSX syntax transpilation for `src/features/sales/SalesWorkspace.tsx` and `src/App.tsx`: **passed**.
- `npm run typecheck`: **blocked** because `react`, `react-dom`, `@supabase/supabase-js`, and `lucide-react` packages/types are absent from `node_modules` in this environment.
- Production build: **not verified** for the same dependency limitation.
- PostgreSQL migration execution: **not run**; no `psql`, PostgreSQL, Docker, or Supabase CLI is available in this environment. SQL smoke test is included but has not been executed against a database.

## Important boundary
The existing application shell and sales/payment RPCs remain owner-only. This feature adds auditable session controls for the current owner-operated workspace; it does not enable cashier-role login or multi-cashier permissions. That requires a separate RBAC/API/UI access implementation and dedicated cross-user RLS tests.

## Remaining Phase 0–4 blockers
- Customer return/refund/exchange workflow and its accounting reversal policy.
- Provider fee adjustment after settlement and its journal policy.
- Automated scheduled consignment notifications (the current alert center is on-demand data retrieval).
- PostgreSQL execution of all migrations and SQL smoke tests, including cross-organization and concurrency tests.
- Backup/restore drill and full end-to-end UI verification.
