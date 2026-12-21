// Pure helpers and the KPI catalogue for the analytics workspace. Plain .mjs (with a .d.mts next to it) so that
// node --test can exercise it without a bundler, the same way src/lib/jakartaDateRange.mjs is tested.
//
// Nothing here talks to the database. Every figure shown by the workspace is produced by the read-only SQL functions of
// migration 20261221090000; this file only chooses periods, formats values and describes what each KPI means.

const JAKARTA = 'Asia/Jakarta';
const DAY_MS = 86_400_000;

/** The database functions refuse longer ranges (22023), so the screen refuses them first. */
export const MAX_RANGE_DAYS = 1100;

const pad2 = (value) => String(value).padStart(2, '0');
const toUtcMs = (iso) => {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
};
const fromUtcMs = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Calendar date (YYYY-MM-DD) of an instant in Asia/Jakarta, never the UTC day. */
export function jakartaToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: JAKARTA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromUtcMs(toUtcMs(value)) === value;
}

export function addDays(iso, delta) {
  return fromUtcMs(toUtcMs(iso) + delta * DAY_MS);
}

/** Whole calendar days from `from` to `to` (0 when equal). */
export function daysBetween(from, to) {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export const PERIOD_PRESETS = [
  { key: 'today', label: 'Hari ini' },
  { key: 'last7', label: '7 hari' },
  { key: 'last30', label: '30 hari' },
  { key: 'thisMonth', label: 'Bulan ini' },
  { key: 'lastMonth', label: 'Bulan lalu' },
  { key: 'thisYear', label: 'Tahun ini' }
];

/** Inclusive Jakarta date range of a preset. last7 = today and the 6 days before it, last30 = today and the 29 before. */
export function periodPreset(key, now = new Date()) {
  const today = jakartaToday(now);
  const [year, month] = today.split('-').map(Number);
  const monthStart = `${year}-${pad2(month)}-01`;
  switch (key) {
    case 'today':
      return { from: today, to: today };
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'thisMonth':
      return { from: monthStart, to: today };
    case 'lastMonth': {
      const previousYear = month === 1 ? year - 1 : year;
      const previousMonth = month === 1 ? 12 : month - 1;
      return { from: `${previousYear}-${pad2(previousMonth)}-01`, to: addDays(monthStart, -1) };
    }
    case 'thisYear':
      return { from: `${year}-01-01`, to: today };
    default:
      throw new RangeError(`Unknown period preset: ${String(key)}`);
  }
}

/** { ok: true } or { ok: false, message } - the same rules the SQL functions enforce (22023). */
export function validateRange(from, to) {
  if (!isIsoDate(from) || !isIsoDate(to)) return { ok: false, message: 'Isi tanggal mulai dan tanggal akhir dengan benar.' };
  if (from > to) return { ok: false, message: 'Tanggal mulai tidak boleh setelah tanggal akhir.' };
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return { ok: false, message: `Rentang maksimal ${MAX_RANGE_DAYS} hari.` };
  return { ok: true, message: '' };
}

/** Day buckets for up to two months, week buckets up to about nine months, month buckets beyond that. */
export function suggestBucket(from, to) {
  const span = daysBetween(from, to) + 1;
  if (span <= 62) return 'day';
  if (span <= 270) return 'week';
  return 'month';
}

// ---------------------------------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------------------------------
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

const decimal = (value, digits) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);

/** A missing value is a dash, never 0, NaN or Infinity (no division by zero is hidden behind a number). */
export function formatCount(value) {
  const number = toNumber(value);
  return number === null ? '—' : new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(number);
}
export function formatDecimal(value, digits = 1) {
  const number = toNumber(value);
  return number === null ? '—' : decimal(number, digits);
}
export function formatPercent(value, digits = 1) {
  const number = toNumber(value);
  return number === null ? '—' : `${decimal(number, digits)}%`;
}
export function formatDays(value, digits = 1) {
  const number = toNumber(value);
  return number === null ? '—' : `${decimal(number, digits)} hari`;
}
export function formatRupiah(value) {
  const number = toNumber(value);
  return number === null ? '—' : new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(number);
}

