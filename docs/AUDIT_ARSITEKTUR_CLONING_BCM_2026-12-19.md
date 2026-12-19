# Audit Arsitektur Cloning BCM — CORE v0.7.23 + POS v0.18.2

Tanggal: 2026-12-19. Dokumen yang sama disimpan di repositori CORE dan repositori POS.
Sumber yang diaudit: `BCM_CORE_DEPLOY_CANDIDATE_v0.7.22_2026-12-16.zip`, `BCM_POS_DEPLOY_CANDIDATE_v0.18.1_2026-12-16.zip`
dan arahan "Koreksi dan penegasan arsitektur BCM" (dua aplikasi terpisah, sinkronisasi dua arah menurut otoritas domain).

## 1. Kesimpulan

- **Cloning BCM berjalan sungguhan; bukan mock dan bukan sekadar struktur.** Mekanismenya bukan menyalin data: dua aplikasi
  terpisah memakai **satu database Supabase yang skemanya dimiliki CORE**. POS membaca read model dan menulis hanya lewat RPC
  idempoten berkontrak `bcm.pos` v1.
- Audit menemukan **tiga cacat nyata** yang membuat kedua aplikasi bisa tidak konsisten (F1–F3) dan beberapa masalah lain
  (bagian 5). Semuanya sudah diperbaiki dan dibuktikan dengan tes yang menjalankan **kode POS asli terhadap skema CORE asli**
  di PostgreSQL, kecuali dua risiko yang membutuhkan keputusan pemilik (R1 stok unit terakhir, R2 prosedur rekonsiliasi non-tunai).
- **Belum terbukti** di lingkungan hosted: migrasi 026–028 belum diterapkan ke project Supabase staging (tidak ada satu pun
  penulisan ke Supabase dilakukan), PostgreSQL 17 baru akan dijalankan oleh CI, dan perangkat kasir/printer/Netlify belum diuji.
- Status: **kandidat rilis kode sumber, belum disetujui produksi.**

## 2. Arsitektur yang sebenarnya

```
 BCM CORE (Management)                 Supabase: SATU database, skema dimiliki CORE                 BCM POS (kasir)
 repo, build, deploy, versi sendiri    tabel + RLS + RPC + trigger + jurnal + stock ledger         repo, build, deploy, versi sendiri
          │  mengelola master, harga, stok, ──────────►        ▲                    │  membaca read model (polling 10/60 dtk)
          │  rekonsiliasi, akuntansi                           │                    │  menulis HANYA lewat RPC idempoten
          └────────────────────────────────────────────────────┴────────────────────┘
```

- Tidak ada replikasi, antrean, atau daemon sinkronisasi → **sinkronisasi tak berujung tidak mungkin terjadi**.
- Setiap aplikasi dibangun, di-deploy, dan diberi versi sendiri; POS tidak punya migrasi database.
- Kompatibilitas dijaga oleh kontrak: `get_pos_integration_contract()` memuat id/versi kontrak, `schema_revision`,
  `minimum_schema_revision`, kapabilitas, RPC wajib, kolom read model, dan aturan bisnis (85:15, tanpa pembayaran/stok offline).
  POS memeriksanya saat start dan **berhenti** jika ada yang tidak cocok.

## 3. Otoritas per domain (satu sumber kebenaran)

| Domain | Otoritas tunggal | Aplikasi lain |
| --- | --- | --- |
| Master produk, varian, brand, kontrak brand | CORE | POS hanya membaca |
| Harga jual | CORE (`add_variant_price`, hanya owner, berlaku efektif per tanggal, append-only) | POS membaca `variant_active_prices`; server menghitung ulang harga setiap penjualan |
| Persediaan | Stock ledger CORE | POS hanya membaca `sellable_inventory_balances` |
| Transaksi penjualan | CORE (`sales`, `sale_lines`, `sale_events`), dibuat POS lewat `create_sale_draft_pos` | POS membaca penjualannya sendiri; owner melihat semua |
| Pembayaran | CORE (`record_sale_payment`; non-tunai hanya terverifikasi lewat `reconcile_unknown_sale_payment` oleh owner) | POS mencatat percobaan, tidak pernah menandai non-tunai "lunas" |
| Akuntansi, laba rugi, settlement brand | Jurnal CORE | POS tidak menampilkan; ringkasan harian POS dihitung oleh CORE |
| Retur, pembatalan | CORE | POS belum punya layar |

