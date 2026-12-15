# Financial Definitions and Formulas — as implemented (v0.7.17)

This document records what the **current code** computes, verified by reading migrations 002, 008, 009, 011, 012 and 014
(source-level; never executed against PostgreSQL). It introduces **no new accounting policy**. Where the master prompt's
generic retail formulas do not map onto the locked consignment model, that is stated and the choice is left to the owner
(`OWNER_DECISIONS_v0.7.17.md`).

## 1. Locked business rule (unchanged)

Brand 85% and Store 15% of the **original selling price**. Discounts are borne by the brand and never reduce the store share.
The store's 15% is allocated internally 8% (salary and all store operating needs, one pool) + 3.5% (social campaign) + 2.5% (zakat)
+ 1% (Bank Collective and bank fees). This allocation is **informational**, not an automatic cash expense. Revenue sharing,
expense ownership and accounting treatment are separate concepts: expenses do not follow the 85:15 split.

## 2. Sale line (`create_sale_draft`, exact `numeric`, no rounding)

```
original_line     = unit_price × quantity                       (price snapshot, numeric(18,2))
store_share       = original_line × 0.15
brand_entitlement = original_line × 0.85 − discount
customer_line     = original_line − discount                    (must be > 0)
guard             : discount ≤ original_line × 0.85             (else "Discount exceeds brand entitlement")
sale totals       : subtotal = Σ original, discount_total = Σ discount, amount_due = subtotal − discount_total
invariants        : Σ brand_entitlement + Σ store_share = amount_due
                    subtotal×0.08 + ×0.035 + ×0.025 + ×0.01 = Σ store_share
```

Worked example (also an automated test): price 100.000 × 2, discount 10.000 → customer 190.000, brand 160.000, store 30.000.
Because amounts are stored to 4 decimals, prices such as 29.990 yield 25.491,50 / 4.498,50. Rounding is an **open owner decision** (D-04).

## 3. Journals (double entry; every journal is checked to balance; posted journals are immutable)

| Event | Debit | Credit |
|-------|-------|--------|
| Paid sale (`post_paid_sale_journal`) | Verified tenders: 1010 Kas, 1020 EDC, 1030 QRIS, 1040 Bank, 1050 E-Wallet/VA = `amount_due` | 2010 Utang Brand Konsinyasi = Σ brand_entitlement; 4010 Pendapatan Bagi Hasil Toko = Σ store_share |
| Provider fee (borne by brand) | 2010 Utang Brand | Tender clearing account of the fee's tender |
| Fee discovered after settlement | 1060 Piutang Biaya Provider kepada Brand | (offset), later cleared against a **later** settlement |
| Customer return approved | reversal lines; 1070 Piutang Retur Brand if the brand owes the store | 2030 Utang Refund Pelanggan = refund amount |
| Customer refund paid | 2030 | cash/bank account |
| Store-negligence compensation recognised | 5030 Beban Kompensasi Kerusakan/Kehilangan | 2020 Utang Kompensasi Brand |
| Expense paid (`mark_expense_paid`) | 5010 Beban Operasional or 5020 Beban Bank dan Administrasi | payment account (cash or bank) |
| Brand settlement paid (`mark_brand_settlement_paid`) | 2010 (brand_payable + other_adjustments − transaction_fees); 2020 (compensation) | 1040 Bank = `total_due` |

Chart of accounts (15): 1010, 1020, 1030, 1040, 1050, 1060, 1070 (assets) · 2010, 2020, 2030 (liabilities) · 3010 (equity) · 4010 (revenue) ·
5010, 5020, 5030 (expenses). 3999 "Laba berjalan" exists only inside `accounting_balance_sheet`, derived from revenue minus expense.

## 4. Monthly brand settlement (`create_monthly_brand_settlements`)

```
period            : one closed calendar month (period_end < today)
gross_sales       = Σ original_line over paid sales of the brand in the period
discount_borne    = Σ discount
brand_payable     = Σ brand_entitlement
transaction_fees  = Σ brand_transaction_fees for those sales
total_due         = brand_payable + other_adjustments + compensation_payable − transaction_fees
due_date          = 5th of the following month, moved forward past weekends/holidays
```

The `total_due` identity is enforced by the database CHECK `brand_settlements_total_due_check` (migration 012).

Rules: owner only; every paid sale must already have a posted journal; one settlement per (organization, brand, period)
(idempotent insert); a paid settlement is never rewritten — late fee and return adjustments are applied to a later settlement.
A brand whose `payable − fees ≤ 0` stops the whole run (fail-closed; D-10).

## 5. Reports as implemented

| View | Definition |
|------|------------|
| `accounting_profit_loss` | Per revenue/expense account: revenue = credit − debit, expense = debit − credit over **all** posted journals. **No period dimension** (gap F-04, draft P3). |
| `accounting_trial_balance` | Per account debit/credit totals from the same journal lines. |
| `accounting_balance_sheet` | Per account by `journal_date`, plus derived 3999 Laba berjalan (running revenue − expense). |
| `accounting_cash_movements` | Cash/bank/clearing movements from journal lines. |

Store profit as presented today = revenue 4010 (the 15% commission) − expenses 5010 + 5020 + 5030. Expenses are recognised **when paid**
(no payable accrual, D-09). Payroll is not posted (F-05).

## 6. Master-prompt formulas versus this model

| Brief | Under the locked consignment model | Status |
|-------|-----------------------------------|--------|
| Net Revenue = Gross Sales − Discount − Refunds | Customer-facing sales = Σ original; discount is brand-borne; BCM's own revenue is **only** account 4010 | Presentation to confirm with the accountant |
| COGS, Gross Profit = Net Revenue − COGS | No COGS: goods belong to brands | **N/A** unless D-03 says BCM owns goods |
| Operating Profit = Gross Profit − Operating Expenses | Operating profit = 4010 − (5010 + 5020 + 5030) | Matches account-level P&L today |
| Net Profit = Operating Profit + Other Income − Other Expenses (± tax) | No other-income, other-expense or tax accounts exist | **Needs accountant policy** |
| Brand / Store / Shared expense split | Not modelled as ownership (D-02) | **Owner decision** |
| Revenue ≠ profit ≠ cash flow ≠ receivables ≠ payables ≠ inventory value | Revenue 4010; liabilities 2010/2020/2030; receivables 1060/1070; cash 1010–1050; inventory is brand-owned and carries no store value | Distinct in the ledger |

Dashboard, reports and exports must eventually read the same server-side source (F-12). Until then the dashboard totals are
operational indicators; the ledger-derived reports are the books.
