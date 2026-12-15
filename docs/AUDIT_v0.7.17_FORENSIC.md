# Forensic Audit — BCM Management System v0.7.17

Baseline audited: `BCM-Management-System-v0.7.16-AUDIT-REPAIRED.zip` · Audit date: 2026-12-15
Companion documents: `TEST_EXECUTION_v0.7.17.md` · `OWNER_DECISIONS_v0.7.17.md` · `FINANCIAL_FORMULAS_v0.7.17.md` · `RELEASE_REPORT_v0.7.17.md` · `proposed-migrations/`

## 0. Ringkasan Eksekutif (Bahasa Indonesia)

1. **Temuan terpenting:** kode v0.7.16 **tidak dapat di-build**. Ada 16 kesalahan TypeScript (1 di `App.tsx`, 15 di `HRWorkspace.tsx`) yang akan menggagalkan `npm run build` karena build menjalankan `tsc -b` lebih dulu. Ke-99 uji lama tetap "lulus" karena hanya memeriksa teks sumber, bukan kompilasi. Keduanya sudah **diperbaiki** di v0.7.17 dan diverifikasi dengan typecheck proxy (lihat batasannya di bagian 2).
2. **Rancangan keuangan dan keamanan database kuat pada tingkat sumber:** seluruh 60 tabel memakai RLS, tidak ada policy `using (true)`, tidak ada hak ke `anon`, seluruh 72 fungsi `SECURITY DEFINER` memakai `SET search_path`, jurnal selalu seimbang, aturan 85:15 dikunci di empat lapisan, dan aritmetika memakai `numeric` eksak tanpa pembulatan. Ini hasil **analisis statis**, bukan eksekusi.
3. **Yang belum terbukti sama sekali:** migrasi belum pernah dijalankan di PostgreSQL, RLS/konkurensi/rollback belum diuji, build dan uji browser belum bisa dijalankan. Semua berstatus **BLOCKED / NOT RUN**, tidak ada yang diubah menjadi PASS.
4. **Keputusan pemilik yang menghalangi go-live** ada di `OWNER_DECISIONS_v0.7.17.md`, terutama: kebijakan pembulatan rupiah, hubungan payroll dengan buku besar, laporan laba-rugi per periode, dan **konflik antara master prompt dan model konsinyasi BCM** (Recipe/BOM, COGS, PO/supplier, biaya "Brand" versus "Store").
5. **Master prompt terpotong** di bagian 21 ("ZIP root di…"). Mohon kirim sisa teksnya.

## 1. Scope, method and evidence levels

| Level | Meaning | Used for |
|-------|---------|----------|
| **E1 Executed** | Ran in the audit sandbox (Node v22.23.5, npm 10.9.9) | `npm test`, `verify:migrations`, `audit:sql`, mutation checks |
| **E2 Static** | Source read or parsed, nothing executed | SQL logic review, RLS/privilege structure, feature matrix |
| **E3 Proxy** | Executed against deliberately loose stubs | Offline typecheck (TypeScript 6.0.3; the project pins 5.7.2) |
| **E4 Not verifiable here** | Needs registry, PostgreSQL, or a browser | Real typecheck/build, replay, RLS matrix, concurrency, UI |

Environment limits discovered: outbound network is disabled (npm registry unreachable, no lockfile can be generated
honestly), no PostgreSQL/psql/Docker, no `vite`, `@types/react`, `@supabase/supabase-js` or `lucide-react` on disk.
A headless Chromium exists but the app cannot be built without those packages.

Baseline facts (E1/E2): 24 migrations (6,388 lines), 23 SQL smoke scripts (769 lines), 14 Node test files / 99 tests,
17 source files (2,313 lines TS/TSX + 95 lines CSS), 106 documents. The prior audit cites 97 tests "before the metadata correction";
executing the untouched baseline confirms 99 passing tests, matching your brief.

## 2. Findings register

