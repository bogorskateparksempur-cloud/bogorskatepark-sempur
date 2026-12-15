# Phase 0 — Open items that must be resolved before relevant modules go live

The business decisions already confirmed are captured in `PHASE0_DECISIONS_LOCKED.md`. These remaining items are intentionally not guessed by implementation:

1. Legal business identity, registered address, tax identifiers, tax registration status, and approved receipt/invoice fields.
2. Tax implementation details: legal remitter vs contractual cost bearer, tax categories, invoice rules, and whether withholding applies to brand settlements. Must be validated with an Indonesian tax professional.
3. Monetary rounding policy: precision retained in calculations and exact rounding point for line, item, payment, and settlement totals.
4. Accounting classification and chart of accounts for store share, internal allocations, brand payable, provider charges borne by brand, and compensation liabilities.
5. Customer return/correction time window and detailed owner decision matrix for refund vs exchange when store is at fault.
6. Excel migration plan: identify real historical records vs sample rows, cutover date, opening inventory, cash/bank balances, and brand liabilities.
7. Confirm contract language for 30-day consignment term, rejection on intake, store negligence compensation at 85%, and brand-borne fees/taxes.
8. Confirm printer model/paper width and receipt legal content before hardware integration.
9. Confirm Supabase region, backup plan, data retention, and operational account recovery before production.

Do not block safe UI/database foundation work on all these items, but do not activate the affected financial/tax modules in production until their relevant items are resolved.
10. Confirm final role-permission matrix with the owner before enabling non-owner accounts. The initial migration seeds conservative defaults, not a claim that every role workflow is approved.
11. Confirm operational retention, privacy, and encryption requirements for brand-owner identity and settlement-account details before collecting sensitive data.

12. Final tail of the master implementation prompt was truncated in the conversation and must be supplied verbatim before Phase 0 acceptance.
13. Confirm how provider fees are allocated when one payment tender covers items from multiple brands; current entry is owner-attributed per brand and must not be mistaken for an automatic allocation policy.
14. **Resolved in v0.4.4 (implementation; runtime verification pending):** store-negligence compensation is recognized in a separate expense/liability journal, snapshotted into the monthly brand settlement, and cleared with the full settlement payment. A refresh RPC adds late liabilities to prepared/approved settlements and invalidates prior approval when needed.
15. **Business rule locked; operational process pending:** weekends and official bank holidays roll the due date forward to the next bank business day. The calendar is owner-maintained with an official source/reference; validate the annual maintenance and exception process before production.

## Update — v0.7.17 audit

Item 12 recurred: the continuation master prompt supplied for the v0.7.17 audit was again truncated, ending mid-sentence in section 21 ("Release Management … ZIP root di"). Requirements after that point were not available to the audit. Attach the full prompt as a file. Other decisions surfaced by the audit are tracked in `OWNER_DECISIONS_v0.7.17.md` (D-01 … D-12).