## 4. Klasifikasi hasil audit (6 kategori)

### (1) Bagian cloning yang sudah aktif
| Bagian | Bukti |
| --- | --- |
| Database bersama; POS tanpa migrasi; skema milik CORE | `supabase/migrations/` (CORE); POS tidak memiliki folder migrasi |
| Kontrak `bcm.pos` v1 + handshake yang berhenti jika tidak cocok | `src/lib/bcmContract.ts` (POS); `tests/integration/handshake.test.mjs` (POS, 28 tes: 20 jenis CORE "rusak" ditolak) |
| CORE → POS: produk baru, stok, harga disetujui/terjadwal, nonaktif, kontrak brand berakhir | `tests/integration/core-to-pos.test.mjs` (CORE), `catalog-reads.test.mjs` dan `end-to-end.test.mjs` (POS) |
| POS → CORE: satu penjualan = satu pembayaran, satu pengurangan stok, satu jurnal seimbang 85:15, jejak audit | `pos-to-core.test.mjs` (CORE), `end-to-end.test.mjs` (POS) |
| Idempotensi dan konkurensi (draft, pembayaran, finalisasi; 8–12 permintaan bersamaan; dua terminal) | `idempotency-concurrency.test.mjs` (CORE, 13 tes), skenario crash di `end-to-end.test.mjs` (POS) |
| Penulisan langsung ke tabel fakta ditolak; RLS membatasi pembacaan per peran; satu toko aktif | `pos-to-core.test.mjs`, `core-to-pos.test.mjs` (CORE) |
| Pemulihan setelah crash/respons hilang (identitas idempotensi disimpan sebelum permintaan dikirim) | `src/lib/checkoutFlow.mjs`, `tests/integration/end-to-end.test.mjs` (POS) |
| Polling 10 dtk (stok/penjualan) dan 60 dtk (katalog/harga) | `src/App.tsx` (POS) |

### (2) Hanya struktur / kontrak
- **Langganan Realtime di POS**: kodenya ada, tetapi tidak ada tabel yang dipublikasikan ke `supabase_realtime` sehingga tidak
  pernah menyala; yang bekerja hanya polling (R4).
- **Antrean draft offline**: hanya ada di komponen kasir lama CORE (kini tidak dirutekan untuk kasir); kontrak melarang
  pembayaran dan mutasi stok offline.
- **`minimum_client_contract_version`**: ada di kontrak tetapi POS tidak memeriksanya → sekarang diperiksa (diuji).

### (3) Masih mock
**Tidak ditemukan** di kode produksi kedua aplikasi. Tiruan (double) PostgREST/Auth hanya ada di folder tes.

### (4) Belum ada sinkronisasi
- Retur dan pembatalan dari POS: RPC ada di CORE (`request_customer_return`, `approve_customer_return`,
  `record_customer_refund_payout`, `cancel_unpaid_sale`), POS belum punya layarnya (R5).
- Dorongan Realtime (lihat atas).
- Jalur pembatalan untuk penjualan yang sudah dibayar tetapi belum difinalisasi (terkait R1).

### (5) Risiko konflik data
| Risiko | Penjelasan | Status |
| --- | --- | --- |
| **F1** | POS menagih total di layarnya sendiri; harga berubah di CORE → pembayaran sebagian menggantung (harga naik) atau ditolak (harga turun) | **Diperbaiki** |
| **F2** | POS menghitung ulang ringkasan harian dari tabel; penjualan QRIS/transfer yang sudah direkonsiliasi owner (baris tetap `unknown`) memicu alarm "total tidak cocok" palsu | **Diperbaiki** |
| **F3** | Pembacaan tanpa paginasi dan anggapan "halaman pendek = halaman terakhir" memotong data di batas 1000 baris PostgREST; harga 153 dari 1.153 varian hilang pada uji | **Diperbaiki** |
| Logika ganda | Hari bisnis Jakarta ditulis ulang di POS; adaptor kontrak ditulis dua kali (POS dan kasir lama CORE) | Duplikat hari bisnis dihapus; kedua adaptor dibandingkan oleh tes handshake |
| **R1** | Draft tidak mencadangkan stok; dua terminal menjual unit terakhir → penjualan kedua menggantung | **Belum diperbaiki** (butuh keputusan pemilik) |

