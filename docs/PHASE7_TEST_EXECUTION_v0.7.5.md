# Test execution report — v0.7.5

Date: 2026-12-14

## Checks actually executed in this build environment

| Check | Result |
|---|---:|
| Node automated tests | 72 passed, 0 failed |
| Migration inventory verifier | 18 ordered migrations; 17 SQL files inventoried |
| Bash script syntax | Passed |
| Python browser test syntax | Passed |
| Node script syntax | Passed |
| TypeScript/TSX syntax transpilation | 13 files, 0 diagnostics |
| Full TypeScript typecheck | Blocked: React, Supabase and Lucide dependencies unavailable |
| Vite production build | Blocked by the same missing dependencies |
| Dependency installation | Timed out in this environment |
| ZIP integrity | Verified after packaging |

## External tests not executed

Supabase CLI, PostgreSQL client tools, Docker, staging project credentials, seeded four-role/second-organization fixtures, staging web URL and physical cashier hardware are unavailable in this environment. Therefore migration replay/push, live JWT RLS, concurrent database calls, populated financial reconciliation, backup/restore, browser deployment and scanner/printer testing are **not executed**.

The included scripts are executable acceptance workflows, not fabricated test evidence. See `PHASE7_STAGING_ACCEPTANCE_RUNBOOK_v0.7.5.md` for prerequisites and safe execution steps.

## Production gate

Phase 0–7 remain NOT production accepted until the external tests pass with retained evidence. No production database was connected or modified. The existing 85% brand / 15% store allocation is unchanged.
