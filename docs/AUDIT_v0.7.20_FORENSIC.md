# BCM v0.7.20 Forensic Change Audit

## Source changes
- Dashboard period remains daily/weekly/monthly/yearly via the existing Jakarta period selector.
- Brand/SKU metrics are read from canonical paid sales and sale-line snapshots; IDs are queried in bounded chunks of 100 to avoid oversized `IN` requests.
- Expiry visibility is derived from the existing `consignment_expiry_alerts` view, which calculates remaining quantity from the stock ledger.
- No migration or new table was needed. No payment, stock, settlement, journal, or allocation write path was changed.

## Correctness boundaries
- Sales rows are filtered to the active outlet and finalized paid states.
- Brand/SKU figures are gross and do not net customer returns/refunds; this is stated in the UI and reporting documentation.
- Expiry summary covers the existing actionable seven-day/overdue view; it is not a complete list of all 30-day consignment stock.
- Organization and row visibility continue to be enforced by Supabase RLS.

## Evidence
- Core tests 137/137; POS tests 54/54.
- Offline proxy typecheck 0 diagnostics with stubbed externals.
- Migration inventory 26 ordered migrations / 24 SQL smoke tests.
- Static SQL audit 0 errors / 0 warnings.

## Not proven
- No live PostgreSQL/Supabase query execution or staging RLS test was run.
- A real `npm run build` attempt was blocked by missing React/Supabase/Vite dependencies and type declarations; no production bundle was produced.
- No production deployment or production data mutation occurred.