Severity: **CRITICAL** blocks build or corrupts money · **HIGH** · **MEDIUM** · **LOW** · **INFO**.
Status: FIXED · PROPOSED (drafted, unexecuted) · OWNER (needs a business decision) · OPEN · OBSERVATION.

| ID | Sev | Status | Finding | Evidence / action |
|----|-----|--------|---------|-------------------|
| F-01 | **CRITICAL** | FIXED | `App.tsx:656` compared `access==='checking'` after narrowing to `'unavailable'` (TS2367). `HRWorkspace.tsx` used nullable `supabase` inside 10 nested closures (15× TS18047). `npm run build` would fail. | E3: baseline = 16 diagnostics, v0.7.17 = 0. HR edit proven alias-only. **Caveat:** a clean proxy is not proof of a clean real build. |
| F-02 | HIGH | FIXED (mitigated) | The 99-test suite is mostly regex "source-contract" checks and cannot detect compile errors, which is how F-01 survived 2 releases. | Added proxy typecheck + negative control that reproduces F-01's defect classes; added executable-spec and mutation-verified tests. |
| F-03 | MEDIUM | FIXED | Dashboard "Penjualan hari ini", "Hak toko" and open settlement liabilities used a silent `.limit(1000)`; a truncated total looked complete. | Warning shown when the limit is reached; test locks it. Dashboard still sums in the browser (see F-12). |
| F-04 | MEDIUM | PROPOSED | `accounting_profit_loss` has no date dimension, so P&L is all-time only; period filtering (required by your brief) is impossible. | `proposed-migrations/P3`; reconciliation query included. |
| F-05 | MEDIUM | OWNER | Payroll (`015`) never posts to the ledger or links to `expense_requests`; salary cost reaches the P&L only if someone separately enters a "Gaji" expense, with no guard against omission or double entry. | D-05 in `OWNER_DECISIONS`. |
| F-06 | MEDIUM | OWNER | No rupiah rounding policy (Phase 0 open item #3). Splits are exact to 4 decimals, so realistic prices (e.g. Rp29.990) yield half-rupiah brand/store amounts, and `mark_brand_settlement_paid` journals `total_due` unrounded against a whole-rupiah bank transfer. | Characterization test documents a Rp1 per-line-vs-total discrepancy. D-04. |
| F-07 | LOW–MED | PROPOSED | `finalize_paid_sale` loops over lines with no `ORDER BY` while taking per-SKU advisory locks → opposite-order carts can deadlock (40P01). Fail-safe, but a paid sale needs a retry. | `proposed-migrations/P1`; test proves it differs from live code only by `ORDER BY`. |
| F-08 | LOW | OBSERVATION | `create_monthly_brand_settlements` raises for the whole run if one brand has `payable − fees ≤ 0`, so a single anomalous brand blocks every brand's settlement for the month (fail-closed by design). | D-10. |
| F-09 | INFO | PROPOSED | 4 SECURITY DEFINER **trigger** functions lack an explicit REVOKE. Not callable via RPC; advisor noise only. | Auditor WARN (accepted list in test); `proposed-migrations/P2` (verify sign-up on staging first). |
| F-10 | LOW | FIXED | Hard-coded version in the sidebar and stale status text ("PHASE 1 · FOUNDATION", "Phase 0–4 belum accepted"). | `src/lib/version.ts` + `release-metadata` test. |
| F-11 | LOW | FIXED | README had a duplicated v0.7.9 section and a version history appended after the limitations. | History moved to `CHANGELOG.md`, verification table added. |
| F-12 | LOW | OBSERVATION | Dashboard metrics are computed client-side from raw rows, not from one shared server-side source as the brief requires (dashboard vs Accounting vs export). | Candidate: a read-only RPC/view per metric; needs staging. |
| F-13 | INFO | OBSERVATION | `ModulePlaceholder` is unreachable (all 16 nav items resolve); "Pembayaran / Settlement Brand / Pengeluaran" all open the same `FinanceWorkspace`, and "Retur & Refund" / "Koreksi Biaya Provider" both open `ReturnsAndAdjustmentsWorkspace`, so the nav labels do not select a tab. | UX improvement; not a defect in data. |
| F-14 | LOW | OBSERVATION | `audit_logs` is select-only for owners via grants/RLS but has no guard trigger, so a table owner/service role could still alter rows. | Acceptable for the Supabase threat model; consider a guard trigger. |
| F-15 | HIGH | OPEN (blocked) | No `package-lock.json`, no ESLint config/dependency, real typecheck/build never run on v0.7.x. | Cannot be produced offline; not fabricated. See section 6. |
| F-16 | HIGH | OWNER | The master prompt and the locked business model disagree (section 4), and the prompt is truncated at §21. | `OWNER_DECISIONS` D-01…D-03. |

## 3. What was verified as sound (E2, with E1 regression locks)

* **RLS:** 60/60 public tables enable RLS (the 7 HR tables do so through a `DO … FOREACH … EXECUTE format()` block; the first scan
  of this audit misreported them and the tool now expands that idiom). 77 policies, none literally `true`, none to `anon`/`public`; zero grants to `anon`.
* **Functions:** 72 `SECURITY DEFINER` functions, all with `SET search_path`; the 55 granted to `authenticated` all reference
  `auth.uid()` / `has_permission()` / org checks in their bodies.
* **Views:** all 10 use `security_invoker`, so they cannot bypass RLS.
* **Integrity:** no float money columns, no `ON DELETE CASCADE`, no destructive DDL, idempotency keys are unique, and 11 ledger/fact
  tables carry BEFORE UPDATE/DELETE guards.
* **Money path:** `create_sale_draft` (014) → `record_sale_payment` (021) → `finalize_paid_sale` (024) → `post_paid_sale_journal` (018):
  server-authoritative pricing and stock, idempotency keys bound to payload, row lock on the sale, per-SKU advisory locks, FEFO lot
  consumption with `FOR UPDATE`, stock-ledger idempotency keys, journal posted in the same transaction and checked to balance.
* **Settlement:** owner-only, closed calendar months only, every paid sale must already have a journal, per-brand advisory lock,
  idempotent insert on `(org, brand, period)`, payment journal reconciled to the approved total.
* **85:15 rule** is locked in four layers (DB CHECK on `brand_contracts`, exact constants in `create_sale_draft`, journal `rule_snapshot`,
  POS handshake) and each is mutation-tested.
* **Frontend hygiene:** no `any`, `@ts-ignore` or `console.log`; listeners, BroadcastChannels and IndexedDB handles are cleaned up; every submit button is disabled while busy.

Limit: structural presence is not behavioural correctness. None of this was executed against PostgreSQL.

## 4. Master prompt versus the locked BCM model

The locked decisions (`PHASE0_DECISIONS_LOCKED.md`) define BCM as a **consignment market**: *Brand* = the consigning brand partner (85%), *Store* = BCM (15%).
Several brief sections assume a different shape; they were **not** implemented unilaterally because the brief itself forbids inventing accounting policy.

| Brief section | Status in v0.7.17 | Why |
|---------------|-------------------|-----|
| §9 Recipe / BOM, costing, HPP, weighted average | **Absent; not built** | Brands own the goods; BCM carries no inventory cost. Applies only if BCM sells self-owned or ingredient-based goods (D-03). |
| §8 Purchase order, supplier, purchase payment | **Absent; not built** | Goods arrive by consignment receiving with inspection (migrations 006–007), not purchases. |
| §11 P&L with COGS / Gross Profit | **Partly mapped** | BCM revenue is the 15% commission (account 4010); COGS has no meaning for consigned goods. See `FINANCIAL_FORMULAS`. |
| §12 "Brand expenses" such as central marketing or head-office salaries | **Not mappable as written** | In BCM, brand-borne costs are discounts, provider fees and negligence compensation, applied as settlement deductions. A separate head-office entity would need its own ledger (D-02). |
| §7 Unit conversion (g/kg, ml/l) | **Not applicable** | Variants are counted in pieces; there is no unit-of-measure column. |
| §7 Minimum-stock alerts, stock transfer, waste/expired as separate cases | **Absent** | Exception cases are only `damage` and `loss`; expiry is handled by lot expiry, notifications and brand returns. |
| §17 Roles Finance / Brand user / Store user / Manager | **Not implemented** | DB roles: owner, admin, supervisor, cashier, staff. Final matrix awaits owner approval (Phase 0 open item #10). |

## 5. Feature completeness matrix

Legend: **I+S** implemented and statically reviewed · **I-DB** implemented, needs database execution · **GAP** absent or partial · **N/A** not applicable under the locked model.

| Module | State | Notes |
|--------|-------|-------|
| Auth, session restore, profile/role gate, backend health | I+S | Bounded timeouts, distinct `unavailable` state. Needs browser/staging QA. |
| Brand & owner, contracts | I-DB | 85/15 contract CHECKs; non-overlapping contract trigger. |
| Product & SKU | I-DB / GAP | Atomic SKU, immutable SKU, append-only effective-dated prices, barcode unique per org, status, category. **GAP:** unit of measure, cost price, minimum stock, supplier reference, image, bulk import. |
| Inventory | I-DB / GAP | Lots, FEFO, receiving with inspection, monthly stocktake with approval, damage/loss cases, returns to brand, expiry notifications. **GAP:** stock transfer, minimum-stock alert. |
| Purchase / supplier | N/A | Consignment receiving instead. |
| Recipe / BOM / costing | N/A | See section 4. |
| POS and sales | I-DB | Idempotent drafts, brand-approved discounts, multi-tender, reconciliation of UNKNOWN payments, unpaid-sale cancellation (`cancel_unpaid_sale`), receipts with reprint audit, offline queue with cross-tab guard. Paid sales are reversed through returns, never deleted. |
| Returns and refunds | I-DB | Quantity caps, approval, evidence, reversal journals, session-aware cash refunds. |
| Finance and settlement | I-DB / GAP | 15-account chart (10 seeded in 009, +2 in 012, +3 in 014; Laba berjalan 3999 is derived), double entry, period locks, trial balance, balance sheet, cash movements. **GAP:** period P&L, expense owner/classification, recurring expenses, payroll link, rounding policy. |
| Controlled expenses | I-DB / GAP | Request, approve/reject, pay, evidence path, idempotency key. Expense is recognised **at payment** (no payable accrual). |
| HR and payroll | I-DB | Separate `hr.read` and `hr.payroll.read` permissions. **GAP:** no ledger link. |
| Reports, CSV export, printable documents | I-DB | Bounded queries and exports; figures not yet reconciled to the dashboard by a shared source (F-12). |
| Settings and RBAC | I-DB | Versioned immutable settings; locked BCM rules read-only. |
| Backup / restore | Scripts exist | Drills **NOT RUN**. |
| Release metadata | I+S | Single version source, test-enforced. |

## 6. What cannot be claimed, and how to close it

BLOCKED or NOT RUN here (never recorded as PASS): real `tsc -b` and `vite build`, ESLint (none configured), `package-lock.json`,
PostgreSQL migration replay, the 23 SQL smoke scripts, RLS role matrix, concurrency and provider-reference harnesses, reconciliation report,
backup/restore drill, browser smoke and responsive UI checks.

On a machine with network access and a disposable database:

```bash
npm install && git add package-lock.json   # create and commit the real lockfile once
npm run typecheck && npm run build         # authoritative gates (expect the proxy result to hold; real types may reveal more)
npm test && npm run verify:migrations && npm run audit:sql
npm run db:replay:local                    # then: npm run test:staging, test:rls:staging, test:concurrency:staging,
                                           #       test:provider-reference:staging, test:reconciliation:staging, test:backup-restore:staging
npm run test:browser:staging               # after a build
```

Send the output of any failing command and it can be repaired from evidence.

## 7. Changes in v0.7.17

See `CHANGELOG.md` for the list. No migration, policy, function or table was changed; the proposals in `proposed-migrations/` are drafts only.