### (6) Perlu perbaikan → hasil
| Perbaikan | Hasil |
| --- | --- |
| F1, F2, F3 | Selesai, terbukti (bagian 5) |
| `server_release` kontrak tertulis 0.7.18 | Menjadi 0.7.23; tes menjaga agar tidak lebih baru dari paket |
| POS tidak bisa di-build (`erasableSyntaxOnly` tidak didukung TypeScript 5.7.2; salah tipe `onClick`) | Diperbaiki; `tsc` dan build lolos dari salinan bersih |
| Tiga asersi smoke SQL usang/terbalik | Diperbaiki dengan pemeriksaan mutasi |
| Runner staging menganggap seluruh migrasi belum diterapkan bila ledger diisi lewat dashboard | Pencocokan ledger berdasarkan versi atau nama |
| Tes POS hanya memeriksa teks sumber | 70 tes integrasi POS + 61 tes integrasi CORE pada skema asli |

## 5. Temuan dan perbaikan

- **F1 — nominal pembayaran harus dari server.** POS membaca ulang draft dari CORE dan menagih tepat `amount_due`. Jika berbeda
  dengan layar, **tidak ada pembayaran yang dicatat**: kasir melihat total yang benar dan mengonfirmasinya kepada pelanggan.
  `takePayment` tidak punya parameter nominal, sehingga kode tidak dapat mencatat nominal lain.
  Bukti: `tests/integration/server-authority.test.mjs` (POS, 10 tes) dan `server-authority.test.mjs` (CORE, 5 tes).
- **F2 — ringkasan harian dihitung CORE.** Migrasi 028 menambah `get_pos_operational_sales_summary` (aturan tender terverifikasi
  yang sama dengan posting jurnal, hari bisnis Asia/Jakarta, cakupan baca yang sama dengan kasir). Payload yang rusak adalah
  galat, bukan nol. Bukti: `daily-summary.test.mjs` (POS, 7 tes; kode lama v0.18.1 disimpan sebagai jangkar dan terbukti
  memberi alarm palsu pada data yang sama) dan `operational-summary.test.mjs` (CORE, 11 tes).
- **F3 — pembacaan lengkap.** Harga dibaca dari view satu-baris-per-varian `variant_active_prices` (kini dideklarasikan di
  kontrak bersama `brands` dan `brand_contracts`); semua daftar dibaca dengan paginasi yang memverifikasi jumlah total dan
  mengulang atau gagal, tidak pernah mengembalikan daftar sebagian. Bukti: `catalog-reads.test.mjs` (POS, 12 tes; batas 1, 2, 3, 1000).
- **Handshake POS** kini juga memeriksa `minimum_client_contract_version` (sebelumnya hanya adaptor kasir CORE).

## 6. Hal yang dilarang dan bagaimana dicegah

| Tidak boleh terjadi | Pencegahan | Bukti |
| --- | --- | --- |
| Sinkronisasi tak berujung | Tidak ada daemon/replikasi/trigger lintas aplikasi; POS tidak menulis tabel fakta; polling hanya membaca | `pos-to-core.test.mjs` (penulisan langsung ditolak) |
| Record ganda | Kunci idempotensi terikat pada payload; `client_transaction_id` unik; ulang yang sama mengembalikan record lama (`replayed: true`) | `idempotency-concurrency.test.mjs`; POS `end-to-end.test.mjs` (crash dan respons hilang) |
| Stok berkurang dua kali | Pengurangan stok hanya di `finalize_paid_sale` (atomik, satu jurnal); finalisasi paralel/ulang = satu pengurangan | CORE: finalisasi paralel; POS: "finalize berhasil tetapi respons hilang" |
| Pembayaran ganda | Kunci idempotensi per pembayaran; kelebihan bayar ditolak; ulang memakai identitas yang sama | POS `end-to-end.test.mjs` ("respons pembayaran hilang", "Bayar dua kali") |
| Harga bertabrakan | Harga hanya dari CORE, append-only dan efektif per tanggal; server menghitung ulang setiap penjualan; POS menagih nominal server | `catalog-reads.test.mjs`, `server-authority.test.mjs` |
| Stok basi | Polling 10 dtk; server memeriksa stok saat finalisasi; terminal lain langsung melihat penjualan terminal pertama | `end-to-end.test.mjs` (dua terminal). **Sisa risiko R1** |
| Transaksi penjualan hilang | Identitas disimpan sebelum permintaan dikirim, lalu dipulihkan; tidak ada penjualan tanpa baris | `end-to-end.test.mjs` ("lima checkout dimulai, lima penjualan ada"); skrip rekonsiliasi `PASS` |
| Laporan keuangan tidak konsisten | Akuntansi hanya di CORE; POS menampilkan angka yang dihitung CORE; invariants buku besar diperiksa setelah tiap skenario | `01-invariants.test.mjs`, `daily-summary.test.mjs`, `financial_reconciliation_readonly.sql` → `RECONCILIATION PASS` |

