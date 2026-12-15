# Phase 1 + Phase 2 audit notes — 14 Dec 2026

## Phase 1 package inspection
- ZIP structure is readable and includes React/Vite source, styles, foundation SQL, and acceptance notes.
- The application uses Supabase password login and an owner-only route guard based on `user_profiles.role` and `is_active`.
- No public signup flow is exposed in the visible app.
- Phase 1 creates the organization/outlet, profile bootstrap, role helpers, audit function and RLS policies.
- Owner bootstrap requires a manual role promotion in Supabase SQL Editor using the exact Auth UUID. No owner account or Supabase project is configured.
- Build/typecheck remain unverified because dependencies are not installed in this environment.

## Phase 2 v0.3.1 audit corrections
- Client writes to SKU sequence counters are explicitly revoked.
- Added organization consistency validation for brand-owner and contract-brand references.
- Added active contract overlap protection.
- Added append-only protection for product price history.

## Remaining blockers
- SQL migration has not been executed; runtime validation and RLS tests remain outstanding.
- Confirm Phase 1 function signatures and schema in a disposable Supabase project before applying Phase 2.
- Do not store bank account numbers in plaintext. Until encryption/key management is selected, display and retain masked account numbers only.
- SKU creation needs a trusted server-side transaction that allocates the article number and creates all variant SKUs atomically.
- Test concurrent SKU allocation, cross-organization references, overlapping contracts, owner-only RLS, immutable prices and audit records.
- UI/server actions are not included yet; this is still a database package, not a usable module.
