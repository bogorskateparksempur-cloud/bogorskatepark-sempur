# BCM — Supabase Free Recovery Runbook

## Tujuan dan batas
Panduan ini menangani project Supabase Free yang dijeda karena aktivitas database rendah, gangguan layanan, atau salah konfigurasi. Aplikasi tidak dapat membangunkan project yang dijeda dari browser. Jangan memasang ping/cron sebagai janji anti-pause; kebijakan platform dapat berubah dan ping bukan pengganti paket dengan SLA.

## Ketika BCM gagal tersambung
1. Periksa koneksi internet perangkat dan buka Supabase Dashboard secara terpisah.
2. Pilih organisasi dan project yang dipakai BCM. Periksa status project.
3. Jika status `Paused`, gunakan tindakan `Resume project` di Dashboard. Tunggu sampai status aktif dan layanan database/API pulih.
4. Jika status `Active`, jangan langsung mengubah environment variable. Periksa project URL, public anon/publishable key, Authentication settings, URL redirect, migration, dan RLS.
5. Jika status `Restricted` atau ada indikasi billing/quota, selesaikan pembatasan di Dashboard sebelum mengubah aplikasi.
6. Setelah aktif, buka BCM, login, tekan `Periksa lagi`, dan validasi dashboard serta modul yang relevan. Periksa transaksi yang sebelumnya berstatus pending/unknown melalui alur rekonsiliasi resmi; jangan membuat ulang pembayaran hanya karena browser timeout.

## Perlindungan data
- Jangan menjalankan restore ke production sebagai percobaan.
- Buat backup baru sebelum perubahan database/restore dan simpan di lokasi terpisah dari project Supabase.
- Jalankan restore drill hanya pada database staging yang berbeda dari sumber backup; tooling BCM menolak target yang sama.
- Jangan mengedit, menghapus, atau menghitung ulang transaksi historis, jurnal, settlement, maupun ledger untuk memperbaiki koneksi.
- Pembagian Brand 85% dan Store 15% adalah aturan bisnis terkunci dan tidak boleh berubah akibat prosedur recovery.

## Backup pada paket Free
Jangan menganggap paket Free menyediakan backup otomatis terkelola setara paket berbayar. BCM menyediakan skrip backup/restore PostgreSQL, tetapi skrip tersebut baru bekerja jika operator menyediakan `DATABASE_URL`, utilitas PostgreSQL yang sesuai, penyimpanan eksternal yang aman, dan jadwal eksekusi. Uji backup dengan restore ke staging dan verifikasi checksum/snapshot. Jangan menyimpan credential di repository atau artifact publik.

## Kriteria pemulihan
- Status project Supabase Active.
- Login dan verifikasi profil berhasil.
- RLS tetap menolak akses tanpa izin.
- Dashboard membaca data aktual; tidak ada angka simulasi.
- Transaksi pending/unknown direkonsiliasi melalui prosedur resmi.
- Pemeriksaan rekonsiliasi finansial dan persediaan lolos sebelum operasional dilanjutkan.
