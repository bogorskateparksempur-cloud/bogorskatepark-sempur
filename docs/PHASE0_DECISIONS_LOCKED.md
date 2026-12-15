# BCM — Keputusan Bisnis yang Dikunci untuk Implementasi

Tanggal konsolidasi: 14 Desember 2026. Dokumen ini mencatat keputusan yang telah disetujui owner selama diskusi. Jika terjadi konflik dengan contoh atau rumus lama di workbook, keputusan terbaru dalam dokumen ini yang menjadi acuan.

## Model konsinyasi dan pembagian
- Brand memperoleh 85%; toko memperoleh 15% dari harga jual awal yang disepakati.
- Bagian toko 15% dibagi menjadi: 8% satu pool gabungan gaji + seluruh kebutuhan operasional toko; 3,5% campaign sosial; 2,5% zakat; 1% Bank Collective/biaya bank.
- Pool 8% tidak dipecah ke persentase subkategori. Pengeluaran aktual dicatat manual sesuai kategori dan bukti.
- Alokasi bukan pengeluaran kas otomatis.
- Semua pajak dan biaya transaksi/provider yang menjadi beban transaksi (MDR EDC, QRIS, transfer, administrasi, dan biaya provider lain) ditanggung brand. Hak toko 15% tidak boleh dipotong. Pemetaan siapa yang wajib menyetor pajak menurut hukum tetap harus divalidasi oleh konsultan pajak; sistem membedakan pihak penyetor secara hukum dan pihak penanggung secara kontraktual.

## Promosi/diskon
- Semua promo/diskon wajib disetujui brand sebelum diaktifkan.
- Diskon ditanggung brand. Hak toko tetap 15% dari harga jual awal; hak brand 85% dikurangi diskon yang disetujui.
- Diskon tidak boleh mengurangi bagian toko. Diskon melebihi hak brand ditolak kecuali ada persetujuan khusus tertulis yang direkam.
- Promo tidak otomatis ditumpuk; kombinasi harus disetujui.

## Settlement brand
- Settlement menggunakan periode bulan kalender.
- Pembayaran penuh dilakukan tanggal 1–5 bulan berikutnya.
- Jika tanggal pembayaran jatuh pada hari libur atau bank tutup, pembayaran dilakukan pada hari kerja bank berikutnya.
- Tidak ada settlement cicilan/parsial.
- Setiap brand mendapat laporan rinci; status lunas hanya setelah pembayaran terverifikasi dan bukti/reference dicatat.
- Omzet harian/mingguan/bulanan tetap tersedia sebagai laporan, bukan jadwal settlement alternatif.

## Barang rusak/hilang dan masa titipan
- Barang rusak saat penerimaan ditolak dan dikembalikan kepada brand.
- Kerusakan akibat kelalaian toko menjadi tanggung jawab toko.
- Kerusakan akibat faktor di luar kendali toko diperiksa dengan bukti dan kesepakatan brand.
- Barang hilang wajib dicatat dan diinvestigasi.
- Jika kerusakan/kehilangan terbukti akibat kelalaian toko, kompensasi brand adalah 85% dari harga jual yang disepakati. Dicatat sebagai kewajiban toko terpisah dari penjualan dan dibayar bersama settlement bulanan.
- Masa penitipan maksimal 30 hari sejak barang diterima dan lolos pemeriksaan. Pengingat H-7, H-3, dan jatuh tempo. Tidak ada perpanjangan otomatis.
- Tidak ada biaya penyimpanan jika brand terlambat mengambil barang; toko mengingatkan dan mencatat sampai barang benar-benar diambil.

## Stok
- Stock opname wajib satu kali setiap bulan.
- Seluruh stok fisik dicocokkan dengan ledger sistem.
- Selisih wajib diperiksa. Koreksi memerlukan persetujuan owner dan audit trail.

## Penjualan, pembayaran, dan struk
- Transaksi selesai tidak boleh dihapus; koreksi dilakukan dengan reversal/adjustment dan alasan/bukti.
- Transfer diverifikasi dari kanal bank/merchant resmi; screenshot pelanggan bukan bukti final.
- EDC manual menyimpan nomor approval/reference atau bukti terminal.
- QRIS/e-wallet diverifikasi dari kanal merchant/provider yang sah.
- Setiap transaksi selesai menghasilkan struk fisik thermal dan digital PDF yang dapat dibagikan melalui WhatsApp; nomor transaksi sama.
- Jika printer gagal, struk masuk antrean cetak ulang. Cetak ulang tidak membuat transaksi baru.

## Offline POS dan sesi kasir
- Offline Mode wajib. Penjualan tunai dapat berjalan offline; EDC eksternal dicatat dengan bukti terminal. Pembayaran QRIS/transfer/e-wallet tidak boleh dianggap lunas tanpa verifikasi sah.
- Transaksi offline menggunakan ID unik dan antrean sinkronisasi idempotent. Konflik stok ditandai, bukan diselesaikan diam-diam.
- Setiap kasir menggunakan kode/PIN pribadi untuk login cepat, bukan mengetik email setiap pergantian. Email dapat dipakai untuk administrasi/pemulihan akun.
- Pergantian kasir wajib menutup sesi kasir sebelumnya (closing/logout) dan membuka sesi baru dengan kode kasir berikutnya.
- Sesi mengikuti jam kerja aktual; 8 jam adalah contoh, bukan durasi kaku.
- Setiap sesi menyimpan kasir, waktu, perangkat/outlet, saldo awal, transaksi, penerimaan/pengeluaran kas yang sah, expected cash, hitung fisik, selisih, dan status closing.
- Kasir tidak dapat mengubah transaksi atau closing final. Koreksi memerlukan owner dan audit log.
- Pergantian akun saja tidak membuktikan uang telah diserahterimakan; saldo awal dan hasil closing harus tercatat.

## Hak akses
- Pengguna Management System awal adalah owner.
- POS kelak memakai PIN/kode pribadi setiap kasir dan sesi terpisah.
- Role/permission disiapkan untuk ekspansi, tetapi tidak perlu memaksakan admin/supervisor pada rilis awal.

## Belum boleh diasumsikan
- Identitas legal, NPWP/status PKP, perlakuan PPN/pajak, dan bentuk dokumen pajak.
- Kebijakan pembulatan nominal dan perhitungan transaksi multi-item secara presisi.
- Rincian akuntansi final untuk alokasi dana, kewajiban brand, dan fee provider; validasi akuntan diperlukan.
- Batas waktu retur pelanggan karena kesalahan toko dan prosedur pilihan refund/tukar.
- Data migrasi Excel yang benar-benar historis vs data contoh, tanggal cutover, dan saldo awal.
- Detail multi-outlet ketika cabang kedua dibuka.

Keputusan bisnis tidak boleh diubah oleh implementasi teknis tanpa persetujuan owner.
