# BCM Owner Decisions — v0.7.22

## Locked product decisions

1. BCM is an internal store operations and accounting/finance application.
2. Individual Brand owners have no login, no portal and no access to internal BCM data.
3. `brand_owners` is internal contact/master data. `user_profiles.role='owner'` means an authorized internal BCM organization user.
4. Staff manually records events requiring human observation: goods receipt/purchase, opening stock, physical stocktake, expenses and approved corrections.
5. Core automatically processes committed events into canonical stock, sale, payment, allocation, journal and report facts where the feature is implemented.
6. POS and Management share one Core/Supabase source of truth.
7. Brand/BCM allocation remains 85:15; the 30-day consignment rule remains unchanged.
8. Non-cash payment remains unknown until trusted reconciliation. A customer screenshot or client callback is not payment verification.
9. Offline draft intents are not committed sales and cannot consume stock or post journals.

## Release decisions still required

- Accountant validation of chart of accounts, tax treatment, journals, settlement and report definitions.
- Approval of internal role-permission matrix and actual user provisioning.
- Staging evidence for migrations 001–027, RLS, Storage, concurrency, reconciliation, backup/restore and rollback.
- Browser, device, Realtime and physical printer acceptance.
- Explicit approval before any production migration or deployment.
