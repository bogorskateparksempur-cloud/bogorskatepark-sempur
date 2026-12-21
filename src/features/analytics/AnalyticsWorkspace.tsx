import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, Download, Info, RefreshCw } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import '../../styles/analytics.css';
import {
  KPI_CATALOGUE,
  PERIOD_PRESETS,
  analyticsErrorMessage,
  csvFileName,
  formatCount,
  formatDays,
  formatDecimal,
  formatPercent,
  formatRupiah,
  journalSourceLabel,
  movementClassLabel,
  movementTypeLabel,
  periodPreset,
  suggestBucket,
  toCsv,
  toNumber,
  validateRange
} from './analyticsLogic.mjs';
import type { Bucket, PeriodKey } from './analyticsLogic.mjs';

// Every figure on this page comes from the read-only SQL functions of migration 20261221090000 (analytics_* and
// accounting_general_ledger). The page never aggregates rows in the browser, so a result is never capped by a page size.

type Role = 'owner' | 'admin' | 'supervisor' | 'cashier' | 'staff';
type Num = number | string | null;
type TabKey = 'sales' | 'inventory' | 'finance' | 'kpi';
type TabProps = { from: string; to: string; bucket: Bucket; refresh: number };

type SalesSummary = { transactions: Num; units: Num; gross_sales_value: Num; discount_total: Num; omzet: Num; brand_entitlement: Num; store_revenue: Num; average_basket: Num; customer_refunds: Num; omzet_after_refunds: Num };
type TrendRow = { bucket_start: string; transactions: Num; units: Num; omzet: Num; store_revenue: Num };
type PerformanceRow = { transactions: Num; units: Num; gross_sales_value: Num; discount_total: Num; omzet: Num; brand_entitlement: Num; store_revenue: Num; omzet_share_pct: Num };
type BrandRow = PerformanceRow & { brand_id: string | null; brand_name: string | null };
type CategoryRow = PerformanceRow & { category: string };
type OutletRow = PerformanceRow & { outlet_id: string; outlet_name: string | null; average_basket: Num };
type StockCardRow = { line_no: number; moved_at: string | null; movement_type: string; source_type: string | null; source_id: string | null; note: string | null; quantity_in: Num; quantity_out: Num; balance: Num };
type PositionRow = { variant_id: string; sku: string | null; product_name: string | null; variant_name: string | null; category: string | null; brand_name: string | null; on_hand_units: Num; retail_value: Num; units_sold_window: Num; avg_daily_units: Num; sell_through_pct: Num; stock_cover_days: Num; oldest_lot_age_days: Num; last_sale_at: string | null; movement_class: string; suggested_reorder_units: Num };
type AgingRow = { bucket_order: number; age_bucket: string; lots: Num; units: Num; retail_value: Num; expired_units: Num };
type InventoryKpis = { period_days: Num; opening_units: Num; closing_units: Num; received_units: Num; units_sold: Num; damaged_units: Num; lost_units: Num; stocktake_shortage_units: Num; stocktake_surplus_units: Num; shrinkage_units: Num; shrinkage_rate_pct: Num; sell_through_pct: Num; avg_on_hand_units: Num; unit_turnover: Num; stock_cover_days: Num; days_of_inventory: Num };
type ProfitRow = { account_code: string; account_name: string; account_type: string; amount: Num };
type CashRow = { section: string; source_type: string | null; cash_in: Num; cash_out: Num; net_movement: Num };
type LedgerRow = { line_no: number; journal_date: string; journal_number: string; source_type: string; description: string | null; debit: Num; credit: Num; balance: Num };
type AccountRow = { account_code: string; account_name: string };

type Loaded<T> = { loading: boolean; error: string; data: T[] };

