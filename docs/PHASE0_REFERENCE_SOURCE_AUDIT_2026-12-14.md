# Phase 0 — Audit Referensi Sumber (14 Desember 2026)

Dokumen ini mencatat inspeksi aktual atas tiga file referensi yang baru diterima. File referensi dipakai untuk memahami alur operasional dan pola engineering; bukan sumber untuk mengganti keputusan bisnis terbaru BCM.

## 1. File yang berhasil diperiksa

| Sumber | Hasil inspeksi | Cakupan yang diperiksa |
|---|---|---|
| `Sistem_Konsinyasi_FO.xlsx` | Berhasil dibuka | 12 sheet, struktur kolom, formula utama, contoh data, dan SOP |
| `traceconsultant1-main.zip` | Berhasil dibuka | README, core accounting, RLS entrypoint, migration inventory/opname, period lock, struktur migrasi dan tes |
| `BudskyBot-v21_1_26-R6-OPERATOR-HARDENING.zip` | Berhasil dibuka | design tokens, responsive layout/navigation, security checklist, threat model, dan tes accounting ledger |

Catatan: audit ini adalah inspeksi source dan dokumen, bukan sertifikasi keamanan atau bukti bahwa seluruh aplikasi referensi bebas defect.

## 2. Workbook konsinyasi — peta proses yang ditemukan

Workbook memiliki sheet:

1. `DASHBOARD`
2. `PENJUALAN`
3. `STOK MASUK`
4. `KAS KELUAR`
5. `SETTLEMENT`
6. `LAP ZAKAT`
7. `LAP DARURAT`
8. `LAP OPERASIONAL`
9. `MASTER BRAND`
10. `MASTER PRODUK`
11. `SETTING`
12. `SOP`

Alur operasional workbook yang dapat dipertahankan sebagai referensi kebutuhan:

- Master brand dan master produk sebagai data induk.
- Penerimaan stok dicatat per tanggal, kode produk, jenis pergerakan, kuantitas, dan keterangan.
- Penjualan menyimpan tanggal, kode produk, kuantitas, harga normal, harga diskon, harga jual, omzet, dan alokasi.
- Pengeluaran kas membedakan pembayaran penitip dari penggunaan pos dana internal.
- Settlement menampilkan saldo awal utang, hak penitip periode berjalan, pembayaran, dan sisa kewajiban.
- Laporan terpisah untuk zakat, dana darurat, dan operasional.
- SOP memuat pemisahan dana, bukti pengeluaran, larangan penggunaan dana, serta proses settlement.

Workbook berisi contoh data brand/produk/transaksi dan formula yang mengacu ke rentang baris tetap. Contoh data tidak boleh otomatis dianggap sebagai data historis sah untuk diimpor. Migrasi data memerlukan klasifikasi, rekonsiliasi, saldo awal, dan persetujuan cutover tersendiri.

## 3. Konflik workbook terhadap keputusan bisnis terbaru

**Keputusan master prompt terbaru dan dokumen `PHASE0_DECISIONS_LOCKED.md` mengungguli formula/SOP workbook yang lebih lama.** Tidak ada konflik ini yang boleh diselesaikan dengan mengubah aturan terbaru secara diam-diam.

| Topik | Workbook | Aturan BCM terbaru | Keputusan implementasi |
|---|---|---|---|
| Pembagian hasil | 85% penitip; 2,5% zakat; 7,5% dana darurat; 5% kas operasional | 85% brand; 15% toko | Gunakan 85/15 |
| Alokasi bagian toko | Zakat, darurat, operasional sebagai persentase langsung dari penjualan | 8% pool gabungan, 3,5% campaign sosial, 2,5% zakat, 1% Bank Collective | Catat alokasi terpisah dari expense aktual; jangan gunakan pos dana darurat workbook sebagai pengganti alokasi 1% Bank Collective |
| Diskon | SOP menyatakan diskon dibagi; formula hak penitip 85% dari total omzet setelah diskon | Diskon seluruhnya ditanggung brand; toko 15% dari harga awal | Wajib memakai approval brand dan formula terbaru; bagian toko tidak turun |
| Settlement | Workbook menjelaskan transfer paling lambat tanggal 7 dan memperbolehkan saldo hutang tersisa/parsial | Keputusan BCM terbaru: settlement bulanan dan tidak ada cicilan/parsial; jadwal rinci ada di keputusan terkunci | Implementasikan sesuai keputusan terbaru, bukan rumus lama workbook |
| Retur setelah penitip dibayar | SOP menyebut retur memotong pembayaran berikutnya | Koreksi wajib melalui proses retur/reversal dan pencatatan kewajiban yang dapat diaudit | Jangan mengubah transaksi historis; buat adjustment terhubung ke transaksi/settlement sumber |
| Barang titipan | Workbook menghitung stok masuk, retur/hilang/rusak, terjual, sisa | Barang bukan aset persediaan toko; harus melalui inspeksi dan ledger status | Kuantitas fisik dan custody dicatat; jangan mengakui barang konsinyasi sebagai aset toko |

### Dampak formula workbook

- Sheet `SETTING` menampilkan 85% + 2,5% + 7,5% + 5% = 100%.
- Sheet `PENJUALAN` menghitung hak penitip, zakat, dana darurat, dan operasional dari kolom `Total Omzet`; harga diskon menjadi harga jual yang dikalikan kuantitas.
- SOP workbook secara eksplisit menyatakan bahwa diskon dibagi dan 85% dihitung dari harga setelah diskon.
- Karena itu formula tersebut tidak boleh dipindahkan ke sales engine BCM.