export const MOVEMENT_CLASSES = {
  fast: 'Cepat laku',
  normal: 'Normal',
  slow: 'Lambat',
  dead: 'Tidak bergerak',
  anomaly: 'Anomali stok'
};
export const movementClassLabel = (value) => MOVEMENT_CLASSES[value] ?? 'Tidak diketahui';

/** Stock ledger movement types (stock_ledger.movement_type) plus the opening row the stock card adds. */
export const MOVEMENT_TYPE_LABELS = {
  opening_balance: 'Saldo awal',
  accepted_receipt: 'Penerimaan barang',
  sale: 'Penjualan',
  return_from_customer: 'Retur pelanggan',
  damage: 'Barang rusak',
  loss: 'Barang hilang',
  brand_return: 'Retur ke brand',
  stocktake_adjustment: 'Selisih opname',
  investigation_hold: 'Tahan investigasi',
  investigation_release: 'Lepas investigasi'
};
export const movementTypeLabel = (value) => MOVEMENT_TYPE_LABELS[value] ?? String(value ?? '—');

/** Journal source types (journal_entries.source_type). */
export const JOURNAL_SOURCE_LABELS = {
  sale: 'Penjualan',
  brand_fee: 'Biaya brand',
  brand_settlement: 'Settlement brand',
  expense: 'Pengeluaran',
  manual_adjustment: 'Penyesuaian manual',
  compensation_liability: 'Kewajiban kompensasi',
  sale_return: 'Retur penjualan',
  provider_fee_adjustment: 'Koreksi biaya provider',
  refund_payout: 'Pembayaran refund'
};
export const journalSourceLabel = (value) => JOURNAL_SOURCE_LABELS[value] ?? String(value ?? '—');

/** A readable message for a PostgREST / PostgreSQL error coming back from one of the analytics functions. */
export function analyticsErrorMessage(error) {
  const code = typeof error === 'object' && error !== null ? error.code : undefined;
  if (code === '42501') return 'Akses ditolak: peran akun ini tidak memiliki izin untuk laporan tersebut.';
  if (code === '22023') return `Parameter laporan tidak valid (periksa tanggal; rentang maksimal ${MAX_RANGE_DAYS} hari).`;
  if (code === 'P0002') return 'Outlet tidak ditemukan.';
  if (code === 'PGRST202' || code === '42883') return 'Fungsi analitik belum tersedia di database ini (migrasi 032 belum diterapkan).';
  const message = typeof error === 'object' && error !== null && typeof error.message === 'string' ? error.message : '';
  return message || 'Laporan belum dapat dimuat.';
}