/** Calls one read-only function. `args === null` means "do not load" (e.g. no variant chosen yet). */
function useRpc<T>(name: string, args: Record<string, unknown> | null, refresh: number): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ loading: false, error: '', data: [] });
  const key = JSON.stringify(args);
  useEffect(() => {
    if (args === null) {
      setState({ loading: false, error: '', data: [] });
      return;
    }
    let cancelled = false;
    setState((previous) => ({ ...previous, loading: true, error: '' }));
    void (async () => {
      try {
        if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
        const { data, error } = await supabase.rpc(name, args);
        if (error) throw error;
        if (!cancelled) setState({ loading: false, error: '', data: (data ?? []) as T[] });
      } catch (error) {
        if (!cancelled) setState({ loading: false, error: analyticsErrorMessage(error), data: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [name, key, refresh]);
  return state;
}

function useAccounts(refresh: number): Loaded<AccountRow> {
  const [state, setState] = useState<Loaded<AccountRow>>({ loading: true, error: '', data: [] });
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
        const { data, error } = await supabase.from('finance_accounts').select('account_code,account_name').order('account_code');
        if (error) throw error;
        if (!cancelled) setState({ loading: false, error: '', data: (data ?? []) as AccountRow[] });
      } catch (error) {
        if (!cancelled) setState({ loading: false, error: analyticsErrorMessage(error), data: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);
  return state;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const blob = new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const n = (value: unknown) => toNumber(value) ?? 0;
const sum = <T,>(rows: T[], pick: (row: T) => unknown) => rows.reduce((total, row) => total + n(pick(row)), 0);
const uniqueErrors = (...states: Array<{ error: string }>) => [...new Set(states.map((state) => state.error).filter(Boolean))];

function bucketLabel(iso: string, bucket: Bucket): string {
  const date = new Date(`${iso}T00:00:00Z`);
  const options: Intl.DateTimeFormatOptions = bucket === 'month' ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: '2-digit', month: 'short', timeZone: 'UTC' };
  return new Intl.DateTimeFormat('id-ID', options).format(date);
}

function dateTimeLabel(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
}

function Alerts({ errors }: { errors: string[] }) {
  return (
    <>
      {errors.map((message) => (
        <div className="module-alert" role="alert" key={message}>
          <AlertCircle size={17} />
          {message}
        </div>
      ))}
    </>
  );
}

function Stat({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <article className={warn ? 'stat-card stat-warn' : 'stat-card'}>
      <div className="stat-top">{label}</div>
      <strong className="stat-value">{value}</strong>
      {note && <div className="stat-note">{note}</div>}
    </article>
  );
}

function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return (
    <div className={tone === 'warn' ? 'analytics-notice warn' : 'analytics-notice'} role="note">
      {tone === 'warn' ? <AlertTriangle size={16} /> : <Info size={16} />}
      <span>{children}</span>
    </div>
  );
}

type Column<T> = { header: string; cell: (row: T) => ReactNode; csv: (row: T) => unknown; numeric?: boolean };

function ReportTable<T>({ title, eyebrow, hint, rows, columns, loading, emptyText, topic, from, to, scroll, extra }: {
  title: string; eyebrow?: string; hint?: string; rows: T[]; columns: Column<T>[]; loading: boolean; emptyText: string;
  topic: string; from: string; to?: string; scroll?: boolean; extra?: ReactNode;
}) {
  return (
    <article className="panel brand-panel analytics-panel">
      <div className="panel-heading">
        <div>
          {eyebrow && <span className="eyebrow">{eyebrow}</span>}
          <h2>{title}</h2>
          {hint && <p className="form-hint">{hint}</p>}
        </div>
        <button className="outline-button" disabled={loading || rows.length === 0} onClick={() => downloadCsv(csvFileName(topic, from, to), columns.map((column) => column.header), rows.map((row) => columns.map((column) => column.csv(row))))}>
          <Download size={14} /> CSV
        </button>
      </div>
      {extra}
      <div className={scroll ? 'table-wrap analytics-scroll' : 'table-wrap'}>
        <table className="data-table">
          <thead>
            <tr>{columns.map((column) => <th key={column.header} className={column.numeric ? 'num' : undefined}>{column.header}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>{columns.map((column) => <td key={column.header} className={column.numeric ? 'num' : undefined}>{column.cell(row)}</td>)}</tr>
            ))}
          </tbody>
        </table>
        {loading && rows.length === 0 && <div className="table-empty"><strong>Memuat…</strong></div>}
        {!loading && rows.length === 0 && <div className="table-empty"><strong>{emptyText}</strong></div>}
      </div>
    </article>
  );
}

function BarChart({ label, points, format, legend }: { label: string; points: Array<{ label: string; value: number; inner?: number }>; format: (value: number) => string; legend: ReactNode }) {
  const width = 640;
  const height = 200;
  const pad = { top: 18, right: 8, bottom: 26, left: 8 };
  const max = Math.max(1, ...points.map((point) => point.value));
  const slot = (width - pad.left - pad.right) / Math.max(1, points.length);
  const barWidth = Math.max(1, Math.min(30, slot * 0.7));
  const plotHeight = height - pad.top - pad.bottom;
  return (
    <figure className="analytics-chart">
      <svg className="bar-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        <title>{label}</title>
        <line className="bar-axis" x1={pad.left} y1={height - pad.bottom} x2={width - pad.right} y2={height - pad.bottom} />
        {points.map((point, index) => {
          const x = pad.left + slot * index + (slot - barWidth) / 2;
          const barHeight = (plotHeight * point.value) / max;
          const innerHeight = point.inner ? Math.min(barHeight, (plotHeight * point.inner) / max) : 0;
          return (
            <g key={`${point.label}-${index}`}>
              <title>{`${point.label}: ${format(point.value)}${point.inner !== undefined ? ` · pendapatan toko ${format(point.inner)}` : ''}`}</title>
              <rect className="bar" x={x} y={height - pad.bottom - barHeight} width={barWidth} height={Math.max(0, barHeight)} rx={2} />
              {innerHeight > 0 && <rect className="bar-inner" x={x + barWidth * 0.2} y={height - pad.bottom - innerHeight} width={barWidth * 0.6} height={innerHeight} rx={1} />}
            </g>
          );
        })}
        <text className="bar-label" x={pad.left} y={11}>{format(max)}</text>
        {points.length > 0 && <text className="bar-label" x={pad.left} y={height - 8}>{points[0].label}</text>}
        {points.length > 1 && <text className="bar-label" x={width - pad.right} y={height - 8} textAnchor="end">{points[points.length - 1].label}</text>}
      </svg>
      <figcaption className="analytics-legend">{legend}</figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Penjualan
// ---------------------------------------------------------------------------------------------------------------------
const performanceColumns = <T extends PerformanceRow>(first: Column<T>): Column<T>[] => [
  first,
  { header: 'Transaksi', numeric: true, cell: (row) => formatCount(row.transactions), csv: (row) => toNumber(row.transactions) },
  { header: 'Unit', numeric: true, cell: (row) => formatCount(row.units), csv: (row) => toNumber(row.units) },
  { header: 'Omzet', numeric: true, cell: (row) => formatRupiah(row.omzet), csv: (row) => toNumber(row.omzet) },
  { header: 'Hak brand', numeric: true, cell: (row) => formatRupiah(row.brand_entitlement), csv: (row) => toNumber(row.brand_entitlement) },
  { header: 'Pendapatan toko', numeric: true, cell: (row) => formatRupiah(row.store_revenue), csv: (row) => toNumber(row.store_revenue) },
  { header: '% omzet', numeric: true, cell: (row) => formatPercent(row.omzet_share_pct), csv: (row) => toNumber(row.omzet_share_pct) }
];

function SalesTab({ from, to, bucket, refresh }: TabProps) {
  const range = { p_from: from, p_to: to };
  const summary = useRpc<SalesSummary>('analytics_sales_summary', range, refresh);
  const trend = useRpc<TrendRow>('analytics_sales_trend', { ...range, p_bucket: bucket }, refresh);
  const brands = useRpc<BrandRow>('analytics_brand_performance', range, refresh);
  const categories = useRpc<CategoryRow>('analytics_category_performance', range, refresh);
  const outlets = useRpc<OutletRow>('analytics_outlet_performance', range, refresh);
  const s = summary.data[0];
  const dash = (text: string) => (summary.loading ? '…' : s ? text : '—');
  const chartPoints = trend.data.map((row) => ({ label: bucketLabel(row.bucket_start, bucket), value: n(row.omzet), inner: n(row.store_revenue) }));
  return (
    <>
      <Alerts errors={uniqueErrors(summary, trend, brands, categories, outlets)} />
      <div className="brand-metrics">
        <Stat label="Omzet" value={dash(formatRupiah(s?.omzet))} note="Dibayar pelanggan setelah diskon" />
        <Stat label="Pendapatan toko" value={dash(formatRupiah(s?.store_revenue))} note="Hak bagi hasil toko, 15% dari harga asli" />
        <Stat label="Hak brand" value={dash(formatRupiah(s?.brand_entitlement))} note="Utang ke brand, bukan pendapatan toko" />
        <Stat label="Nilai penjualan bruto" value={dash(formatRupiah(s?.gross_sales_value))} note="Harga asli sebelum diskon" />
        <Stat label="Diskon" value={dash(formatRupiah(s?.discount_total))} note="Ditanggung brand" />
        <Stat label="Transaksi" value={dash(formatCount(s?.transactions))} />
        <Stat label="Unit terjual" value={dash(formatCount(s?.units))} />
        <Stat label="Rata-rata keranjang" value={dash(formatRupiah(s?.average_basket))} note={s && n(s.transactions) === 0 ? 'Belum ada transaksi' : 'Omzet ÷ transaksi'} />
        <Stat label="Retur & refund disetujui" value={dash(formatRupiah(s?.customer_refunds))} note="Dilaporkan terpisah dari omzet" />
        <Stat label="Omzet setelah retur" value={dash(formatRupiah(s?.omzet_after_refunds))} note="Omzet − retur & refund" />
      </div>
      <Notice>Hanya transaksi lunas (status paid, pembayaran paid) yang dihitung, menurut hari bayar di zona Asia/Jakarta. Omzet, nilai bruto, pendapatan toko, dan hak brand selalu dipisah dan tidak boleh dijumlahkan.</Notice>
      <article className="panel brand-panel analytics-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">TREN PENJUALAN</span><h2>Omzet per {bucket === 'day' ? 'hari' : bucket === 'week' ? 'minggu' : 'bulan'}</h2></div>
        </div>
        {chartPoints.length > 0 && n(s?.omzet) === 0 && <p className="form-hint">Tidak ada penjualan lunas pada periode ini.</p>}
        {chartPoints.length > 0 && (
          <BarChart
            label={`Omzet per ${bucket === 'day' ? 'hari' : bucket === 'week' ? 'minggu' : 'bulan'}, ${from} sampai ${to}`}
            points={chartPoints}
            format={formatRupiah}
            legend={<><i className="swatch bar" /> Omzet <i className="swatch inner" /> Pendapatan toko</>}
          />
        )}
      </article>
      <ReportTable<TrendRow>
        title="Data tren" topic="tren-penjualan" from={from} to={to} rows={trend.data} loading={trend.loading} scroll emptyText="Belum ada data tren"
        columns={[
          { header: bucket === 'day' ? 'Hari' : bucket === 'week' ? 'Minggu mulai' : 'Bulan mulai', cell: (row) => row.bucket_start, csv: (row) => row.bucket_start },
          { header: 'Transaksi', numeric: true, cell: (row) => formatCount(row.transactions), csv: (row) => toNumber(row.transactions) },
          { header: 'Unit', numeric: true, cell: (row) => formatCount(row.units), csv: (row) => toNumber(row.units) },
          { header: 'Omzet', numeric: true, cell: (row) => formatRupiah(row.omzet), csv: (row) => toNumber(row.omzet) },
          { header: 'Pendapatan toko', numeric: true, cell: (row) => formatRupiah(row.store_revenue), csv: (row) => toNumber(row.store_revenue) }
        ]}
      />
      <ReportTable<BrandRow>
        title="Kinerja brand" eyebrow="BRAND" topic="kinerja-brand" from={from} to={to} rows={brands.data} loading={brands.loading} emptyText="Belum ada penjualan pada periode ini"
        columns={performanceColumns<BrandRow>({ header: 'Brand', cell: (row) => <strong>{row.brand_name ?? '—'}</strong>, csv: (row) => row.brand_name })}
      />
      <ReportTable<CategoryRow>
        title="Kinerja kategori" eyebrow="KATEGORI" topic="kinerja-kategori" from={from} to={to} rows={categories.data} loading={categories.loading} emptyText="Belum ada penjualan pada periode ini"
        columns={performanceColumns<CategoryRow>({ header: 'Kategori', cell: (row) => <strong>{row.category}</strong>, csv: (row) => row.category })}
      />
      <ReportTable<OutletRow>
        title="Kinerja outlet" eyebrow="OUTLET" topic="kinerja-outlet" from={from} to={to} rows={outlets.data} loading={outlets.loading} emptyText="Belum ada penjualan pada periode ini"
        hint="Saat ini hanya satu outlet aktif."
        columns={performanceColumns<OutletRow>({ header: 'Outlet', cell: (row) => <strong>{row.outlet_name ?? '—'}</strong>, csv: (row) => row.outlet_name })}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Persediaan
// ---------------------------------------------------------------------------------------------------------------------
type ClassFilter = 'all' | 'restock' | 'fast' | 'normal' | 'slow' | 'dead' | 'anomaly';
const CLASS_FILTERS: Array<{ key: ClassFilter; label: string }> = [
  { key: 'all', label: 'Semua' },
  { key: 'restock', label: 'Perlu restock' },
  { key: 'fast', label: 'Cepat laku' },
  { key: 'normal', label: 'Normal' },
  { key: 'slow', label: 'Lambat' },
  { key: 'dead', label: 'Tidak bergerak' },
  { key: 'anomaly', label: 'Anomali stok' }
];

const skuLabel = (row: PositionRow) => [row.product_name, row.variant_name].filter(Boolean).join(' · ') || 'Nama tidak terbaca';

function InventoryTab({ from, to, refresh }: TabProps) {
  const [windowDays, setWindowDays] = useState(30);
  const [targetCover, setTargetCover] = useState(14);
  const [fastPct, setFastPct] = useState(50);
  const [slowPct, setSlowPct] = useState(20);
  const [filter, setFilter] = useState<ClassFilter>('all');
  const [query, setQuery] = useState('');
  const [variantId, setVariantId] = useState('');
  const thresholdsOk = Number.isFinite(slowPct) && Number.isFinite(fastPct) && slowPct >= 0 && fastPct <= 100 && slowPct <= fastPct && targetCover >= 1 && targetCover <= 365;
  const kpis = useRpc<InventoryKpis>('analytics_inventory_kpis', { p_from: from, p_to: to }, refresh);
  const position = useRpc<PositionRow>('analytics_inventory_position', thresholdsOk ? { p_window_days: windowDays, p_target_cover_days: targetCover, p_fast_sell_through_pct: fastPct, p_slow_sell_through_pct: slowPct } : null, refresh);
  const aging = useRpc<AgingRow>('analytics_inventory_aging', {}, refresh);
  const card = useRpc<StockCardRow>('analytics_stock_card', variantId ? { p_variant_id: variantId, p_from: from, p_to: to } : null, refresh);
  const k = kpis.data[0];
  const dash = (text: string) => (kpis.loading ? '…' : k ? text : '—');

  const rows = position.data;
  const count = (predicate: (row: PositionRow) => boolean) => rows.filter(predicate).length;
  const anomalies = count((row) => row.movement_class === 'anomaly');
  const dead = count((row) => row.movement_class === 'dead');
  const restock = count((row) => n(row.suggested_reorder_units) > 0);
  const expired = sum(aging.data, (row) => row.expired_units);
  const needle = query.trim().toLowerCase();
  const visible = rows.filter((row) => {
    if (filter === 'restock' ? n(row.suggested_reorder_units) <= 0 : filter !== 'all' && row.movement_class !== filter) return false;
    return !needle || [row.sku, row.product_name, row.variant_name, row.brand_name, row.category].some((value) => (value ?? '').toLowerCase().includes(needle));
  });

  const positionColumns: Column<PositionRow>[] = [
    { header: 'SKU', cell: (row) => row.sku ?? '—', csv: (row) => row.sku },
    { header: 'Produk', cell: (row) => <strong>{skuLabel(row)}</strong>, csv: (row) => skuLabel(row) },
    { header: 'Brand', cell: (row) => row.brand_name ?? '—', csv: (row) => row.brand_name },
    { header: 'Stok', numeric: true, cell: (row) => formatCount(row.on_hand_units), csv: (row) => toNumber(row.on_hand_units) },
    { header: `Terjual (${windowDays} hari)`, numeric: true, cell: (row) => formatCount(row.units_sold_window), csv: (row) => toNumber(row.units_sold_window) },
    { header: 'Sell-through', numeric: true, cell: (row) => formatPercent(row.sell_through_pct), csv: (row) => toNumber(row.sell_through_pct) },
    { header: 'Cakupan stok', numeric: true, cell: (row) => formatDays(row.stock_cover_days), csv: (row) => toNumber(row.stock_cover_days) },
    { header: 'Lot tertua (hari)', numeric: true, cell: (row) => formatCount(row.oldest_lot_age_days), csv: (row) => toNumber(row.oldest_lot_age_days) },
    { header: 'Terakhir terjual', cell: (row) => dateTimeLabel(row.last_sale_at), csv: (row) => row.last_sale_at },
    { header: 'Kelas', cell: (row) => <span className={row.movement_class === 'anomaly' ? 'status-draft' : row.movement_class === 'dead' ? 'status-draft' : 'status-active'}>{movementClassLabel(row.movement_class)}</span>, csv: (row) => movementClassLabel(row.movement_class) },
    { header: 'Saran restock (unit)', numeric: true, cell: (row) => formatCount(row.suggested_reorder_units), csv: (row) => toNumber(row.suggested_reorder_units) }
  ];

  return (
    <>
      <Alerts errors={uniqueErrors(kpis, position, aging, card)} />
      <div className="brand-metrics">
        <Stat label="Sell-through" value={dash(formatPercent(k?.sell_through_pct))} note="Terjual ÷ (stok awal + penerimaan)" />
        <Stat label="Perputaran (unit)" value={dash(formatDecimal(k?.unit_turnover, 2))} note="Terjual ÷ rata-rata stok; basis unit" />
        <Stat label="Hari persediaan" value={dash(formatDays(k?.days_of_inventory))} note="DIO berbasis unit" />
        <Stat label="Cakupan stok" value={dash(formatDays(k?.stock_cover_days))} note="Stok akhir pada laju jual periode" />
        <Stat label="Susut (unit)" value={dash(formatCount(k?.shrinkage_units))} note={k ? `${formatPercent(k.shrinkage_rate_pct)} dari stok tersedia` : undefined} warn={n(k?.shrinkage_units) > 0} />
        <Stat label="Stok awal → akhir" value={dash(`${formatCount(k?.opening_units)} → ${formatCount(k?.closing_units)}`)} note={k ? `Rata-rata ${formatDecimal(k.avg_on_hand_units, 1)} unit` : undefined} />
        <Stat label="Diterima / terjual" value={dash(`${formatCount(k?.received_units)} / ${formatCount(k?.units_sold)}`)} />
        <Stat label="Rusak / hilang" value={dash(`${formatCount(k?.damaged_units)} / ${formatCount(k?.lost_units)}`)} warn={n(k?.damaged_units) + n(k?.lost_units) > 0} />
        <Stat label="Selisih opname" value={dash(`−${formatCount(k?.stocktake_shortage_units)} / +${formatCount(k?.stocktake_surplus_units)}`)} note="Kurang / lebih; lebih tidak menutup susut" />
      </div>
      <Notice>Perputaran, hari persediaan, dan cakupan dihitung dengan unit dari ledger stok karena barang titipan bukan aset toko. Versi bernilai biaya (HPP) menunggu keputusan pemilik dan tidak diperkirakan.</Notice>

      <div className="brand-metrics">
        <Stat label="Anomali stok" value={position.loading ? '…' : formatCount(anomalies)} note="Stok negatif atau tidak wajar; periksa ledger" warn={anomalies > 0} />
        <Stat label="Lewat masa titipan" value={aging.loading ? '…' : formatCount(expired)} note="Unit di lot lebih dari 30 hari" warn={expired > 0} />
        <Stat label="Tidak bergerak" value={position.loading ? '…' : formatCount(dead)} note={`SKU berstok tanpa penjualan ${windowDays} hari`} warn={dead > 0} />
        <Stat label="Perlu restock" value={position.loading ? '…' : formatCount(restock)} note={`Saran untuk cakupan ${targetCover} hari`} />
      </div>

      <article className="panel brand-panel analytics-panel">
        <div className="panel-heading"><div><span className="eyebrow">PARAMETER</span><h2>Posisi persediaan</h2><p className="form-hint">Posisi hari ini. Kelas dan saran restock mengikuti parameter di bawah.</p></div></div>
        <div className="analytics-params">
          <label>Jendela penjualan<select value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))}>{[7, 14, 30, 60, 90].map((value) => <option key={value} value={value}>{value} hari</option>)}</select></label>
          <label>Target cakupan (hari)<input type="number" min={1} max={365} value={targetCover} onChange={(event) => setTargetCover(Number(event.target.value))} /></label>
          <label>Cepat laku ≥ (% sell-through)<input type="number" min={0} max={100} value={fastPct} onChange={(event) => setFastPct(Number(event.target.value))} /></label>
          <label>Lambat &lt; (% sell-through)<input type="number" min={0} max={100} value={slowPct} onChange={(event) => setSlowPct(Number(event.target.value))} /></label>
        </div>
        {!thresholdsOk && <Notice tone="warn">Parameter tidak valid: ambang lambat harus 0–100 dan tidak lebih besar dari ambang cepat; target cakupan 1–365 hari.</Notice>}
      </article>
      <ReportTable<PositionRow>
        title="Posisi per SKU" topic="posisi-persediaan" from={from} rows={visible} loading={position.loading} scroll
        emptyText={rows.length === 0 ? 'Belum ada stok atau penjualan' : 'Tidak ada SKU yang cocok dengan filter'}
        hint={`${formatCount(visible.length)} dari ${formatCount(rows.length)} SKU. Nilai ritel tidak ditampilkan sebagai nilai persediaan toko karena barang titipan.`}
        extra={
          <div className="analytics-filters">
            <div className="brand-tabs">{CLASS_FILTERS.map((item) => <button key={item.key} className={filter === item.key ? 'selected' : ''} onClick={() => setFilter(item.key)}>{item.label}</button>)}</div>
            <input type="search" placeholder="Cari SKU, produk, brand" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Cari SKU" />
          </div>
        }
        columns={positionColumns}
      />

      <article className="panel brand-panel analytics-panel">
        <div className="panel-heading"><div><span className="eyebrow">UMUR LOT</span><h2>Aging persediaan</h2><p className="form-hint">Sisa stok menurut umur lot sejak diterima. Titipan berakhir 30 hari setelah diterima.</p></div></div>
        {aging.data.length > 0 && (
          <BarChart label="Unit tersisa menurut umur lot" points={aging.data.map((row) => ({ label: row.age_bucket, value: n(row.units) }))} format={formatCount} legend={<><i className="swatch bar" /> Unit tersisa</>} />
        )}
      </article>
      <ReportTable<AgingRow>
        title="Rincian aging" topic="aging-persediaan" from={from} rows={aging.data} loading={aging.loading} emptyText="Belum ada stok"
        columns={[
          { header: 'Umur lot', cell: (row) => <strong>{row.age_bucket}</strong>, csv: (row) => row.age_bucket },
          { header: 'Lot', numeric: true, cell: (row) => formatCount(row.lots), csv: (row) => toNumber(row.lots) },
          { header: 'Unit', numeric: true, cell: (row) => formatCount(row.units), csv: (row) => toNumber(row.units) },
          { header: 'Nilai ritel (memo)', numeric: true, cell: (row) => formatRupiah(row.retail_value), csv: (row) => toNumber(row.retail_value) },
          { header: 'Unit lewat masa titipan', numeric: true, cell: (row) => formatCount(row.expired_units), csv: (row) => toNumber(row.expired_units) }
        ]}
      />

      <ReportTable<StockCardRow>
        title="Kartu stok" eyebrow="MUTASI PER SKU" topic="kartu-stok" from={from} to={to} rows={card.data} loading={card.loading} scroll
        emptyText={variantId ? 'Tidak ada mutasi pada periode ini' : 'Pilih SKU untuk melihat kartu stoknya'}
        hint="Saldo berjalan dari ledger stok yang tidak dapat diubah."
        extra={
          <div className="analytics-filters">
            <select value={variantId} onChange={(event) => setVariantId(event.target.value)} aria-label="Pilih SKU untuk kartu stok">
              <option value="">Pilih SKU…</option>
              {rows.map((row) => <option key={row.variant_id} value={row.variant_id}>{`${row.sku ?? 'SKU'} · ${skuLabel(row)}`}</option>)}
            </select>
          </div>
        }
        columns={[
          { header: 'No', numeric: true, cell: (row) => row.line_no, csv: (row) => row.line_no },
          { header: 'Waktu', cell: (row) => dateTimeLabel(row.moved_at), csv: (row) => row.moved_at },
          { header: 'Gerakan', cell: (row) => <strong>{movementTypeLabel(row.movement_type)}</strong>, csv: (row) => movementTypeLabel(row.movement_type) },
          { header: 'Sumber', cell: (row) => [row.source_type, row.source_id].filter(Boolean).join(' · ') || '—', csv: (row) => [row.source_type, row.source_id].filter(Boolean).join(' · ') },
          { header: 'Catatan', cell: (row) => row.note ?? '—', csv: (row) => row.note },
          { header: 'Masuk', numeric: true, cell: (row) => formatCount(row.quantity_in), csv: (row) => toNumber(row.quantity_in) },
          { header: 'Keluar', numeric: true, cell: (row) => formatCount(row.quantity_out), csv: (row) => toNumber(row.quantity_out) },
          { header: 'Saldo', numeric: true, cell: (row) => <strong>{formatCount(row.balance)}</strong>, csv: (row) => toNumber(row.balance) }
        ]}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Keuangan (pemilik saja, sama dengan visibilitas jurnal)
// ---------------------------------------------------------------------------------------------------------------------
function FinanceTab({ from, to, refresh }: TabProps) {
  const range = { p_from: from, p_to: to };
  const profit = useRpc<ProfitRow>('analytics_profit_loss', range, refresh);
  const cash = useRpc<CashRow>('analytics_cash_flow', range, refresh);
  const accounts = useAccounts(refresh);
  const [account, setAccount] = useState('1010');
  const ledger = useRpc<LedgerRow>('accounting_general_ledger', { p_account_code: account, p_from: from, p_to: to }, refresh);
  const revenue = sum(profit.data.filter((row) => row.account_type === 'revenue'), (row) => row.amount);
  const expense = sum(profit.data.filter((row) => row.account_type === 'expense'), (row) => row.amount);
  const opening = cash.data.find((row) => row.section === 'opening');
  const closing = cash.data.find((row) => row.section === 'closing');
  const movements = cash.data.filter((row) => row.section === 'movement');
  const ready = !profit.loading && !profit.error;
  return (
    <>
      <Alerts errors={uniqueErrors(profit, cash, accounts, ledger)} />
      <div className="brand-metrics">
        <Stat label="Pendapatan toko (jurnal)" value={profit.loading ? '…' : formatRupiah(revenue)} note="Hak bagi hasil toko yang sudah dijurnal" />
        <Stat label="Beban (jurnal)" value={profit.loading ? '…' : formatRupiah(expense)} note="Hanya beban yang sudah dijurnal" />
        <Stat label="Laba bersih (jurnal)" value={profit.loading ? '…' : ready ? formatRupiah(revenue - expense) : '—'} note="Pendapatan − beban pada periode" />
        <Stat label="Saldo kas & kliring awal" value={cash.loading ? '…' : formatRupiah(opening?.net_movement)} />
        <Stat label="Saldo kas & kliring akhir" value={cash.loading ? '…' : formatRupiah(closing?.net_movement)} />
      </div>
      <Notice tone="warn">Laba bersih memuat jurnal yang sudah diposting saja. Beban gaji (payroll) belum dijurnal ke buku besar sehingga belum termasuk. Konsinyasi murni tidak memiliki HPP: hak brand adalah utang, bukan biaya. Gross Profit, Gross Margin, dan GMROI menunggu keputusan pemilik.</Notice>
      <ReportTable<ProfitRow>
        title="Laba rugi periode" eyebrow="DARI JURNAL" topic="laba-rugi" from={from} to={to} rows={profit.data} loading={profit.loading} emptyText="Belum ada jurnal pendapatan atau beban pada periode ini"
        columns={[
          { header: 'Akun', cell: (row) => row.account_code, csv: (row) => row.account_code },
          { header: 'Nama akun', cell: (row) => <strong>{row.account_name}</strong>, csv: (row) => row.account_name },
          { header: 'Jenis', cell: (row) => (row.account_type === 'revenue' ? 'Pendapatan' : 'Beban'), csv: (row) => row.account_type },
          { header: 'Jumlah', numeric: true, cell: (row) => formatRupiah(row.amount), csv: (row) => toNumber(row.amount) }
        ]}
      />
      <ReportTable<CashRow>
        title="Arus kas" eyebrow="KAS DAN KLIRING 1010-1050" topic="arus-kas" from={from} to={to} loading={cash.loading} emptyText="Belum ada pergerakan kas"
        rows={[...(opening ? [opening] : []), ...movements, ...(closing ? [closing] : [])]}
        columns={[
          { header: 'Keterangan', cell: (row) => <strong>{row.section === 'opening' ? 'Saldo awal' : row.section === 'closing' ? 'Saldo akhir' : journalSourceLabel(row.source_type)}</strong>, csv: (row) => (row.section === 'opening' ? 'Saldo awal' : row.section === 'closing' ? 'Saldo akhir' : journalSourceLabel(row.source_type)) },
          { header: 'Masuk', numeric: true, cell: (row) => (row.section === 'movement' ? formatRupiah(row.cash_in) : '—'), csv: (row) => (row.section === 'movement' ? toNumber(row.cash_in) : null) },
          { header: 'Keluar', numeric: true, cell: (row) => (row.section === 'movement' ? formatRupiah(row.cash_out) : '—'), csv: (row) => (row.section === 'movement' ? toNumber(row.cash_out) : null) },
          { header: 'Bersih / saldo', numeric: true, cell: (row) => formatRupiah(row.net_movement), csv: (row) => toNumber(row.net_movement) }
        ]}
      />
      <ReportTable<LedgerRow>
        title="Buku besar" eyebrow="PER AKUN" topic={`buku-besar-${account}`} from={from} to={to} rows={ledger.data} loading={ledger.loading} scroll
        emptyText="Tidak ada jurnal pada akun dan periode ini"
        extra={
          <div className="analytics-filters">
            <select value={account} onChange={(event) => setAccount(event.target.value)} aria-label="Pilih akun buku besar">
              {accounts.data.length === 0 && <option value="1010">1010</option>}
              {accounts.data.map((row) => <option key={row.account_code} value={row.account_code}>{`${row.account_code} · ${row.account_name}`}</option>)}
            </select>
          </div>
        }
        columns={[
          { header: 'No', numeric: true, cell: (row) => row.line_no, csv: (row) => row.line_no },
          { header: 'Tanggal', cell: (row) => row.journal_date, csv: (row) => row.journal_date },
          { header: 'Nomor jurnal', cell: (row) => row.journal_number, csv: (row) => row.journal_number },
          { header: 'Sumber', cell: (row) => journalSourceLabel(row.source_type), csv: (row) => journalSourceLabel(row.source_type) },
          { header: 'Keterangan', cell: (row) => row.description ?? '—', csv: (row) => row.description },
          { header: 'Debit', numeric: true, cell: (row) => formatRupiah(row.debit), csv: (row) => toNumber(row.debit) },
          { header: 'Kredit', numeric: true, cell: (row) => formatRupiah(row.credit), csv: (row) => toNumber(row.credit) },
          { header: 'Saldo', numeric: true, cell: (row) => <strong>{formatRupiah(row.balance)}</strong>, csv: (row) => toNumber(row.balance) }
        ]}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Katalog KPI
// ---------------------------------------------------------------------------------------------------------------------
function KpiCatalogue() {
  const rows = [...KPI_CATALOGUE];
  const blocked = rows.filter((row) => row.status === 'blocked');
  return (
    <>
      <Notice tone="warn">{blocked.map((row) => row.label).join(', ')} sengaja tidak dihitung. Ketiganya membutuhkan dasar HPP yang belum disetujui pemilik (keputusan D1); sistem tidak memperkirakannya.</Notice>
      <ReportTable<(typeof rows)[number]>
        title="Definisi dan sumber KPI" eyebrow="KATALOG" topic="katalog-kpi" from="kpi" loading={false} rows={rows} emptyText="Katalog kosong"
        hint="Setiap angka berasal dari fungsi SQL baca-saja; tidak ada hitungan di browser."
        columns={[
          { header: 'KPI', cell: (row) => <strong>{row.label}</strong>, csv: (row) => row.label },
          { header: 'Status', cell: (row) => <span className={row.status === 'computed' ? 'status-active' : 'status-draft'}>{row.status === 'computed' ? 'Terhitung' : 'Menunggu keputusan pemilik'}</span>, csv: (row) => (row.status === 'computed' ? 'Terhitung' : 'Menunggu keputusan pemilik') },
          { header: 'Definisi', cell: (row) => row.definition, csv: (row) => row.definition },
          { header: 'Rumus', cell: (row) => row.formula, csv: (row) => row.formula },
          { header: 'Sumber', cell: (row) => row.source ?? '—', csv: (row) => row.source },
          { header: 'Periode', cell: (row) => row.period, csv: (row) => row.period },
          { header: 'Data kosong', cell: (row) => row.emptyData, csv: (row) => row.emptyData },
          { header: 'Catatan konsinyasi', cell: (row) => row.status === 'blocked' ? `${row.consignment} ${row.blockedReason ?? ''}` : row.consignment, csv: (row) => row.consignment }
        ]}
        scroll
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------------------------------------------------
export function AnalyticsWorkspace({ role }: { role: Role }) {
  const canFinance = role === 'owner';
  const initial = useMemo(() => periodPreset('last30'), []);
  const [tab, setTab] = useState<TabKey>('sales');
  const [preset, setPreset] = useState<PeriodKey | 'custom'>('last30');
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [bucketChoice, setBucketChoice] = useState<'auto' | Bucket>('auto');
  const [refresh, setRefresh] = useState(0);
  const check = validateRange(from, to);
  const bucket: Bucket = bucketChoice === 'auto' ? suggestBucket(from, to) : bucketChoice;
  const activeTab: TabKey = tab === 'finance' && !canFinance ? 'sales' : tab;
  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'sales', label: 'Penjualan' },
    { key: 'inventory', label: 'Persediaan' },
    ...(canFinance ? [{ key: 'finance' as const, label: 'Keuangan' }] : []),
    { key: 'kpi', label: 'Katalog KPI' }
  ];
  const choosePreset = (key: PeriodKey) => {
    const range = periodPreset(key);
    setPreset(key);
    setFrom(range.from);
    setTo(range.to);
  };
  return (
    <section className="analytics-workspace">
      <div className="welcome-row">
        <div>
          <span className="eyebrow">ANALISIS / DIHITUNG DI DATABASE</span>
          <h1>Analitik <em>bisnis.</em></h1>
          <p>Angka berasal dari transaksi lunas, ledger stok, dan jurnal yang tersimpan. Tidak ada data contoh dan tidak ada asumsi HPP.</p>
        </div>
        <button className="outline-button" onClick={() => setRefresh((value) => value + 1)}><RefreshCw size={15} /> Perbarui data</button>
      </div>

      <div className="brand-toolbar panel analytics-toolbar">
        <div className="brand-tabs" role="group" aria-label="Periode">
          {PERIOD_PRESETS.map((item) => <button key={item.key} className={preset === item.key ? 'selected' : ''} onClick={() => choosePreset(item.key)}>{item.label}</button>)}
        </div>
        <div className="analytics-params">
          <label>Dari<input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPreset('custom'); }} /></label>
          <label>Sampai<input type="date" value={to} onChange={(event) => { setTo(event.target.value); setPreset('custom'); }} /></label>
          {activeTab === 'sales' && (
            <label>Tren per
              <select value={bucketChoice} onChange={(event) => setBucketChoice(event.target.value as 'auto' | Bucket)}>
                <option value="auto">Otomatis</option><option value="day">Hari</option><option value="week">Minggu</option><option value="month">Bulan</option>
              </select>
            </label>
          )}
        </div>
      </div>
      {!check.ok && <div className="module-alert" role="alert"><AlertCircle size={17} />{check.message}</div>}

      <div className="brand-toolbar panel">
        <div className="brand-tabs" role="tablist" aria-label="Jenis analitik">
          {tabs.map((item) => <button key={item.key} role="tab" aria-selected={activeTab === item.key} className={activeTab === item.key ? 'selected' : ''} onClick={() => setTab(item.key)}>{item.label}</button>)}
        </div>
        <span className="form-hint">Periode {from} sampai {to} · zona Asia/Jakarta</span>
      </div>

      {check.ok && activeTab === 'sales' && <SalesTab from={from} to={to} bucket={bucket} refresh={refresh} />}
      {check.ok && activeTab === 'inventory' && <InventoryTab from={from} to={to} bucket={bucket} refresh={refresh} />}
      {check.ok && activeTab === 'finance' && canFinance && <FinanceTab from={from} to={to} bucket={bucket} refresh={refresh} />}
      {activeTab === 'kpi' && <KpiCatalogue />}
    </section>
  );
}
