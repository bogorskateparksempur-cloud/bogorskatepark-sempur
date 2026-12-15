# Offline proxy typecheck (sandbox fallback only)

**This is NOT the project typecheck.** The authoritative gate is `npm ci && npm run typecheck`
(TypeScript 5.7 against the real React / Supabase / Lucide / Vite types).

This tool exists for environments that cannot reach the npm registry (for example an AI
coding sandbox). It compiles `src/**` with the project's own strict flags
(`tsconfig.app.json`: `strict`, `noUnusedLocals`, `noUnusedParameters`, …) against the
**loose stub declarations** in `stubs/`.

What it can catch: unused imports/locals/parameters, undefined names, non-overlapping
comparisons (TS2367), null-safety lost inside closures (TS18047), wrong property access on
the project's own types.

What it cannot catch: any misuse of React, Supabase or Lucide APIs, because the stubs are
permissive by design. A clean proxy run is **not** evidence that `npm run build` passes.

Run: `npm run typecheck:offline` (needs a TypeScript compiler: `TSC_BIN=/path/to/tsc` or one on PATH).
Exit codes: 0 clean · 1 type errors · 3 no compiler found · 4 real dependencies installed (use `npm run typecheck`).
The Lucide stub is generated from the icons actually imported, so it cannot go stale.