// ---------------------------------------------------------------------------------------------------------------------
// CSV export. Text that starts with = + - @ TAB or CR is neutralised so a spreadsheet never runs it as a formula; real
// numbers (typeof number) are written as they are, so a negative balance stays a number.
// ---------------------------------------------------------------------------------------------------------------------
export function csvCell(value) {
  if (value === null || value === undefined) return '""';
  const isNumber = typeof value === 'number' && Number.isFinite(value);
  let text = String(value);
  if (!isNumber && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** UTF-8 with BOM (Excel) and CRLF line ends. */
export function toCsv(headers, rows) {
  return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

export function csvFileName(topic, from, to) {
  const safe = String(topic).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'laporan';
  return to && to !== from ? `bcm-${safe}-${from}_${to}.csv` : `bcm-${safe}-${from}.csv`;
}

// ---------------------------------------------------------------------------------------------------------------------
// KPI catalogue: the twenty KPIs the business asked for, what each one means, where it comes from and what happens when
// there is no data. `status: 'blocked'` means the KPI is NOT computed on purpose: it needs a cost basis (HPP) that the
// owner has not approved yet (decision D1), and the system never fills that gap with an assumption.
//   source  = the SQL function that produces the figure (checked against the migration by tests/analytics-ui.test.mjs)
//   tab     = where the figure appears in the workspace
// ---------------------------------------------------------------------------------------------------------------------
const D1 = 'Menunggu keputusan pemilik D1 (dasar HPP). Tidak dihitung dengan asumsi.';

export const KPI_CATALOGUE = [
  {
    key: 'omzet', label: 'Omzet', status: 'computed', tab: 'sales', source: 'analytics_sales_summary',
    definition: 'Jumlah yang dibayar pelanggan untuk penjualan lunas, setelah diskon.',
    formula: 'Σ sales.amount_due (status paid dan payment_state paid)',
    period: 'paid_at, hari kalender Asia/Jakarta', aggregation: 'Jumlah per transaksi lunas; retur ditampilkan terpisah dan tidak mengurangi omzet.',
    emptyData: 'Tanpa transaksi: semua nilai 0, rata-rata keranjang kosong (—).',
    consignment: 'Omzet bukan pendapatan toko: sebagian besar adalah hak brand. Keduanya dipisahkan.'
  },
  {
    key: 'gross_profit', label: 'Gross Profit', status: 'blocked', tab: 'sales', source: null,
    definition: 'Pendapatan dikurangi harga pokok penjualan (HPP).', formula: 'Pendapatan toko − HPP',
    period: '—', aggregation: '—', emptyData: '—',
    consignment: 'Konsinyasi murni tidak punya HPP; stok milik toko butuh biaya perolehan per lot yang belum ada.',
    blockedReason: D1
  },
  {
    key: 'net_profit', label: 'Net Profit', status: 'computed', tab: 'finance', source: 'analytics_profit_loss',
    definition: 'Pendapatan bagi hasil toko dikurangi beban yang sudah dijurnal pada periode.',
    formula: 'Σ akun pendapatan − Σ akun beban dari jurnal berstatus posted',
    period: 'journal_date', aggregation: 'Jumlah per akun, saldo normal kredit untuk pendapatan dan debit untuk beban.',
    emptyData: 'Tanpa jurnal: 0.',
    consignment: 'Hanya hak bagi hasil toko yang menjadi pendapatan; hak brand adalah utang brand, bukan pendapatan. Beban payroll belum dijurnal sehingga belum termasuk.'
  },
  {
    key: 'gross_margin', label: 'Gross Margin', status: 'blocked', tab: 'sales', source: null,
    definition: 'Gross Profit dibagi pendapatan.', formula: 'Gross Profit ÷ pendapatan',
    period: '—', aggregation: '—', emptyData: '—',
    consignment: 'Bergantung pada keputusan HPP yang sama dengan Gross Profit.', blockedReason: D1
  },
  {
    key: 'inventory_turnover', label: 'Inventory Turnover (unit)', status: 'computed', tab: 'inventory', source: 'analytics_inventory_kpis',
    definition: 'Berapa kali stok berputar pada periode, dihitung dengan unit, bukan nilai biaya.',
    formula: 'Unit terjual ÷ rata-rata stok ((stok awal + stok akhir) ÷ 2)',
    period: 'Rentang tanggal dipilih (hari Jakarta)', aggregation: 'Dari ledger stok; rata-rata dua titik.',
    emptyData: 'Rata-rata stok 0: kosong (—), tidak ada pembagian dengan nol.',
    consignment: 'Basis unit karena barang titipan bukan aset toko; versi nilai menunggu D1.'
  },
  {
    key: 'days_of_inventory', label: 'Days of Inventory (DIO, unit)', status: 'computed', tab: 'inventory', source: 'analytics_inventory_kpis',
    definition: 'Rata-rata lama stok bertahan sebelum terjual, berbasis unit.',
    formula: 'Hari periode × rata-rata stok ÷ unit terjual',
    period: 'Rentang tanggal dipilih', aggregation: 'Dari ledger stok.',
    emptyData: 'Tanpa penjualan: kosong (—).', consignment: 'Basis unit; versi nilai menunggu D1.'
  },
  {
    key: 'sell_through', label: 'Sell-through', status: 'computed', tab: 'inventory', source: 'analytics_inventory_kpis',
    definition: 'Porsi stok yang tersedia pada periode yang sudah terjual.',
    formula: 'Unit terjual ÷ (stok awal + penerimaan periode) × 100',
    period: 'Rentang tanggal dipilih; per SKU memakai jendela hari (default 30)', aggregation: 'Dari ledger stok.',
    emptyData: 'Tanpa stok awal dan penerimaan: kosong (—).', consignment: 'Barang titipan dihitung sama dengan unit lain; yang berbeda hanya hak finansialnya.'
  },
  {
    key: 'stock_cover', label: 'Stock Cover', status: 'computed', tab: 'inventory', source: 'analytics_inventory_kpis',
    definition: 'Berapa hari stok tersisa cukup bila laju jual rata-rata periode berlanjut.',
    formula: 'Stok akhir ÷ (unit terjual ÷ hari periode)',
    period: 'Rentang tanggal dipilih', aggregation: 'Per periode dan per SKU.',
    emptyData: 'Tanpa penjualan: kosong (—).', consignment: 'Stok titipan berumur 30 hari; cover di atas sisa masa titipan perlu dibaca bersama Aging.'
  },
  {
    key: 'gmroi', label: 'GMROI', status: 'blocked', tab: 'inventory', source: null,
    definition: 'Laba kotor per rupiah investasi persediaan.', formula: 'Gross Profit ÷ rata-rata nilai persediaan (biaya)',
    period: '—', aggregation: '—', emptyData: '—',
    consignment: 'Persediaan konsinyasi bukan investasi toko; hanya relevan untuk stok milik toko, yang belum punya biaya perolehan.',
    blockedReason: D1
  },
  {
    key: 'inventory_aging', label: 'Inventory Aging', status: 'computed', tab: 'inventory', source: 'analytics_inventory_aging',
    definition: 'Sebaran sisa stok menurut umur lot sejak diterima.',
    formula: 'Umur = hari sejak accepted_at; lima kelas: 0-7, 8-14, 15-21, 22-30, > 30 hari',
    period: 'Posisi pada tanggal tertentu (default hari ini)', aggregation: 'Per lot dengan sisa stok > 0; kelas tanpa stok tetap tampil 0.',
    emptyData: 'Tanpa stok: lima kelas bernilai 0.', consignment: 'Setiap lot berakhir 30 hari setelah diterima; kelas > 30 hari adalah stok yang melewati masa titipan.'
  },
  {
    key: 'shrinkage', label: 'Shrinkage', status: 'computed', tab: 'inventory', source: 'analytics_inventory_kpis',
    definition: 'Stok yang hilang di luar penjualan.',
    formula: 'Rusak + hilang + selisih opname kurang; selisih lebih dilaporkan terpisah dan tidak menutup susut',
    period: 'Rentang tanggal dipilih', aggregation: 'Jumlah unit dari ledger; persen terhadap (stok awal + penerimaan).',
    emptyData: 'Tanpa stok awal dan penerimaan: persen kosong (—).', consignment: 'Kerusakan dan kehilangan barang titipan memengaruhi kewajiban kompensasi ke brand.'
  },
  {
    key: 'dead_stock', label: 'Dead Stock', status: 'computed', tab: 'inventory', source: 'analytics_inventory_position',
    definition: 'SKU yang masih punya stok tetapi tidak laku sama sekali pada jendela hari.',
    formula: 'Stok > 0 dan unit terjual dalam jendela = 0',
    period: 'Jendela hari (default 30)', aggregation: 'Per SKU.', emptyData: 'Tanpa SKU berstatus ini: daftar kosong.',
    consignment: 'Batas ambang adalah parameter yang bisa diubah di layar.'
  },
  {
    key: 'fast_moving', label: 'Fast Moving', status: 'computed', tab: 'inventory', source: 'analytics_inventory_position',
    definition: 'SKU dengan sell-through tinggi pada jendela hari.', formula: 'Sell-through ≥ ambang cepat (default 50%)',
    period: 'Jendela hari (default 30)', aggregation: 'Per SKU; saran restock = max(0, ⌈rata-rata harian × target cover⌉ − stok).',
    emptyData: 'Tanpa SKU berstatus ini: daftar kosong.', consignment: 'Saran restock hanyalah usulan; penerimaan tetap lewat proses inspeksi.'
  },
  {
    key: 'slow_moving', label: 'Slow Moving', status: 'computed', tab: 'inventory', source: 'analytics_inventory_position',
    definition: 'SKU dengan sell-through rendah tetapi masih ada penjualan.', formula: 'Stok > 0 dan sell-through < ambang lambat (default 20%)',
    period: 'Jendela hari (default 30)', aggregation: 'Per SKU.', emptyData: 'Tanpa SKU berstatus ini: daftar kosong.',
    consignment: 'Batas ambang adalah parameter yang bisa diubah di layar.'
  },
  {
    key: 'brand_performance', label: 'Brand Performance', status: 'computed', tab: 'sales', source: 'analytics_brand_performance',
    definition: 'Omzet, hak brand dan pendapatan toko per brand.', formula: 'Σ per sale_lines dikelompokkan per brand; % = omzet brand ÷ omzet total',
    period: 'paid_at', aggregation: 'Jumlah per brand; total sama dengan ringkasan.', emptyData: 'Tanpa penjualan: tabel kosong.',
    consignment: 'Pendapatan toko = 15% harga asli, brand menanggung diskon.'
  },
  {
    key: 'category_performance', label: 'Category Performance', status: 'computed', tab: 'sales', source: 'analytics_category_performance',
    definition: 'Omzet dan pendapatan toko per kategori produk.', formula: 'Σ per sale_lines dikelompokkan per kategori',
    period: 'paid_at', aggregation: 'Jumlah per kategori; tanpa kategori menjadi “Tanpa kategori”.', emptyData: 'Tanpa penjualan: tabel kosong.',
    consignment: 'Sama dengan Brand Performance.'
  },
  {
    key: 'outlet_performance', label: 'Outlet Performance', status: 'computed', tab: 'sales', source: 'analytics_outlet_performance',
    definition: 'Omzet, transaksi dan rata-rata keranjang per outlet.', formula: 'Σ per sales dikelompokkan per outlet',
    period: 'paid_at', aggregation: 'Jumlah per outlet.', emptyData: 'Tanpa penjualan: tabel kosong.',
    consignment: 'Saat ini hanya satu outlet aktif (aturan satu toko).'
  },
  {
    key: 'sales_trend', label: 'Sales Trend', status: 'computed', tab: 'sales', source: 'analytics_sales_trend',
    definition: 'Omzet dan pendapatan toko per hari, minggu atau bulan.', formula: 'Σ per bucket; hari tanpa penjualan tetap tampil sebagai 0',
    period: 'paid_at; minggu mulai Senin, bulan mulai tanggal 1', aggregation: 'Jumlah per bucket.', emptyData: 'Semua bucket bernilai 0.',
    consignment: 'Omzet dan pendapatan toko ditampilkan sebagai dua seri terpisah.'
  },
  {
    key: 'profitability', label: 'Profitability Analysis', status: 'computed', tab: 'finance', source: 'analytics_profit_loss',
    definition: 'Komposisi pendapatan toko dan beban per akun dari jurnal.', formula: 'Σ per akun pendapatan dan beban; selisih = Net Profit',
    period: 'journal_date', aggregation: 'Jumlah per akun.', emptyData: 'Tanpa jurnal: tabel kosong, Net Profit 0.',
    consignment: 'Tidak ada HPP pada konsinyasi murni; analisis margin kotor menunggu D1.'
  },
  {
    key: 'cash_flow', label: 'Cash Flow Analysis', status: 'computed', tab: 'finance', source: 'analytics_cash_flow',
    definition: 'Saldo awal, pergerakan kas per sumber jurnal dan saldo akhir pada akun kas dan kliring.',
    formula: 'Saldo awal + Σ(debit − kredit) akun 1010-1050 = saldo akhir',
    period: 'journal_date', aggregation: 'Per source_type jurnal.', emptyData: 'Tanpa jurnal: saldo awal = saldo akhir.',
    consignment: 'Kas toko mencakup uang hak brand yang belum disetor; lihat utang brand sebelum menganggapnya milik toko.'
  }
];

export const BLOCKED_KPI_KEYS = KPI_CATALOGUE.filter((kpi) => kpi.status === 'blocked').map((kpi) => kpi.key);
