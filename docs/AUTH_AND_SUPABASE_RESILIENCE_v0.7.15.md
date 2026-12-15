# BCM v0.7.15 — Auth & Supabase Resilience

## Tujuan
Mencegah aplikasi terlihat macet atau salah menyatakan akun tidak berhak ketika layanan autentikasi/database mengalami gangguan. Perubahan ini tidak mengubah skema transaksi, ledger, settlement, kepemilikan, maupun pembagian Brand 85% / Store 15%.

## Perubahan frontend
- Pemeriksaan sesi Supabase memiliki batas waktu 12 detik; layar boot tidak dibiarkan menunggu tanpa batas.
- Listener `onAuthStateChange` dipasang selama lifecycle aplikasi dan dilepas saat komponen dibongkar.
- Login memiliki batas waktu dan pesan yang membedakan kredensial salah, email belum dikonfirmasi, rate limit, timeout, serta kegagalan jaringan.
- Jika URL/key Supabase tidak tersedia saat build, UI menjelaskan variabel yang perlu diperiksa; aplikasi tidak menganggap login berhasil.
- Verifikasi `user_profiles` memiliki batas waktu sendiri. Gangguan database menghasilkan status sementara `unavailable`, bukan salah diklasifikasikan sebagai akun ditolak.
- Ada tindakan retry untuk pemeriksaan sesi dan verifikasi profil.
- Tidak ada fallback diam-diam ke database lokal/demo untuk data operasional.

## Konfigurasi deployment wajib
Pastikan environment variable berikut tersedia pada build production (Netlify Build environment, bukan hanya deploy runtime):
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (publishable/anon key saja)

Setelah mengubah environment variable, jalankan deploy baru agar nilainya masuk ke bundle Vite. Jangan pernah memasukkan `service_role` key ke variabel `VITE_*` atau browser.

## Batas verifikasi
Perubahan source dan tes kontrak lokal dapat diperiksa di paket ini. Login nyata, email confirmation/SMTP, status project Supabase, RLS production, dan deploy Netlify tetap harus diuji pada project pemilik karena kredensial dan akses deployment tidak tersedia di workspace ini.


## Pemeriksaan kesehatan backend di workspace
- Setelah pengguna berhasil lolos autentikasi dan verifikasi peran, banner status melakukan satu pemeriksaan read-only ke `user_profiles` dengan batas waktu 8 detik.
- Status membedakan perangkat offline, pemeriksaan berjalan, backend terjangkau, dan backend tidak tersedia/kendala akses.
- Tombol `Periksa lagi`, event browser `online`/`offline`, dan saat tab kembali terlihat memicu pemeriksaan ulang.
- Pemeriksaan ini tidak menulis data, tidak menjalankan ping berkala, dan tidak dimaksudkan untuk menjaga proyek Supabase Free tetap aktif. Penggunaan berkala sebagai keep-alive justru tidak boleh dianggap solusi yang andal atau dijanjikan.
- Ketika database gagal diverifikasi, aplikasi tetap tidak memberikan hak akses sementara.
