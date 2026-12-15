# Audit v0.7.18 (lanjutan dari v0.7.17)

Temuan yang diverifikasi dari sumber (E2 statis, E1 untuk tes Node):

| ID | Sev | Temuan | Status |
|----|-----|--------|--------|
| G-01 | HIGH | Tidak ada UI/RPC untuk kontrak brand; tanpa kontrak aktif tidak ada harga jual dan penjualan ditolak | FIXED (`BrandContracts.tsx`) |
| G-02 | MEDIUM | Tanggal bisnis memakai `toISOString().slice` (hari UTC, salah 00:00–07:00 WIB) di Laporan, Pengaturan, Penerimaan, HR | FIXED |
| G-03 | MEDIUM | Dashboard menampilkan tombol ke layar di luar peran | FIXED |
| G-04 | LOW | Menu Keuangan/Retur ganda membuka halaman sama (F-13) | FIXED (fokus bagian) |
| G-05 | LOW | Finance gagal dimuat bila outlet kosong (`.single()`) | FIXED |
| G-06 | LOW | Retur: item transaksi bisa hilang di luar batas 3.000 baris | FIXED |

Diperiksa dan benar: 38 pemanggilan RPC vs SQL, kolom select vs skema, handshake POS vs migrasi 024.
Belum terbukti: build asli, eksekusi SQL, RLS, browser (tanpa jaringan/DB). Rekening settlement brand belum punya UI (open item #11).
