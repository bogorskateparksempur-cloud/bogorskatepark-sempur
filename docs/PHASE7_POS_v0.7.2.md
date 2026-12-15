# Phase 7 — POS integration hardening (v0.7.2)

## Included
- Dedicated cashier POS route, retaining the existing canonical sales engine.
- IndexedDB offline intents, manually synchronized through server-side validation. Intents are not transactions and do not affect stock, payment or journals.
- Keyboard-wedge barcode lookup and cart entry.
- Paid-only receipt preview and browser printing with append-only print/reprint audit.
- New `create_sale_draft_pos` wrapper. It validates organization, outlet, current user's open cashier session and idempotency replay ownership before delegating to `create_sale_draft`.
- Direct authenticated execution of the legacy `create_sale_draft` RPC is revoked to prevent bypassing the scoped wrapper.
- Existing 85% brand / 15% store allocation and canonical payment, inventory and accounting flows remain unchanged.

## Not accepted / not yet verified
- SQL migration 017 and SQL smoke scripts still require execution against disposable PostgreSQL/Supabase.
- RLS role matrix, multi-cashier concurrency, idempotency collision and network-response-loss scenarios need staging integration tests.
- No full offline PWA shell, background sync, native camera scanner, direct printer driver, PDF archive or physical device QA.
- Full dependency-backed TypeScript typecheck and Vite build remain unverified because dependencies could not be installed in this environment.

Phase 7 remains a development checkpoint, not production accepted.
