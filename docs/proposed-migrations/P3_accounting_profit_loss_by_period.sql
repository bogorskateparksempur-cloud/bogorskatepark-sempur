-- PROPOSED (NOT IN THE MIGRATION CHAIN) — P3: period-aware profit & loss view
-- Status: UNVERIFIED against PostgreSQL. Additive (new view only); changes no existing object or number.
--
-- Finding: public.accounting_profit_loss (migration 011) aggregates ALL posted journals with no date
-- dimension, so the Finance workspace can only show an all-time P&L; reports cannot be filtered by period
-- and cannot be tied to a settlement month. This view adds the same calculation per calendar month
-- (Asia/Jakarta is already baked into journal_date by the posting functions).
--
-- Reconciliation invariant to verify on staging (must return zero rows):
--   select a.account_code, a.amount as all_time, coalesce(sum(p.amount),0) as by_period
--     from public.accounting_profit_loss a
--     left join public.accounting_profit_loss_by_period p
--       on p.organization_id = a.organization_id and p.account_code = a.account_code
--    group by a.organization_id, a.account_code, a.amount
--   having a.amount is distinct from coalesce(sum(p.amount),0);
create or replace view public.accounting_profit_loss_by_period with (security_invoker=true) as
select j.organization_id,
  date_trunc('month', j.journal_date)::date as period_month,
  a.account_code, a.account_name, a.account_type,
  sum(case when a.account_type='revenue' then l.credit-l.debit
           when a.account_type='expense' then l.debit-l.credit else 0 end)::numeric(20,4) as amount
from public.journal_entries j
join public.journal_lines l on l.organization_id=j.organization_id and l.journal_id=j.id
join public.finance_accounts a on a.organization_id=l.organization_id and a.id=l.account_id
where j.status='posted' and a.account_type in ('revenue','expense')
group by j.organization_id, date_trunc('month', j.journal_date), a.account_code, a.account_name, a.account_type;

grant select on public.accounting_profit_loss_by_period to authenticated;
revoke all on public.accounting_profit_loss_by_period from anon;
