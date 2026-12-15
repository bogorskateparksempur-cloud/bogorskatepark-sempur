# Verification re-check — 2026-12-14

## Artifact

- Source: `BCM-Management-System-v0.4.8-TEST-CHECKED.zip`
- Re-check scope: unpacked source tree, Node test suite, TypeScript project check, production build command, backup/restore shell syntax, migration/test inventory.
- This report supersedes older test-count statements where they differ; it does not supersede the Phase 0–4 acceptance gate.

## Results observed in this re-check

| Check | Result | Evidence / limitation |
|---|---|---|
| `npm test` | PASS — 38 passed, 0 failed | Node built-in test runner; source-contract and static assertions only |
| `npm run typecheck` | BLOCKED | Required packages/types are absent (`react`, `react-dom`, `@supabase/supabase-js`, `lucide-react`); TypeScript reports unresolved modules and consequent JSX typing errors |
| `npm run build` | BLOCKED | Same missing dependencies prevent a meaningful production build |
| `npm install --ignore-scripts --no-audit --no-fund` | BLOCKED | Registry/network attempt timed out; no successful dependency installation was observed |
| `bash -n scripts/backup-db.sh` | PASS | Shell syntax only |
| `bash -n scripts/restore-db.sh` | PASS | Shell syntax only |
| PostgreSQL/Supabase migrations | NOT RUN | No PostgreSQL client, Supabase CLI, database endpoint, or disposable target available in this environment |
| SQL smoke suite / RLS role matrix | NOT RUN | Requires the migrations applied to a disposable database and separate authenticated identities |
| Backup/restore drill | NOT RUN | Requires `pg_dump`, `pg_restore`, database access, and an isolated restore target |

## Interpretation

The source-level suite passes, and both operational shell scripts parse. This is not proof that the application compiles, bundles, or behaves correctly against PostgreSQL/Supabase. No SQL migration is marked applied by this re-check. The system must remain a development checkpoint and must not be connected to live store operations until the blocked checks pass.

## Required acceptance sequence

1. In a network-enabled environment, install dependencies and retain a generated, reviewed lockfile so future installs are reproducible.
2. Run `npm run typecheck`, `npm run build`, and `npm test`; fix all failures.
3. Apply migrations `202612140001` through `202612140014` in order to a disposable Supabase project.
4. Run every SQL smoke script in `supabase/tests/` against that project.
5. Verify anon denial and owner/admin/supervisor/cashier access using distinct Auth identities and JWTs; include cross-organization and cross-cashier isolation checks.
6. Exercise sales payment reconciliation, stock posting, return/refund reversals, provider-fee adjustments, settlement allocation, accounting period locks, and journal balance invariants inside transactions.
7. Perform a backup, verify its checksum, restore it to a separate isolated database, and run post-restore integrity checks.
8. Only after all evidence is recorded may Phase 0–4 be accepted and Phase 5 implementation begin.

Never paste database passwords, service-role keys, or full connection strings into chat or commit them to the repository. Keep credentials in local environment variables or a secrets manager.