## 4. TRACE reference — pola engineering yang layak diadaptasi

### Pola yang layak dipertimbangkan

- Migration bertahap dan kompatibel: perluas struktur yang ada alih-alih membuat tabel duplikat.
- RPC server-side dengan `SECURITY DEFINER`, `search_path` tetap, revoke privilege default, dan grant minimum yang diperlukan.
- RLS fail-closed serta isolasi organisasi/outlet.
- Audit event untuk perubahan data penting.
- State machine untuk proses opname dengan optimistic version check.
- Snapshot expected stock, perhitungan variance, approval, lalu posting sebagai satu proses terkendali.
- Period lock dan larangan mutasi periode tertutup.
- Error saat load data dibedakan dari kondisi data kosong; kegagalan baca tidak boleh berubah menjadi array kosong yang kemudian menimpa data valid.

### Pola yang tidak boleh disalin mentah

- Model inventory FIFO/costing TRACE ditujukan untuk persediaan operasional/COGS. Barang konsinyasi BCM bukan aset persediaan milik toko; FIFO valuation tidak boleh diterapkan sebagai pengakuan aset toko.
- Nama tabel, helper authorization, organisasi/client scope, serta asumsi role TRACE tidak kompatibel otomatis dengan skema BCM. Setiap pola harus disesuaikan dengan identitas organisasi, outlet, owner role, dan RLS BCM.
- Keberadaan migration atau test dalam ZIP referensi bukan bukti migration itu aman atau sudah diterapkan di lingkungan BCM.

## 5. BudskyBot reference — pola UI/engineering yang layak diadaptasi

### Design system

- Satu sumber token untuk warna, typography, spacing, radius, shadow, dan motion.
- Layout shell terpisah dari konten halaman.
- Komponen reusable dan navigasi berbasis route.
- Status aktif navigasi, drawer mobile, scrim, dan penutupan drawer setelah navigasi.
- Dock mobile dibatasi jumlah item agar tidak memenuhi layar.
- Uji kontras dan responsive behavior, bukan hanya mengandalkan tampilan desktop.

### Adaptasi visual BCM

- Ambil disiplin token, hierarki, responsive shell, dan pola interaksi.
- Jangan mengambil palet ungu neon/crypto, glass effect, atau identitas visual trading terminal.
- BCM memakai arah Premium Fashion Retail + Enterprise: netral hangat, tipografi rapi, tabel operasional terbaca, status semantik, dan animasi ringan.
- Tema light/dark harus diuji kontras; warna status tidak boleh menjadi satu-satunya pembeda.

### Engineering quality

- Security checklist harus membedakan instruksi deployment dari bukti deployment yang benar-benar dilakukan.
- Idempotency, explicit unknown states, no blind retry, and server-side authorization are useful patterns, but trading-specific signer/transaction rules are not applicable to retail POS.
- Accounting ledger tests from the reference are useful as a testing discipline; BCM must use decimal-safe monetary logic and balanced journal invariants appropriate to consignment.

## 6. Keputusan arsitektur hasil audit referensi

1. `Management System` tetap menjadi source of truth; POS hanya client transaksi yang memakai kontrak API terotorisasi.
2. Domain inventory BCM merepresentasikan custody dan status barang brand, bukan aset persediaan toko.
3. `stock_movements`/ledger menjadi sumber kuantitas; saldo adalah hasil agregasi per scope/SKU/status, bukan angka yang bebas diedit.
4. Penerimaan harus memisahkan `pending_inspection`, `accepted`, dan `rejected`; hanya accepted yang dapat dijual.
5. Consignment age dimulai pada timestamp penerimaan yang lolos inspeksi, bukan tanggal barang pertama kali datang jika masih pending.
6. Stocktake memakai snapshot, hitung fisik, investigasi, owner approval, dan posting adjustment yang immutable/auditable.
7. Penjualan dan settlement harus mengunci versi business rule dan approval yang dipakai pada saat transaksi.
8. Perubahan konfigurasi berlaku efektif ke depan; tidak menghitung ulang transaksi historis.
9. Workbook hanya menjadi sumber proses dan field legacy; formula yang bertentangan tidak menjadi sumber logika aplikasi.
10. UI BCM menggunakan token dan responsive patterns terinspirasi BudskyBot tanpa membawa visual crypto.

## 7. Risiko dan pekerjaan Phase 0 yang masih terbuka

- Perlu menyelesaikan audit source BCM per file, bukan hanya daftar modul dan migration.
- Perlu finalisasi data dictionary dan ERD yang mencakup transaksi, payment, settlement, accounting, POS, dan offline queue.
- Perlu memutuskan data workbook mana yang merupakan contoh vs data historis aktual sebelum migrasi.
- Perlu validasi akuntan untuk jurnal alokasi 15%, pajak, biaya provider, kompensasi kerusakan, dan settlement.
- Perlu melengkapi master prompt bagian 9 yang terpotong pada pesan sebelumnya sebelum mengunci semua persyaratan security.
- Perlu environment Supabase development terpisah untuk menjalankan migration, RLS, RPC, concurrency, rollback, dan integration tests.

## 8. Batas audit

Audit ini tidak melakukan import workbook, tidak mengeksekusi migration pada Supabase, tidak mengubah database production, tidak menghubungkan payment provider, dan tidak melakukan deployment. ZIP referensi diperiksa secara statis; hasil ini bukan pengesahan bahwa semua kode referensi aman untuk dipakai.
