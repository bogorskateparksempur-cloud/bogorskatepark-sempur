-- Run only after migrations 001-009 on a disposable Supabase project.
-- These are catalog/security assertions; they do not simulate authenticated RPC behavior.
do $$
begin
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='finance_accounts') then raise exception 'finance_accounts missing'; end if;
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='journal_entries') then raise exception 'journal_entries missing'; end if;
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='journal_lines') then raise exception 'journal_lines missing'; end if;
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='brand_settlements') then raise exception 'brand_settlements missing'; end if;
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='expense_requests') then raise exception 'expense_requests missing'; end if;
 if not exists(select 1 from pg_tables where schemaname='public' and tablename='brand_transaction_fees') then raise exception 'brand_transaction_fees missing'; end if;
 if not exists(select 1 from pg_policies where schemaname='public' and tablename='journal_entries' and policyname='journal_entries_owner_read') then raise exception 'journal owner read policy missing'; end if;
 if has_table_privilege('anon','journal_entries','select') then raise exception 'anon must not read journal_entries'; end if;
 if has_table_privilege('authenticated','journal_entries','insert') then raise exception 'authenticated direct journal insert must be denied'; end if;
 if has_table_privilege('authenticated','brand_transaction_fees','insert') then raise exception 'authenticated direct provider fee insert must be denied'; end if;
 if not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='post_paid_sale_journal') then raise exception 'sale journal RPC missing'; end if;
 if not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='approve_brand_settlement') then raise exception 'settlement approval RPC missing'; end if;
 if not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='record_brand_transaction_fee') then raise exception 'provider fee RPC missing'; end if;
end $$;
