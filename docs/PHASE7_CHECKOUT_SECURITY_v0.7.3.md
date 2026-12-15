# Phase 7 checkout security — v0.7.3

## Corrected integration gap

The POS client previously called `record_sale_payment`, `finalize_paid_sale`, and `post_paid_sale_journal`, while their inherited SQL authorization still required owner access. A cashier could create a draft but could not complete the cash checkout path.

Migration `202612140018_phase7_cashier_checkout_access.sql` replaces those function definitions while retaining the established payment validation, stock consumption, and balanced journal logic. Paid status, stock consumption, and the sale journal now commit in the same database transaction; the existing client-side journal RPC remains a safe idempotent replay. It adds a shared access assertion: a cashier may act only on their own sale and only while their own outlet/session remains open. Owners/admin/supervisors with `sales.operate` retain organization-scoped management access.

Non-cash `paid` states are owner-only. Cashier or manager input cannot self-assert that QRIS, bank transfer, EDC, e-wallet, or virtual-account funds were received; those attempts remain pending/unknown until trusted owner-controlled reconciliation. Receipt print audit read access is also scoped to the cashier's own sale or authorized managers.

## Verification boundary

Source contract tests verify the intended SQL guards. They do not execute PostgreSQL. Apply migrations 001–018 in order on a disposable Supabase/PostgreSQL staging project, then test role matrix, cross-cashier denial, closed-session denial, cash payment, non-cash reconciliation, inventory posting, journal balancing, idempotency races and receipt audit visibility before production use.
