# Audit keamanan & integritas BCM — 2026-12-20 (CORE v0.7.24)

Dokumen ini adalah bukti di balik rilis v0.7.24 (branch `fix/core-security-data-integrity`). Semua angka di bawah berasal dari
perintah yang benar-benar dijalankan; yang tidak bisa dibuktikan ditandai **NOT VERIFIED** atau **BLOCKED**. Tidak ada satu pun
perubahan yang ditulis ke proyek Supabase mana pun, dan tidak ada build/deploy yang dijalankan (instruksi pemilik: "jangan dulu
di build").

Masukan: dua master prompt dari pemilik (hardening 2026-12-19 dan "two-application ecosystem" 2026-12-20), paket kandidat
`BCM-Core-v0.7.24-hardening.zip` + `bcm-core-hardening.patch`, repo CORE `main` = `bdb09d3`, repo POS `main` = `e7ce47b`.

## 1. Ringkasan

| Area | Status |
| --- | --- |
| Hak akses API role (anon/authenticated) pada database | **PASS (lokal) — live sudah lebih ketat dari ledger repo; migrasi 029–031 menyamakan repo dengan live** |
| Drift live ⇄ repo | Hak akses: **ditemukan & ditutup di repo** (§3, §4). Struktur skema `public`: **tidak ada drift** — 482 objek identik (§4b) |
| SECURITY DEFINER (73 fungsi) | PASS pada tinjauan statis + data live (§5) |
| RLS | 60/60 tabel aktif (repo dan live); 0 tabel `FORCE` |
| Pagination CORE | PASS, diperkuat (§7) |
| Integritas transaksi POS (idempotensi, balapan, 85:15) | PASS di suite integrasi PostgreSQL (61 CORE + 70 POS); R1 tetap keputusan pemilik |
| Lockfile & CI | PASS — `package-lock.json` dari npm, dibuktikan dengan `npm ci` |
| Distribusi 6 target (web/APK/installer × CORE/POS) | **NOT STARTED** — ditunda sesuai "jangan dulu di build"; tidak ada konfigurasi Android/Windows di kedua repo |
| KPI BI (turnover, DIO, sell-through, GMROI, aging, shrinkage) | **NOT STARTED (P2)** — belum ada di kode/SQL (§12) |
| UI "dark premium black" | **NOT STARTED (P3)** — tema CORE saat ini terang (sage green) (§13) |
| Staging/produksi Supabase, Netlify, perangkat, printer | **NOT VERIFIED** |

Label kesiapan: **READY FOR REVIEW** (kode + tes lokal). Bukan READY FOR PRODUCTION APPROVAL.

## 2. Matriks baseline (Master Prompt bagian 3)

| Pemeriksaan | Hasil | Bukti |
| --- | --- | --- |
| Repo & versi | PASS | CORE 0.7.24 (branch), POS 0.18.2 (`main`) |
| ZIP ⇄ sumber | PASS | kandidat v0.7.24 dibawa apa adanya (commit `6493438`), perbedaannya terdaftar di §3 |
| Lockfile | PASS | `package-lock.json` 142 entri, semua `registry.npmjs.org` + integrity; `npm ci` bersih berhasil (93 paket) |
| Tes unit | PASS | lihat `docs/TEST_EXECUTION_v0.7.24.md` |
| Tes integrasi PostgreSQL | PASS | 61/61 pada mode `legacy` dan `hosted` (PG 16.15); CI memakai `postgres:17` |
| Smoke SQL | PASS | 24 file dalam-database lulus di kedua mode; 3 file psql khusus staging tidak dijalankan |
| Audit SQL statis | PASS | 31 migrasi, 923 statement, 0 error, 0 warning |
| Typecheck | PASS | `tsc -p tsconfig.app.json --noEmit` (tanpa emit) |
| Lint | **NOT CONFIGURED** | tidak ada skrip/konfigurasi ESLint di CORE maupun POS |
| Build produksi | **DITUNDA** | instruksi pemilik; CI GitHub menjalankan build saat PR dibuka |
| Supabase live (read-only) | PASS | ledger 30 entri, ACL, RLS, fungsi, advisor dibaca; **0 tulis** |
| Migrasi 026–030 di live | Sudah diterapkan **oleh sesi lain** | 026–028 tercatat tanpa isi statement (`statements NULL`); 029–030 tercatat dengan SQL; skema hasilnya identik dengan repo (§4b) |
| Auth (leaked-password protection) | **NOT VERIFIED / dinonaktifkan** | pengaturan dashboard |
| Realtime | Tidak dipakai | publikasi `supabase_realtime` ada tetapi kosong |
| Netlify | **NOT VERIFIED** | `netlify.toml` ditinjau (statis): `npm run build`, `dist`, Node 22.16.0, fallback SPA, header keamanan; tidak ada akses Netlify |
| Perangkat/printer | **NOT VERIFIED** | |

## 3. Temuan dan akar masalah

| # | Temuan | Akar masalah | Perbaikan |
| --- | --- | --- | --- |
| T1 | API role bisa memegang `TRUNCATE`/`TRIGGER`/`REFERENCES` pada tabel `public` | Supabase memberi default privilege `ALL` kepada anon/authenticated/service_role untuk objek baru milik `postgres`; migrasi lama tidak mencabutnya | Migrasi 029 (+ default privilege) |
| T2 | Kandidat gagal di PG16 (`unrecognized privilege type "maintain"`) dan memuat satu migrasi, padahal ledger live memuat dua entri | `MAINTAIN` hanya ada di PG ≥ 17; versi dan nama tidak sama dengan ledger | 029 dipecah menjadi dua file bernama persis seperti ledger, `MAINTAIN` hanya dijalankan bila `server_version_num >= 170000` |
| T3 | Live **lebih ketat** daripada hasil replay migrasi: replay baru memberi anon `SELECT` pada 3 tabel, DML pada 2 view, `DELETE` pada tabel master, EXECUTE pada 5 fungsi internal | Perubahan tangan di live tidak pernah dimasukkan ke repo (drift) | Migrasi 031 (hanya `REVOKE`, no-op di live — dibuktikan §4) |
| T4 | `package-lock.json` tidak dilacak; CI memakai `npm install` | Lockfile tidak pernah dibuat oleh npm | Lockfile dibuat npm, dibuktikan `npm ci`; CI memakai `npm ci` |
| T5 | `supabase/config.toml` `major_version = 15`, hosted 17.12 | Tidak diperbarui | Diubah ke 17 |
| T6 | Suite integrasi hanya memodelkan default privilege lama | Shim lokal meniru perilaku lama | Mode `BCM_TEST_DEFAULT_PRIVILEGES=hosted` + job CI `integration-hosted-defaults` |
| T7 | `fetchAllPages` berhenti pada halaman pendek; bila `max-rows` < ukuran halaman, baris hilang diam-diam | Asumsi "halaman pendek = halaman terakhir" | Maju sesuai jumlah baris yang diterima, berhenti hanya pada halaman kosong; tes 6/6 |
| T8 | Sign-out global mencabut sesi aplikasi lain (kandidat juga menyebut 403 untuk akun biasa — belum terverifikasi di hosted) | `signOut()` bercakupan global | CORE: `scope: 'local'` (kandidat). POS: perbaikan v0.18.3 di branch POS |
| T9 | Dua fungsi POS di live (`get_pos_integration_contract`, `get_pos_operational_sales_summary`) memakai akhiran baris Windows (CRLF); isinya sama dengan repo | Dipasang manual (026–028 tercatat `statements NULL`) dari editor Windows | Tidak perlu perubahan database; alat pembanding baru menormalkan CRLF (§4b) |

## 4. Keamanan database — ACL sebelum / sesudah

Diukur dengan mereplay migrasi ke database PostgreSQL 16 sekali-pakai (shim Supabase). Satuan: jumlah **relasi** (tabel + view) di
schema `public` yang dipegang role tersebut.

| Metrik | A. 001–028 (default lama) | B. 001–030 | C. 001–031 | D. 001–031 (default hosted) |
| --- | --- | --- | --- | --- |
| `authenticated` TRUNCATE / TRIGGER / REFERENCES | 37 / 37 / 37 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| `anon` TRUNCATE / TRIGGER / REFERENCES | 5 / 5 / 5 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| `authenticated` DELETE | 21 | 14 | 0 | 0 |
| `anon` punya hak apa pun | 5 | 5 | 0 | 0 |
| `authenticated` INSERT/UPDATE pada view | 9 | 9 | 0 | 0 |
| 5 fungsi internal dapat di-EXECUTE `authenticated` | 5 | 5 | 0 | 0 |

(37 relasi = 28 tabel + 9 view; 5 = 3 tabel `organizations`, `system_settings`, `user_profiles` + 2 view.)

**Live (baca-saja):** `anon` tidak punya hak apa pun pada relasi `public`; `authenticated` hanya `SELECT` pada 67 relasi dan
`INSERT/UPDATE` pada 12 tabel yang memang ditulis aplikasi (brands, brand_owners, brand_contracts, brand_settlement_accounts,
outlets + 7 tabel SDM/payroll); tidak ada DELETE/TRUNCATE/TRIGGER/REFERENCES/MAINTAIN; view hanya-baca.

**Bukti migrasi 031 tidak mengubah live:** tanda tangan hak akses (173 baris: relasi, sequence, kolom, fungsi, default ACL untuk
anon/authenticated/PUBLIC) dari replay baru dibandingkan dengan live: 001–030 default lama = 45 baris berbeda; **001–031 default
lama = 17 berbeda (hanya 17 fungsi SECURITY INVOKER trigger/helper: lokal `PUBLIC=X;anon=X;authenticated=X`, live `PUBLIC=X`
— hak efektif sama)**; 001–030 default hosted = 0; **001–031 default hosted = 0**.

**Bukti smoke tidak tumpul:** `supabase/tests/api_roles_privilege_hardening_smoke.sql` diuji dengan 17 mutasi (kebocoran
TRUNCATE/REFERENCES/TRIGGER, default ACL, EXECUTE PUBLIC, DELETE pada payroll_runs/brands, SELECT anon, hak kolom anon, INSERT pada
view, hilangnya hak tulis yang dibutuhkan aplikasi) — semuanya terdeteksi di kedua mode.

## 4b. Perbandingan skema live ⇄ replay migrasi (read-only)

Alat baru (`scripts/schema-signature.sql`, `scripts/dump-schema-signature.mjs`, `scripts/compare-schema-signature.mjs`) membuat
tanda tangan md5 per objek schema `public`: tabel/view/sequence (pemilik, flag RLS), kolom (tipe, null, default, identity), constraint,
indeks, trigger, policy RLS, fungsi (pemilik + definisi lengkap), definisi view, enum, ekstensi. Hak akses (GRANT) tidak termasuk —
itu tugas smoke §4. Satu `SELECT` baca-saja; tidak menulis apa pun.

Hasil pada 2026-12-20: replay migrasi 001–031 (PostgreSQL 16.15, 482 objek: 97 fungsi, 72 tabel/view/sequence, 69 set kolom,
60 constraint, 60 indeks, 53 trigger, 59 policy, 9 view) **vs** proyek live (PostgreSQL 17.12): **482 identik, 0 berbeda, 0 hilang,
0 kelebihan**. Tiga ekstensi hanya ada di live (`pg_cron`, `pg_stat_statements`, `supabase_vault`) — ekstensi platform, informasional.
Percobaan pertama (tanpa normalisasi CRLF) menunjukkan tepat 2 fungsi berbeda; setelah `CRLF→LF` isinya identik (T9).
Artinya struktur, policy RLS, trigger, dan isi fungsi di live **sama dengan repo**; satu-satunya drift sebelumnya adalah hak akses (T3).

Cara memakai ulang (misalnya di staging sebelum/sesudah migrasi):

1. `BCM_TEST_DATABASE_URL=<server lokal sekali-pakai> node scripts/dump-schema-signature.mjs replay.json`
2. jalankan `scripts/schema-signature.sql` pada proyek yang diperiksa (SQL editor atau `psql "$DATABASE_URL" -At -f scripts/schema-signature.sql > live.txt`)
3. `node scripts/compare-schema-signature.mjs replay.json live.txt` — keluar 0 = tidak ada drift, 1 = drift (daftar objeknya dicetak).

Catatan teknis: PostgREST tidak punya operasi TRUNCATE, jadi paparan TRUNCATE adalah *defence in depth*, bukan serangan satu
permintaan REST. `ALTER DEFAULT PRIVILEGES … IN SCHEMA` tidak bisa mencabut default `PUBLIC EXECUTE` bawaan PostgreSQL (butuh
bentuk global yang sengaja tidak dipakai), sehingga setiap fungsi baru tetap wajib `revoke all … from public, anon` — audit
statis menegakkannya untuk fungsi SECURITY DEFINER.

## 5. Audit SECURITY DEFINER

73 fungsi SECURITY DEFINER di live: semua dimiliki `postgres`, semua memakai `search_path` tetap (68 `public, pg_temp`; 4
`public, storage, pg_temp`; 1 `public, auth, pg_temp`), **0** dapat di-EXECUTE `anon`, tidak ada SQL dinamis, 32 memakai kunci baris (`FOR UPDATE`).
54 dapat di-EXECUTE `authenticated` (WARN advisor "by design"); 19 internal (trigger/posting) tidak dapat dipanggil lewat API.

Dari 54 fungsi yang dapat dipanggil user login, **setiap fungsi punya otorisasi di dalam badan fungsi** (diperiksa pada replay
lokal dan inventaris live):

- 30 memakai `has_permission(...)` (matriks izin per peran);
- 20 RPC khusus owner dibuka dengan `if auth.uid() is null or not public.is_owner() then raise exception …`
  (`add_bank_holiday`, `add_variant_price`, `append_product_variants`, `approve_brand_settlement`, `cancel_unpaid_sale`,
  `close_accounting_period`, `create_brand_discount_approval`, `create_expense_request`, `create_monthly_brand_settlements`,
  `create_product_with_variants`, `decide_expense_request`, `mark_brand_settlement_paid`, `mark_expense_paid`,
  `reconcile_unknown_sale_payment`, `record_brand_transaction_fee`, `revoke_brand_discount_approval`,
  `set_organization_user_access`, `sync_brand_settlement_compensation`, `update_product_master`,
  `update_product_variant_details`);
- 4 fungsi identitas/pembantu RLS (`current_user_org_id`, `current_user_role`, `has_permission`, `is_owner`) hanya membaca
  identitas pemanggil sendiri.

Tidak ada perubahan fungsi yang diperlukan. Keterbatasan: ini pemeriksaan sumber + metadata, bukan bukti semantik; perilaku
dibuktikan oleh smoke/integrasi (mis. `sales_security_smoke`, `finance_security_smoke`, `catalog_security_smoke`).

## 6. RLS dan advisor Supabase (dievaluasi, **tidak diterapkan**)

- **14 `auth_rls_initplan` (WARN):** `profiles_select_self_or_owner`, `settings_owner_insert`, `cashier_sessions_scoped_read`,
  `sales_scoped_read`, `sale_lines_scoped_read`, `sale_payments_scoped_read`, `customer_returns_scoped_read`,
  `customer_return_lines_scoped_read`, `customer_return_stock_allocations_scoped_read`, `operational_notifications_own_read`,
  `operational_notifications_own_mark_read`, `leave_request_insert`, `payroll_run_manage`, `sale_receipt_print_events_read`.
  Perbaikan standar adalah membungkus `auth.uid()` menjadi `(select auth.uid())`. Secara semantik identik, tetapi mengubah 14
  policy keamanan; dengan data bisnis yang masih kosong manfaatnya tidak terukur. **Diusulkan sebagai migrasi terpisah setelah ada
  data uji**, bukan dimasukkan diam-diam.
- **14 `multiple_permissive_policies` (SELECT tumpang-tindih):** brand_contracts, brand_settlements, brands,
  employee_attendance, employee_compensation, employees, inventory_lots, outlets, payroll_items, payroll_periods, product_prices,
  product_variants, products, stock_ledger. Menggabungkan policy dapat mengubah siapa-melihat-apa; ditunda sampai matriks peran
  diuji di staging (`rls_role_matrix.sql`).
- **116 FK tanpa indeks (INFO) dan 7 indeks belum terpakai:** tabel bisnis masih kosong, sehingga statistik pemakaian tidak
  bermakna (indeks "belum terpakai" hanya karena belum ada query). **Tidak ada indeks dibuat atau dihapus.** Ulangi advisor setelah
  2–4 minggu data nyata; jalur panas yang pertama layak dilihat: `sale_lines`, `sale_payments`, `stock_ledger`, `journal_lines`.
- **INFO `rls_enabled_no_policy`:** `brand_sku_prefix_registry` (akses lewat RPC; disengaja).
- **WARN leaked-password protection nonaktif:** pengaturan dashboard Auth (mungkin butuh paket Pro) — tindakan pemilik.

## 7. Pagination

`src/lib/pagination.ts` (`fetchAllPages`, `fetchAllPagesResult`) dipakai di 41 titik baca; `tests/pagination-contract.test.mjs` menjaga
bahwa tidak ada pembacaan daftar tabel yang tumbuh tanpa halaman (pemindaian statis semua `src/`). Perbaikan v0.7.24: algoritma
maju sesuai jumlah baris yang benar-benar diterima dan berhenti pada halaman kosong, sehingga `max-rows` PostgREST di bawah ukuran
halaman (nilai dashboard yang tidak terlihat dari kode) tidak lagi memotong data diam-diam. Biaya: satu permintaan tambahan per
pembacaan. Teruji pada kombinasi (total, max-rows, ukuran halaman) termasuk 1800/100/500 dan 250/1/500.

## 8. Realtime (desain, tidak diaktifkan)

Publikasi `supabase_realtime` ada tetapi kosong; kedua aplikasi memakai polling (10 dtk stok/penjualan, 60 dtk katalog/harga),
cukup untuk satu toko. Bila push diinginkan: terbitkan hanya `sales`, `sale_payments`, `cashier_sessions` setelah uji staging
(RLS berlaku pada Realtime), jangan menerbitkan tabel keuangan/SDM, dan pertahankan polling sebagai cadangan. Perubahan itu
disengaja dan terpisah dari rilis ini.

## 9. Integritas transaksi POS

Jalur: `create_sale_draft_pos` → `record_sale_payment` → `finalize_paid_sale` (+ `reconcile_unknown_sale_payment` untuk non-tunai,
`record_sale_receipt_print`). Terbukti pada suite integrasi (PostgreSQL sungguhan, peran `authenticated`, RLS berlaku): satu
penjualan = satu pembayaran = satu pengurangan stok = satu jurnal seimbang 85:15; replay kunci idempotensi tidak menggandakan;
payload berbeda dengan kunci sama, kasir lain, atau client id yang dipakai ulang ditolak; 8 draft serentak dengan kunci sama
menghasilkan satu penjualan, 6 pembayaran serentak kunci sama menghasilkan satu pembayaran, 6 pembayaran serentak berkunci
berbeda hanya satu diterima (sisanya ditolak sebagai kelebihan bayar), 6 finalisasi serentak mengurangi stok dan membuat jurnal
sekali; dua terminal berjualan paralel tanpa selisih stok; jumlah selalu dihitung server (harga naik setelah terminal memuat →
membayar total lama hanya menghasilkan pembayaran sebagian yang harus dilunasi dengan sisa dari server; harga turun → membayar
total lama ditolak); buku akuntansi rekonsiliasi setelah semua lalu lintas itu.
Pencetakan struk terjadi setelah penjualan lunas dan dicatat lewat RPC terpisah (`record_sale_receipt_print`; tes POS
`receipt-print.test.mjs` mengunci alur audit-cetak). **Perilaku printer fisik saat gagal cetak: NOT VERIFIED** (butuh perangkat).
**R1** (dua terminal menjual unit terakhir) tetap keputusan pemilik — didokumentasikan dan dipin oleh tes yang berlabel
"KNOWN LIMITATION R1".

## 10. Retur / refund

CORE memiliki `request_customer_return` → `approve_customer_return` → `record_customer_refund_payout` (migrasi 0014) dan layar
"Retur & Refund"; kasir tidak memiliki layar retur di POS (R5, keputusan pemilik untuk hari pembukaan). Smoke:
`phase0_4_returns_fees_notifications_multicashier_smoke.sql` dan `financial_reconciliation_readonly.sql` (mismatch retur/refund = 0).

## 11. Pengguna, peran, sesi kasir (rekomendasi saja — tidak ada perubahan di live)

- Matriks izin live: owner 30, admin 25, supervisor 18, staff 7 (**tanpa** `sales.operate`), cashier 5 (punya `sales.operate`).
  Kasir sebenarnya sebaiknya diberi peran **`cashier`** lewat UI owner, bukan `staff`.
- Ada 1 sesi kasir berstatus terbuka (basi) di live; tutup lewat alur resmi sebelum hari pertama.
- `service_role` di live tidak memegang `SELECT/INSERT/UPDATE/DELETE` pada relasi `public` (hanya TRUNCATE/REFERENCES/TRIGGER/
  MAINTAIN). Kedua aplikasi tidak memakai service key sehingga tidak berdampak sekarang; **jangan diubah tanpa keputusan pemilik**,
  dan jangan pernah menaruh service key di frontend.

## 12. Akuntansi & BI

- Integritas akuntansi dijaga oleh trigger/RPC dan dibuktikan oleh `tests/integration/helpers/invariants.mjs` (pemeriksa buku
  yang terbukti gagal pada buku rusak) dan `financial_reconciliation_readonly.sql` (mismatch pembayaran, jurnal, alokasi 85:15,
  stok, retur, refund, settlement = 0 pada data hasil POS). Aturan 85:15 dan periode 30 hari **tidak disentuh**.
- **KPI BI belum ada** (pencarian kode/SQL: 0 hasil untuk turnover, DIO, sell-through, stock cover, GMROI, shrinkage). Data dasar
  tersedia (`stock_ledger`, `inventory_lots` dengan kedaluwarsa, `sale_lines`), tetapi basis biaya (HPP) untuk barang titipan
  vs milik toko belum diputuskan pemilik; tidak ada angka palsu yang dibuat. Status: **P2, belum dikerjakan**.

## 13. UI dan distribusi

- CORE dan POS memakai tema terang (sage green); persyaratan **dark premium black** belum dikerjakan (P3) dan tidak dapat saya
  verifikasi visual di lingkungan ini.
- Tidak ada konfigurasi Android (APK) atau Windows (installer) di kedua repo (tanpa Capacitor/Electron/Tauri). Distribusi web
  berupa build Vite + Netlify (`netlify.toml`). Semua ditunda (P4) dan **tidak boleh dinyatakan selesai**.

## 14. Kontrak integrasi (14 area) → bukti

| Area | Sumber kontrak | Bukti uji |
| --- | --- | --- |
| Database schema / RPC | `get_pos_integration_contract` (`bcm.pos` v1, revisi 26) | `pos_integration_contract_smoke.sql`, `core-to-pos.test.mjs` |
| Authentication / Permission | `has_permission`, `user_profiles`, RLS | `rls_role_matrix.sql` (staging), smoke keamanan, `00-harness` |
| Product catalog / Pricing | `variant_active_prices`, `add_variant_price` | `core-to-pos`, `server-authority` |
| Stock availability | `sellable_inventory_balances`, `stock_ledger` | `core-to-pos`, `idempotency-concurrency` |
| Checkout / Sales / Payment | RPC POS di §9 | `pos-to-core`, `server-authority`, smoke `phase7`/`phase8` |
| Return / Settlement | RPC retur §10, `create_monthly_brand_settlements` | smoke retur, `financial_reconciliation_*` |
| Realtime | polling (§8) | tidak ada (disengaja) |
| Error response | kode galat RPC terstruktur + penanganan klien | tes POS (105) dan integrasi POS (70) |

## 15. Keamanan migrasi

Hanya migrasi tambahan; tidak ada `DROP TABLE`, `TRUNCATE`, `DELETE` massal, reset auth, perubahan akun/peran/izin produksi, atau
penonaktifan RLS. Migrasi 029/030 meniru persis statement yang sudah ada di ledger live; 031 hanya `REVOKE` (no-op di live).
Rollback 029–031: `GRANT` ulang yang dicabut (tidak dianjurkan; hanya memulihkan paparan). **Belum diterapkan oleh saya ke mana pun.**
Untuk migrasi berikutnya: PR → CI hijau → terapkan lewat Supabase CLI (`supabase db push`) agar ledger menyimpan nama dan
statement; hindari SQL Editor yang meninggalkan `statements NULL` seperti pada 026–028.

## 16. Sisa pekerjaan

1. Keputusan pemilik R1 (unit stok terakhir), R2 (siapa merekonsiliasi non-tunai), R5 (retur di POS).
2. Tindakan dashboard: leaked-password protection; memberi kasir peran `cashier`; menutup sesi kasir basi.
3. Staging: skrip peran RLS, backup/restore, Netlify, perangkat & printer.
4. P2 KPI BI (butuh keputusan basis HPP), P3 UI gelap, P4 distribusi (APK/installer) — setelah izin build.
5. Ulangi advisor setelah ada data nyata (initplan/FK/indeks).
