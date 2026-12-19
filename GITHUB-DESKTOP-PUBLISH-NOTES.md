# BCM v0.7.18 — GitHub publish package

This package contains the prepared CI dependency override and the SQL migration that records the trigger-function EXECUTE hardening already applied to the connected Supabase staging project.

## Publish using GitHub Desktop
1. Back up your current local repository folder.
2. Extract this archive. Open the extracted `BCM-Management-System-v0.7.18-AUDIT-FIXED` folder.
3. Copy its contents into your existing cloned repository folder, replacing files when prompted. Do not copy the outer folder as a nested project.
4. Open GitHub Desktop and select `bogorskatepark-sempur`.
5. Review the changed files. Commit with message `fix: pin Babel dependencies and record Supabase security hardening`.
6. Push origin.
7. Check GitHub Actions. The CI run must pass before Netlify deployment.

## Important
- Do not add Supabase service-role or database passwords to the repository.
- The dependency override addresses the previously observed npm ETARGET for `@babel/helpers@^7.29.20`.
- The project still needs a clean install, full TypeScript/build CI, staging RLS/concurrency/reconciliation/backup-restore/browser acceptance before production approval.
