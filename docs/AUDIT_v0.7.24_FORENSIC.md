# BCM v0.7.24 Forensic Change Audit

Indonesian full report: `docs/AUDIT_KEAMANAN_INTEGRITAS_BCM_2026-12-20.md`.

## Inputs and scope

Owner master prompts of 2026-12-19 ("total repair, security hardening & integration") and 2026-12-20 ("two-application
ecosystem"), the candidate `BCM-Core-v0.7.24-hardening.zip` with `bcm-core-hardening.patch` (produced by another session that
had write access to the Supabase project), Core `main` `bdb09d3`, POS `main` `e7ce47b`, and read-only queries against the live
project (migration ledger, ACLs, RLS, functions, advisors). The task was to verify the candidate rather than trust it, align the
repository with what is actually live, and prove each claim.

## Findings and what was done

| # | Finding | Severity | Resolution |
| --- | --- | --- | --- |
| T1 | API roles held `TRUNCATE`/`TRIGGER`/`REFERENCES` on `public` relations after a plain replay (authenticated 37, anon 5) | High (defence in depth; PostgREST has no TRUNCATE) | Migration 029 + default privileges |
| T2 | Candidate migration used `MAINTAIN` unguarded → replay failed on PostgreSQL 16; one file vs two ledger entries | High (blocks the chain) | Split into two ledger-named files, `MAINTAIN` only on PostgreSQL ≥ 17 |
| T3 | Live is stricter than the repo chain (anon `SELECT` on 3 tables, DML on 2 views, `DELETE` on master tables, write grants on views, 5 internal functions executable, wide default ACL): manual changes never recorded | Medium (drift) | Migration 031, proven no-op on live by privilege-signature comparison |
| T4 | Migrations 026–028 are in the live ledger with `statements NULL`: applied through a path that does not keep the SQL | Low | Documented; future migrations through `supabase db push` |
| T5 | No tracked lockfile; CI ran `npm install` | Medium (supply chain / reproducibility) | npm-generated lockfile, `npm ci` proven and used in CI |
| T6 | Integration suite modelled only legacy default privileges | Medium | Hosted-defaults mode + CI job |
| T7 | `fetchAllPages` stopped on a short page; wrong when `max-rows` < page size | Medium | Advance by received rows, stop on empty page |
| T8 | `supabase/config.toml` major version 15 vs hosted 17.12 | Low | 17 |
| T9 | Two POS functions on the live project (`get_pos_integration_contract`, `get_pos_operational_sales_summary`) carry CRLF line endings: same definition, pasted from a Windows editor when 026–028 were applied manually | Info | None needed; the new schema-signature tool normalises CRLF |

Verified: the `public` schema of the live project equals the replay of migrations 001–031 — 482 objects (tables, columns, constraints, indexes, triggers, RLS policies, 97 functions with bodies, 9 views) identical; only three platform extensions exist on the live project in addition. Privileges were the only drift (T1, T3).

Verified and unchanged: 73 SECURITY DEFINER functions all have a fixed `search_path`, 0 are executable by `anon`, and each of the
54 executable by `authenticated` authorizes inside its body (30 `has_permission`, 20 owner-only, 4 identity helpers); RLS is
enabled on 60/60 tables; the POS reads 14 relations, all `SELECT`-able by `authenticated` live; the 85:15 split and the 30-day
rule were not touched.

## Verification

See `docs/TEST_EXECUTION_v0.7.24.md`. Not verified: hosted Supabase behaviour after applying 029–031, PostgreSQL 17 locally,
Auth, Realtime, Netlify, devices, printer.

## Remaining blockers

Owner decisions R1/R2/R5, the dashboard-only leaked-password protection, staging evidence, and the work the 2026-12-20 prompt
lists after P0 (BI KPIs, dark UI, Android/Windows distribution) which was not started. Do not call this production-ready.
