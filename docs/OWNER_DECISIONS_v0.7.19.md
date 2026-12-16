# BCM Owner Decisions — v0.7.19

Confirmed product direction:
1. BCM Management System and BCM POS are separate applications.
2. Both applications read and reflect the same authoritative BCM Core business data; they must not maintain competing copies of sales, prices, or stock.
3. POS is a cashier-first application: product lookup, barcode, cart, checkout, payment input, change, receipt, cashier shift, stock availability, and operational sales summary.
4. Management owns accounting, profit/loss, margin, Brand settlement, financial reconciliation, inventory administration, and management reporting.
5. Cashier screens must not expose journal/accounting complexity.
6. One physical store and the 85:15 allocation remain unchanged.
7. RLS scope must not be weakened to force identical-looking reports; comparisons use equivalent authorized data scope.

8. Management System must not expose a duplicate cashier checkout terminal; the standalone POS is the cashier application.