## 7. Bukti pengujian (2026-12-19)

| Pemeriksaan | Hasil |
| --- | --- |
| CORE `npm test` | 142 tes: 140 lulus, 0 gagal, 2 dilewati (tes proxy typecheck, memang dilewati bila dependensi asli terpasang) |
| CORE `npm run test:integration` (PostgreSQL 16.15) | **61/61 lulus** |
| POS `npm test` | **105/105 lulus** |
| POS `npm run test:integration` (PostgreSQL 16.15, skema CORE asli) | **70/70 lulus** (server-authority 10, catalog-reads 12, daily-summary 7, handshake 28, end-to-end 13) |
| CORE `audit:sql` / `verify:migrations` | 28 migrasi, 0 error, 0 warning / lulus (26 file smoke) |
| Smoke SQL yang dapat dijalankan | 23 dari 26 file lulus; 3 sisanya skrip psql khusus staging |
| `financial_reconciliation_readonly.sql` pada data penjualan POS | `RECONCILIATION PASS`, semua selisih 0 |
| `tsc`/build kedua aplikasi; `npm ci` dari salinan bersih POS | lulus |
| Pemeriksaan mutasi (kode sengaja dirusak, tes wajib merah) | semua terdeteksi: asersi kontrak SQL (3/3), pemeriksa buku besar, pemeriksaan versi klien minimum, pemakaian ulang penjualan tertunda, penolakan melanjutkan penjualan yang sudah dibayar, nominal ≠ nominal server |
| PostgreSQL 17 | Dijalankan oleh job CI `integration` (belum dijalankan; repo POS belum ada di GitHub, dan PR CORE belum di-merge) |

## 8. Yang belum terbukti dan keputusan pemilik

1. **Terapkan migrasi 026, 027, 028 ke project staging** (butuh persetujuan; saat pemeriksaan baca-saja ledger staging berisi 25
   migrasi, terakhir `20261215161930`). Sampai itu dilakukan, POS 0.18.2 menolak start karena kontrak masih revisi 25.
2. **R1** — pilih: cadangan stok lunak saat draft, alur owner "batalkan penjualan dibayar-belum-final", atau keduanya.
3. **R2** — prosedur rekonsiliasi QRIS/transfer: penjualan non-tunai baru dihitung dan stoknya baru berkurang setelah owner merekonsiliasi
   dan penjualan difinalisasi.
4. **R4** — apakah perlu Realtime (polling 10 dtk cukup untuk satu toko). **R5** — apakah hari pertama boleh tanpa layar retur di POS.
5. Buat repositori GitHub untuk POS; set variabel `BCM_CORE_REF`; pertimbangkan membuat repositori CORE privat; merge PR CORE.
6. Pengaturan Supabase: aktifkan perlindungan kata sandi bocor (Auth); cek `max_rows` PostgREST.
7. Uji di perangkat kasir, printer, dan deploy Netlify; latihan backup/restore; validasi akuntan atas bagan akun dan jurnal.

Rincian risiko: `docs/RESIDUAL_RISKS_v0.7.23.md` (CORE).

## 9. Menjalankan ulang bukti

```bash
# CORE
BCM_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:integration
npm test && npm run audit:sql && npm run verify:migrations

# POS (CORE harus berada di ../bogorskatepark-sempur atau set BCM_CORE_REPO_PATH, sudah `npm install`)
npm ci && npm test
BCM_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:integration
```

Server PostgreSQL harus sekali pakai (misalnya `docker run --rm -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:17`);
kit tes menolak host Supabase.
