import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Activity, ArrowDownRight, BadgeCheck, Banknote, Bell,
  Boxes, BriefcaseBusiness, CalendarDays, ChevronDown, CircleHelp,
  BarChart3, ClipboardCheck, Clock3, Command, CreditCard, FileBarChart,
  LayoutDashboard, LogOut, Menu, Package, Plus, Settings2,
  ShieldCheck, Store, Users, Wallet, X, Search, Save, RefreshCw, AlertCircle,
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { formatDate, formatIDR } from './lib/format';
import { APP_VERSION } from './lib/version';
import { jakartaDayRange, jakartaPeriodRange, jakartaDateKey } from './lib/jakartaDateRange.mjs';
import { InventoryWorkspace, ReceivingWorkspace, StocktakeWorkspace } from './features/inventory/InventoryWorkspaces';
import { SalesWorkspace } from './features/sales/SalesWorkspace';
import { ReturnsAndAdjustmentsWorkspace } from './features/sales/ReturnsAndAdjustmentsWorkspace';
import { FinanceWorkspace } from './features/finance/FinanceWorkspace';
import { ReportsWorkspace, SettingsWorkspace } from './features/admin/ReportsSettingsWorkspaces';
import { AnalyticsWorkspace } from './features/analytics/AnalyticsWorkspace';
import { HRWorkspace } from './features/hr/HRWorkspace';
import { BrandContractsModal } from './features/master/BrandContracts';
import { fetchAllPages, fetchAllPagesResult } from './lib/pagination';

type NavItem = { label: string; icon: typeof LayoutDashboard; group: string };
type ConsignmentAlert = { lot_id:string; variant_id:string; outlet_id:string; remaining_qty:number|string; expires_at:string; alert_level:string };
type AlertLabel = ConsignmentAlert & { sku:string; variant_name:string; outlet_name:string };
type ScheduledNotification = { id:string; title:string; body:string; read_at:string|null; created_at:string };
const navItems: NavItem[] = [
  { label: 'Ringkasan', icon: LayoutDashboard, group: 'UTAMA' },
  { label: 'Brand & Pemilik', icon: BriefcaseBusiness, group: 'MASTER DATA' },
  { label: 'Produk & SKU', icon: Package, group: 'MASTER DATA' },
  { label: 'Penerimaan Barang', icon: Boxes, group: 'PERSEDIAAN' },
  { label: 'Persediaan', icon: Store, group: 'PERSEDIAAN' },
  { label: 'Stock Opname', icon: ClipboardCheck, group: 'PERSEDIAAN' },
  { label: 'Penjualan', icon: FileBarChart, group: 'TRANSAKSI' },
  { label: 'Retur & Refund', icon: RefreshCw, group: 'TRANSAKSI' },
  { label: 'Koreksi Biaya Provider', icon: Wallet, group: 'KEUANGAN' },
  { label: 'Pembayaran', icon: Wallet, group: 'KEUANGAN' },
  { label: 'Settlement Brand', icon: Banknote, group: 'KEUANGAN' },
  { label: 'Pengeluaran', icon: ArrowDownRight, group: 'KEUANGAN' },
  { label: 'SDM & Payroll', icon: Users, group: 'SDM' },
  { label: 'Laporan', icon: FileBarChart, group: 'ANALISIS' },
  { label: 'Analitik', icon: BarChart3, group: 'ANALISIS' },
  { label: 'Pengaturan', icon: Settings2, group: 'SISTEM' },
];

const AUTH_REQUEST_TIMEOUT_MS = 12_000;

function withTimeout<T>(request: PromiseLike<T>, timeoutMs: number, operation: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${operation} melewati batas waktu ${Math.round(timeoutMs / 1000)} detik.`)), timeoutMs);
    Promise.resolve(request).then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

function readableAuthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || '');
  const normalized = message.toLowerCase();
  if (normalized.includes('invalid login credentials')) return 'Email atau kata sandi tidak cocok. Periksa kembali data login.';
  if (normalized.includes('email not confirmed')) return 'Email akun belum dikonfirmasi di Supabase. Minta owner memeriksa status akun.';
  if (normalized.includes('too many requests') || normalized.includes('rate limit')) return 'Terlalu banyak percobaan. Tunggu beberapa menit sebelum mencoba lagi.';
  if (normalized.includes('timeout') || normalized.includes('melewati batas waktu')) return 'Layanan autentikasi Supabase tidak merespons tepat waktu. Periksa koneksi dan status project Supabase.';
  if (normalized.includes('fetch') || normalized.includes('network') || normalized.includes('failed to fetch')) return 'Aplikasi tidak dapat menjangkau Supabase. Periksa internet, URL project, DNS, dan status layanan Supabase.';
  return 'Login belum berhasil. Periksa email, kata sandi, status akun, dan konfigurasi Supabase.';
}

function readableProfileError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || '');
  const normalized = message.toLowerCase();
  const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as {code?:unknown}).code || '') : '';
  if (normalized.includes('timeout') || normalized.includes('network') || normalized.includes('fetch')) return 'Database Supabase tidak merespons. Periksa koneksi dan status project Supabase.';
  if (code === '42P01' || normalized.includes('user_profiles') && normalized.includes('does not exist')) return 'Tabel profil belum tersedia. Periksa apakah seluruh migration BCM sudah diterapkan pada project Supabase ini.';
  if (code === '42501' || normalized.includes('permission denied') || normalized.includes('row-level security')) return 'Supabase terjangkau, tetapi kebijakan akses user_profiles menolak verifikasi. Periksa migration RBAC dan policy RLS.';
  return 'Supabase merespons, tetapi verifikasi profil gagal. Periksa tabel user_profiles, migration RBAC, dan kebijakan RLS.';
}

function LoginScreen({ serviceMessage, onRetry, checking }: { serviceMessage: string; onRetry: () => void; checking: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true); setMessage('');
    try {
      const { error } = await withTimeout(
        supabase.auth.signInWithPassword({ email: email.trim(), password }),
        AUTH_REQUEST_TIMEOUT_MS,
        'Login Supabase',
      );
      if (error) setMessage(readableAuthError(error));
    } catch (error) {
      setMessage(readableAuthError(error));
    } finally {
      setBusy(false);
    }
  }

  return <main className="login-shell">
    <div className="login-art">
      <div className="art-top"><span className="brand-mark">BCM</span><span className="art-label">RETAIL MANAGEMENT SYSTEM</span></div>
      <div className="art-copy">
        <span className="eyebrow light">BOGOR COLLECTIVE MARKET</span>
        <h1>Semua hal<br/><em>terkelola.</em></h1>
        <p>Satu pusat kendali untuk brand, produk, persediaan, transaksi, dan keuangan toko.</p>
      </div>
      <div className="art-orbit"><div className="orbit-ring ring-one"/><div className="orbit-ring ring-two"/><div className="orbit-core">BCM<span>COLLECTIVE</span></div><span className="orbit-dot dot-one"/><span className="orbit-dot dot-two"/><span className="orbit-dot dot-three"/></div>
      <div className="art-footer"><span>EST. BOGOR · INDONESIA</span><span>01 / MANAGEMENT</span></div>
    </div>
    <section className="login-panel">
      <div className="login-panel-inner">
        <div className="mobile-brand"><span className="brand-mark">BCM</span><span>BOGOR COLLECTIVE MARKET</span></div>
        <div className="login-heading"><span className="eyebrow">PRIVATE WORKSPACE</span><h2>Selamat datang.</h2><p>Masuk ke ruang manajemen toko Anda.</p></div>
        {!isSupabaseConfigured ? <div className="setup-notice"><ShieldCheck size={20}/><div><strong>Supabase belum dikonfigurasi</strong><p>Login dinonaktifkan dengan aman karena URL project atau public anon key belum tersedia pada build ini. Atur VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di environment deployment, lalu build ulang. Tidak ada akun demo atau data palsu yang dianggap data toko.</p></div></div> : <>
          {serviceMessage && <div className="setup-notice" role="status"><AlertCircle size={20}/><div><strong>Koneksi autentikasi perlu diperiksa</strong><p>{serviceMessage}</p><button type="button" className="text-button" onClick={onRetry} disabled={checking}>{checking?'Memeriksa…':'Coba periksa koneksi lagi'}</button></div></div>}
          <form className="login-form" onSubmit={signIn}>
            <label>Email akun<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="nama@email.com"/></label>
            <label>Kata sandi<div className="password-wrap"><input type={showPassword?'text':'password'} autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Masukkan kata sandi"/><button type="button" className="text-button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?'Sembunyikan':'Lihat'}</button></div></label>
            {message && <p className="form-error" role="alert">{message}</p>}
            <button className="primary-button full" disabled={busy}>{busy?'Memeriksa akses…':'Masuk ke dashboard'}</button>
          </form>
        </>}
        <div className="login-bottom"><span><ShieldCheck size={14}/> Akses berbasis peran terlindungi</span><span>DEVELOPMENT BUILD</span></div>
      </div>
    </section>
  </main>;
}


function ConnectionHealth({ session }: { session: Session }) {
  const [state, setState] = useState<'checking'|'online'|'offline'|'unavailable'>(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'checking');
  const [detail, setDetail] = useState('Memeriksa koneksi layanan…');
  const [checkedAt, setCheckedAt] = useState('');
  const checkConnection = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) { setState('offline'); setDetail('Perangkat tidak terhubung ke internet. Periksa Wi-Fi atau jaringan seluler.'); return; }
    if (!supabase) { setState('unavailable'); setDetail('Konfigurasi Supabase tidak tersedia pada build ini.'); return; }
    setState('checking'); setDetail('Memeriksa akses database tanpa mengubah data…');
    try {
      const result = await withTimeout(supabase.from('user_profiles').select('user_id').eq('user_id', session.user.id).maybeSingle(), 8_000, 'Pemeriksaan koneksi database');
      if (result.error) throw result.error;
      setState('online'); setDetail('Supabase dapat dijangkau dan pemeriksaan akses database berhasil.'); setCheckedAt(new Date().toLocaleTimeString('id-ID'));
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
      const errorMeta = typeof error === 'object' && error !== null ? error as { code?: unknown; status?: unknown } : {};
      const errorCode = String(errorMeta.code ?? '');
      const status = Number(errorMeta.status ?? 0);
      if (typeof navigator !== 'undefined' && !navigator.onLine) { setState('offline'); setDetail('Koneksi internet terputus. Data operasional tidak dapat disinkronkan.'); }
      else if (status === 540 || errorCode === '540' || message.includes('540') || message.includes('project is paused')) { setState('unavailable'); setDetail('Supabase melaporkan project dijeda (HTTP 540). Buka Dashboard Supabase dan gunakan Resume project, lalu periksa koneksi kembali.'); }
      else if (status === 402 || errorCode === '402') { setState('unavailable'); setDetail('Supabase menolak permintaan karena pembatasan penggunaan atau billing (HTTP 402). Periksa Usage dan Billing di Dashboard.'); }
      else if (message.includes('timeout') || message.includes('fetch') || message.includes('network') || message.includes('gateway')) { setState('unavailable'); setDetail('Supabase tidak merespons. Periksa status project di Dashboard Supabase, lalu coba lagi.'); }
      else { setState('unavailable'); setDetail('Database merespons dengan kendala akses. Periksa profil pengguna, migration, dan kebijakan RLS. Data operasional tetap dikunci.'); }
    }
  }, [session.user.id]);
  useEffect(() => {
    void checkConnection();
    const onOnline = () => { void checkConnection(); };
    const onOffline = () => { setState('offline'); setDetail('Koneksi internet terputus. Data operasional tidak dapat disinkronkan.'); };
    const onVisible = () => { if (document.visibilityState === 'visible') void checkConnection(); };
    window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline); document.addEventListener('visibilitychange', onVisible);
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); document.removeEventListener('visibilitychange', onVisible); };
  }, [checkConnection]);
  const label = state === 'online' ? 'Backend terhubung' : state === 'offline' ? 'Internet offline' : state === 'checking' ? 'Memeriksa koneksi' : 'Backend bermasalah';
  return <section className={`connection-health connection-${state}`} aria-live="polite"><span className="connection-indicator"/><div className="connection-copy"><strong>{label}</strong><span>{detail}{checkedAt && state === 'online' ? ` Terakhir diperiksa ${checkedAt}.` : ''}</span></div><button type="button" onClick={() => void checkConnection()} disabled={state === 'checking'}>{state === 'checking' ? 'Memeriksa…' : 'Periksa lagi'}</button></section>;
}

function AppShell({ session, role }: { session: Session; role: 'owner'|'admin'|'supervisor'|'cashier'|'staff' }) {
  const [requestedView, setActive] = useState(role==='cashier'?'Retur & Refund':'Ringkasan');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [alertsOpen,setAlertsOpen] = useState(false);
  const [alertsLoading,setAlertsLoading] = useState(false);
  const [alertsError,setAlertsError] = useState('');
  const [alerts,setAlerts] = useState<AlertLabel[]>([]);
  const [scheduledNotifications,setScheduledNotifications] = useState<ScheduledNotification[]>([]);
  const visibleNav = useMemo(() => role==='cashier' ? navItems.filter(n=>n.label==='Retur & Refund') : role==='staff' ? navItems.filter(n=>n.label==='Ringkasan') : role==='supervisor' ? navItems.filter(n=>!['Pengaturan','Koreksi Biaya Provider'].includes(n.label)) : role==='admin' ? navItems.filter(n=>!['Pengaturan'].includes(n.label)) : navItems, [role]);
  const grouped = useMemo(() => [...new Set(visibleNav.map(n=>n.group))], [visibleNav]);
  // A view outside the role's navigation (e.g. a dashboard shortcut) must never render;
  // the database still enforces RLS, this keeps the UI from presenting screens that cannot work.
  const active = visibleNav.some(n=>n.label===requestedView) ? requestedView : (visibleNav[0]?.label ?? 'Ringkasan');
  const allowedViews = useMemo(() => visibleNav.map(n=>n.label), [visibleNav]);

  async function loadAlerts() {
    if(!supabase){setAlertsError('Supabase belum dikonfigurasi.');return;}
    setAlertsLoading(true);setAlertsError('');
    try{
      const [alertRes,variantRes,outletRes,notificationRes]=await Promise.all([
        supabase.from('consignment_expiry_alerts').select('lot_id,variant_id,outlet_id,remaining_qty,expires_at,alert_level').in('alert_level',['H-7','H-3','expired']).order('expires_at',{ascending:true}).limit(50),
        fetchAllPagesResult<any>(supabase.from('product_variants').select('id,sku,variant_name').order('id')),
        fetchAllPagesResult<any>(supabase.from('outlets').select('id,name').order('id')),
        supabase.from('operational_notifications').select('id,title,body,read_at,created_at').order('created_at',{ascending:false}).limit(30),
      ]);
      if(alertRes.error||variantRes.error||outletRes.error)throw alertRes.error||variantRes.error||outletRes.error;
      const variants=new Map<string,{id:string;sku:string;variant_name:string}>((variantRes.data||[]).map((v:{id:string;sku:string;variant_name:string})=>[v.id,v]));
      const outlets=new Map<string,string>((outletRes.data||[]).map((o:{id:string;name:string})=>[o.id,o.name]));
      setAlerts((alertRes.data||[]).map(a=>{const v=variants.get(a.variant_id);return {...a,sku:v?.sku||'SKU tidak ditemukan',variant_name:v?.variant_name||'Varian tidak ditemukan',outlet_name:outlets.get(a.outlet_id)||'Outlet tidak ditemukan'};}));
      setScheduledNotifications((notificationRes.error?[]:notificationRes.data||[]) as ScheduledNotification[]);
    }catch(e){setAlertsError(e instanceof Error?e.message:'Peringatan operasional gagal dimuat.');}
    finally{setAlertsLoading(false);}
  }

  function toggleAlerts() {
    const nextOpen=!alertsOpen;setAlertsOpen(nextOpen);
    if(nextOpen)void loadAlerts();
  }

  async function markNotificationRead(id:string) {
    if(!supabase)return;
    const {error}=await supabase.from('operational_notifications').update({read_at:new Date().toISOString()}).eq('id',id);
    if(error){setAlertsError(error.message);return;}
    setScheduledNotifications(rows=>rows.map(row=>row.id===id?{...row,read_at:new Date().toISOString()}:row));
  }

  async function signOut() {
    if (!supabase || signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      // A browser account switch only needs to clear this browser's session.
      // Global sign-out calls the Auth admin endpoint and can be rejected with 403
      // for ordinary staff accounts; local scope avoids revoking other sessions.
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      setProfileOpen(false);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error || '');
      setSignOutError(detail ? `Logout gagal: ${detail}` : 'Logout gagal. Coba muat ulang halaman.');
    } finally {
      setSigningOut(false);
    }
  }

  return <div className="app-shell">
    {sidebarOpen && <button className="scrim" aria-label="Tutup navigasi" onClick={()=>setSidebarOpen(false)}/>}
    <aside className={`sidebar ${sidebarOpen?'sidebar-open':''}`}>
      <div className="sidebar-brand"><span className="brand-mark">BCM</span><div><strong>BOGOR COLLECTIVE</strong><small>MANAGEMENT SYSTEM</small></div><button className="icon-button sidebar-close" onClick={()=>setSidebarOpen(false)} aria-label="Tutup"><X size={18}/></button></div>
      <div className="workspace-switch"><div className="workspace-icon"><Store size={17}/></div><div><strong>Toko Utama</strong><small>Outlet aktif</small></div><ChevronDown size={15}/></div>
      <nav className="side-nav">{grouped.map(group=><div className="nav-group" key={group}><span className="nav-group-label">{group}</span>{visibleNav.filter(n=>n.group===group).map(item=>{const Icon=item.icon;return <button key={item.label} className={`nav-link ${active===item.label?'active':''}`} onClick={()=>{setActive(item.label);setSidebarOpen(false)}}><Icon size={17}/><span>{item.label}</span>{item.label==='Stock Opname'&&<span className="nav-tag">BULANAN</span>}</button>})}</div>)}</nav>
      <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><CircleHelp size={17}/></div><div><strong>Butuh bantuan?</strong><span>Pusat panduan sistem</span></div></div><div className="sidebar-version"><span className="status-dot"/> BCM MANAGEMENT <span>v{APP_VERSION}</span></div></div>
    </aside>
    <main className="main-area">
      <ConnectionHealth session={session}/>
      <header className="topbar"><div className="topbar-left"><button className="icon-button mobile-menu" onClick={()=>setSidebarOpen(true)} aria-label="Buka navigasi"><Menu size={20}/></button><div className="breadcrumb">Workspace <span>/</span> <strong>{active}</strong></div></div><div className="topbar-actions"><div className="today-chip"><CalendarDays size={15}/>{formatDate(new Date())}</div><div className="notification-wrap"><button className="icon-button notification-button" aria-label="Notifikasi masa titipan" aria-expanded={alertsOpen} onClick={toggleAlerts}><Bell size={18}/>{(alerts.length>0||scheduledNotifications.some(n=>!n.read_at))&&<i/>}</button>{alertsOpen&&<section className="notification-panel" aria-label="Peringatan masa titipan"><div className="notification-panel-head"><div><strong>Peringatan operasional</strong><small>Masa titipan · data langsung</small></div><button className="notification-refresh" onClick={()=>{setAlerts([]);void loadAlerts();}} disabled={alertsLoading} aria-label="Muat ulang peringatan"><RefreshCw size={14}/></button></div>{alertsLoading?<p className="notification-state">Memuat peringatan…</p>:alertsError?<p className="notification-state notification-error">{alertsError}</p>:alerts.length===0?<p className="notification-state">Tidak ada lot H-7, H-3, atau melewati jatuh tempo saat ini.</p>:<div className="notification-list">{alerts.map(a=><button key={a.lot_id} className="notification-item" onClick={()=>{setActive('Persediaan');setAlertsOpen(false);}}><span className={a.alert_level==='expired'?'notification-level expired':'notification-level'}>{a.alert_level}</span><span><strong>{a.sku} · {a.variant_name}</strong><small>{a.outlet_name} · sisa {a.remaining_qty} · jatuh tempo {formatDate(new Date(a.expires_at))}</small></span></button>)}</div>}{scheduledNotifications.length>0&&<div className="notification-list"><div className="notification-panel-head"><strong>Notifikasi terjadwal</strong><small>{scheduledNotifications.filter(n=>!n.read_at).length} belum dibaca</small></div>{scheduledNotifications.map(n=><button key={n.id} className="notification-item" onClick={()=>void markNotificationRead(n.id)}><span className="notification-level">{n.read_at?'DIBACA':'BARU'}</span><span><strong>{n.title}</strong><small>{n.body}</small></span></button>)}</div>}<button className="notification-footer" onClick={()=>{setActive('Persediaan');setAlertsOpen(false);}}>Buka persediaan</button></section>}</div><div className="profile-wrap"><button className="profile-button" onClick={()=>setProfileOpen(v=>!v)}><span className="avatar">{(session.user.email?.[0]||'O').toUpperCase()}</span><span className="profile-text"><strong>{role==='owner'?'Owner':role==='admin'?'Admin':role==='supervisor'?'Supervisor':role==='staff'?'Staff':'Kasir'}</strong><small>{session.user.email}</small></span><ChevronDown size={15}/></button>{profileOpen&&<div className="profile-menu"><div className="profile-menu-head"><strong>{session.user.email}</strong><small>{role} account</small></div>{signOutError&&<div className="profile-menu-error" role="alert">{signOutError}</div>}<button onClick={signOut} disabled={signingOut}><LogOut size={15}/>{signingOut?'Keluar…':'Keluar dari akun'}</button></div>}</div></div></header>
      <div className="page-content">
        {active==='SDM & Payroll' ? <HRWorkspace role={role}/> : active==='Ringkasan' ? <Dashboard onNavigate={setActive} allowed={allowedViews}/> : active==='Brand & Pemilik' ? <BrandManagement/> : active==='Produk & SKU' ? <ProductManagement/> : active==='Penerimaan Barang' ? <ReceivingWorkspace/> : active==='Persediaan' ? <InventoryWorkspace/> : active==='Stock Opname' ? <StocktakeWorkspace/> : active==='Penjualan' ? <SalesWorkspace role={role==='staff'?'cashier':role}/> : active==='Retur & Refund' ? <ReturnsAndAdjustmentsWorkspace role={role==='staff'?'cashier':role} focus="returns"/> : active==='Koreksi Biaya Provider' ? <ReturnsAndAdjustmentsWorkspace role={role==='staff'?'cashier':role} focus="provider-fees"/> : ['Pembayaran','Settlement Brand','Pengeluaran'].includes(active) ? <FinanceWorkspace focus={active==='Pengeluaran'?'expenses':active==='Settlement Brand'?'settlement':'payments'}/> : active==='Laporan' ? <ReportsWorkspace/> : active==='Analitik' ? <AnalyticsWorkspace role={role}/> : active==='Pengaturan' ? <SettingsWorkspace/> : <ModulePlaceholder title={active}/>}
        <footer className="page-footer"><span>BOGOR COLLECTIVE MARKET</span><span>Development build · v{APP_VERSION} · gerbang acceptance produksi belum selesai</span></footer>
      </div>
    </main>
  </div>;
}

function Dashboard({ onNavigate, allowed }: { onNavigate: (v:string)=>void; allowed: string[] }) {
  const [period,setPeriod]=useState('month');
  const [dashboardStats,setDashboardStats]=useState({sales:'—',store:'—',brand:'—',stock:'—'});
  const [dashboardStatus,setDashboardStatus]=useState('Memuat data operasional…');
  const [dashboardLoading,setDashboardLoading]=useState(true);
  const [trend,setTrend]=useState<{label:string;value:number}[]>([]);
  const [trendTotal,setTrendTotal]=useState(0);
  const [trendTruncated,setTrendTruncated]=useState(false);
  const [brandPerformance,setBrandPerformance]=useState<{name:string;units:number;sales:number}[]>([]);
  const [skuPerformance,setSkuPerformance]=useState<{sku:string;product:string;brand:string;units:number;sales:number}[]>([]);
  const [expiryRows,setExpiryRows]=useState<{brand:string;sku:string;remaining:number;expiresAt:string;level:string}[]>([]);
  const range=useMemo(()=>jakartaPeriodRange(period as 'week'|'month'|'year'),[period]);
  useEffect(()=>{
    let active=true;
    async function loadDashboard(){
      if(!supabase){if(active){setDashboardStatus('Supabase belum dikonfigurasi.');setDashboardLoading(false);}return;}
      setDashboardLoading(true);
      try{
        const org=await supabase.from('organizations').select('id').eq('slug','bogor-collective-market').single();
        if(org.error||!org.data?.id)throw org.error||new Error('Organisasi BCM tidak ditemukan.');
        const activeOutletRes=await supabase.from('outlets').select('id').eq('organization_id',org.data.id).eq('is_active',true).limit(2);
        if(activeOutletRes.error)throw activeOutletRes.error;
        if(!activeOutletRes.data||activeOutletRes.data.length!==1)throw new Error('BCM harus memiliki tepat satu toko aktif. Dashboard dihentikan agar laporan tidak berbeda dari POS.');
        const activeOutletId=activeOutletRes.data[0].id;
        const todayRange=jakartaDayRange();
        const [todaySales,settlements,stock,periodSales,expiryAlerts,brandRows,variantRows]=await Promise.all([
          fetchAllPages<any>(supabase.from('sales').select('amount_due,store_share').eq('organization_id',org.data.id).eq('outlet_id',activeOutletId).eq('status','paid').eq('payment_state','paid').gte('paid_at',todayRange.start).lt('paid_at',todayRange.end).order('paid_at',{ascending:true})),
          fetchAllPages<any>(supabase.from('brand_settlements').select('total_due').eq('organization_id',org.data.id).in('status',['prepared','approved']).order('created_at',{ascending:true})),
          supabase.from('inventory_balances').select('variant_id',{count:'exact',head:true}).eq('organization_id',org.data.id).eq('outlet_id',activeOutletId).gt('available_qty',0),
          fetchAllPages<any>(supabase.from('sales').select('id,paid_at,amount_due').eq('organization_id',org.data.id).eq('outlet_id',activeOutletId).eq('status','paid').eq('payment_state','paid').gte('paid_at',range.start).lt('paid_at',range.end).order('paid_at',{ascending:true})),
          fetchAllPages<any>(supabase.from('consignment_expiry_alerts').select('variant_id,remaining_qty,expires_at,alert_level').eq('organization_id',org.data.id).eq('outlet_id',activeOutletId).order('expires_at',{ascending:true})),
          fetchAllPages<any>(supabase.from('brands').select('id,name').eq('organization_id',org.data.id).order('name')),
          fetchAllPages<any>(supabase.from('product_variants').select('id,brand_id,sku,variant_name').eq('organization_id',org.data.id)),
        ]);
        if(stock.error)throw stock.error;
        const totalSales=todaySales.reduce((n,x)=>n+Number(x.amount_due||0),0);
        const totalStore=todaySales.reduce((n,x)=>n+Number(x.store_share||0),0);
        const totalBrand=settlements.reduce((n,x)=>n+Number(x.total_due||0),0);
        const grouped=new Map<string,number>();
        const saleIds=periodSales.map((row:any)=>row.id).filter(Boolean);
        const saleLineRows:any[]=[];
        for(let i=0;i<saleIds.length;i+=100){
          const chunk=saleIds.slice(i,i+100);
          const linePage=await fetchAllPages<any>(supabase.from('sale_lines').select('id,sale_id,brand_id,sku_snapshot,product_snapshot,quantity,customer_line_amount').eq('organization_id',org.data.id).in('sale_id',chunk));
          saleLineRows.push(...linePage);
        }
        // Only completed refunds/exchanges reverse sales performance. Requested or approved-but-unpaid
        // returns must not reduce realized revenue before the refund payout is actually posted.
        const completedReturns=saleIds.length?await fetchAllPages<any>(supabase.from('customer_returns').select('id,sale_id,status').eq('organization_id',org.data.id).in('sale_id',saleIds).in('status',['refunded','exchanged'])):[];
        const returnIds=completedReturns.map((r:any)=>r.id);
        const returnLineRows:any[]=[];
        for(let i=0;i<returnIds.length;i+=100){
          const chunk=returnIds.slice(i,i+100);
          const page=await fetchAllPages<any>(supabase.from('customer_return_lines').select('return_id,sale_line_id,quantity,refund_line_amount').eq('organization_id',org.data.id).in('return_id',chunk));
          returnLineRows.push(...page);
        }
        const reversedByLine=new Map<string,{units:number;amount:number}>();
        const returnById=new Map<string,any>(completedReturns.map((r:any)=>[r.id,r]));
        for(const retLine of returnLineRows){
          if(!returnById.has(retLine.return_id))continue;
          const prior=reversedByLine.get(retLine.sale_line_id)||{units:0,amount:0};
          prior.units+=Number(retLine.quantity||0);prior.amount+=Number(retLine.refund_line_amount||0);
          reversedByLine.set(retLine.sale_line_id,prior);
        }
        const brandNames=new Map<string,string>((brandRows||[]).map((b:any)=>[b.id,b.name]));
        const brandTotals=new Map<string,{name:string;units:number;sales:number}>();
        const skuTotals=new Map<string,{sku:string;product:string;brand:string;units:number;sales:number}>();
        for(const line of saleLineRows){
          const brand=brandNames.get(line.brand_id)||'Brand tidak ditemukan';
          const qty=Number(line.quantity||0),amount=Number(line.customer_line_amount||0);
          const reversed=reversedByLine.get(line.id)||{units:0,amount:0};
          const netQty=Math.max(0,qty-reversed.units),netAmount=Math.max(0,amount-reversed.amount);
          const bt=brandTotals.get(line.brand_id)||{name:brand,units:0,sales:0};bt.units+=netQty;bt.sales+=netAmount;brandTotals.set(line.brand_id,bt);
          const key=`${line.brand_id}:${String(line.sku_snapshot||'')||String(line.product_snapshot||'')}`;
          const st=skuTotals.get(key)||{sku:String(line.sku_snapshot||'—'),product:String(line.product_snapshot||'Produk'),brand,units:0,sales:0};st.units+=netQty;st.sales+=netAmount;skuTotals.set(key,st);
        }
        const refundedBySale=new Map<string,number>();
        for(const retLine of returnLineRows){const ret=returnById.get(retLine.return_id);if(ret)refundedBySale.set(ret.sale_id,(refundedBySale.get(ret.sale_id)||0)+Number(retLine.refund_line_amount||0));}
        for(const row of periodSales){const key=jakartaDateKey(row.paid_at);const bucket=period==='year'?key.slice(0,7):key;grouped.set(bucket,(grouped.get(bucket)||0)+Math.max(0,Number(row.amount_due||0)-(refundedBySale.get(row.id)||0)));}
        const variantMap=new Map<string,any>((variantRows||[]).map((v:any)=>[v.id,v]));
        const expiryReport=(expiryAlerts||[]).map((a:any)=>{const v=variantMap.get(a.variant_id);return {brand:brandNames.get(v?.brand_id)||'Brand tidak ditemukan',sku:v?.sku||'—',remaining:Number(a.remaining_qty||0),expiresAt:a.expires_at,level:a.alert_level};});
        const jakartaToday=jakartaDateKey(new Date());const currentYear=Number(jakartaToday.slice(0,4));const currentDay=Number(jakartaToday.slice(8,10));const labels=period==='year'?Array.from({length:12},(_,i)=>`${currentYear}-${String(i+1).padStart(2,'0')}`):Array.from({length:period==='week'?7:currentDay},(_,i)=>{const d=new Date(`${range.startDate}T00:00:00+07:00`);d.setUTCDate(d.getUTCDate()+i);return jakartaDateKey(d)});
        const points=labels.map(key=>({label:period==='year'?key.slice(5):key.slice(8),value:grouped.get(key)||0}));
        if(active){setDashboardStats({sales:formatIDR(totalSales),store:formatIDR(totalStore),brand:formatIDR(totalBrand),stock:(stock.count??0).toLocaleString('id-ID')});setTrend(points);setTrendTotal(points.reduce((n,p)=>n+p.value,0));setTrendTruncated(false);setBrandPerformance([...brandTotals.values()].sort((a,b)=>b.units-a.units).slice(0,5));setSkuPerformance([...skuTotals.values()].sort((a,b)=>b.units-a.units).slice(0,5));setExpiryRows(expiryReport);setDashboardStatus('Terhubung · seluruh halaman data paid dimuat dari ledger BCM Core dengan batas hari Asia/Jakarta.');}
      }catch(e){if(active){setDashboardStatus(e instanceof Error?e.message:'Data dashboard belum dapat dimuat.');setTrend([]);setBrandPerformance([]);setSkuPerformance([]);setExpiryRows([]);}}
      finally{if(active)setDashboardLoading(false);}
    }
    void loadDashboard();return()=>{active=false};
  },[range,period]);
  const stats=[{label:'Penjualan hari ini',value:dashboardStats.sales,note:'Transaksi berstatus paid',icon:CreditCard,tone:'sage'},{label:'Hak toko · 15%',value:dashboardStats.store,note:'Dari transaksi paid hari ini',icon:Wallet,tone:'sand'},{label:'Kewajiban brand',value:dashboardStats.brand,note:'Settlement prepared / approved',icon:BriefcaseBusiness,tone:'blue'},{label:'SKU/outlet tersedia',value:dashboardStats.stock,note:'Varian dengan saldo positif',icon:Boxes,tone:'lavender'}];
  const maxTrend=Math.max(1,...trend.map(p=>p.value));
  return <>
    <section className="welcome-row"><div><span className="eyebrow">OVERVIEW / MANAGEMENT</span><h1>Ringkasan <em>toko.</em></h1><p>Pantau operasional Bogor Collective Market dari satu tempat.</p></div>{allowed.includes('Pengaturan')&&<button className="outline-button" onClick={()=>onNavigate('Pengaturan')}><Settings2 size={16}/> Pengaturan sistem</button>}</section>
    <div className="preview-banner"><div className="preview-symbol"><Activity size={18}/></div><div><strong>{dashboardLoading?'Memuat dashboard operasional':'Status data operasional'}</strong><p>{dashboardStatus} Data dibatasi kebijakan akses database; tidak ada angka simulasi.</p></div><span className="preview-pill">{dashboardLoading?'SYNC…':'DATABASE'}</span></div>
    <section className="stats-grid">{stats.map((s)=>{const Icon=s.icon;return <article className="stat-card" key={s.label}><div className="stat-top"><span>{s.label}</span><span className={`stat-icon ${s.tone}`}><Icon size={18}/></span></div><strong className="stat-value">{dashboardLoading?'…':s.value}</strong><div className="stat-note"><span className="muted-dot"/>{s.note}</div></article>})}</section>
    <section className="dashboard-grid">
      <article className="panel sales-panel"><div className="panel-heading"><div><span className="eyebrow">PERFORMA</span><h3>Aktivitas penjualan</h3><small className="form-hint">Total periode: {dashboardLoading?'…':formatIDR(trendTotal)}</small></div><select value={period} onChange={e=>setPeriod(e.target.value)}><option value="week">7 hari terakhir</option><option value="month">Bulan ini</option><option value="year">Tahun ini</option></select></div>
        {dashboardLoading?<div className="table-empty">Memuat tren penjualan…</div>:trend.length===0||trendTotal===0?<div className="table-empty"><strong>Belum ada penjualan paid pada periode ini</strong><span>Grafik akan terisi dari transaksi yang sudah dibayar.</span></div>:<><div className="trend-chart" role="img" aria-label="Grafik penjualan paid per periode">{trend.map((point,i)=><div className="trend-column" key={`${point.label}-${i}`} title={`${point.label}: ${formatIDR(point.value)}`}><div className="trend-bar-track"><i style={{height:`${Math.max(point.value?3:0,point.value/maxTrend*100)}%`}}/></div><span>{point.label}</span></div>)}</div><div className="trend-footnote">{trendTruncated?'Data periode terpotong. ':''}Nilai paid dikurangi refund/retur yang telah selesai; bukan proyeksi.</div></>}
      </article>
      <article className="panel allocation-panel"><div className="panel-heading"><div><span className="eyebrow">PEMBAGIAN HASIL</span><h3>Struktur alokasi toko</h3></div><span className="locked-label"><ShieldCheck size={13}/> DIKUNCI</span></div><div className="allocation-total"><strong>15%</strong><span>Bagian toko dari harga jual awal</span></div><div className="allocation-bar"><i className="a-eight"/><i className="a-three"/><i className="a-two"/><i className="a-one"/></div><div className="allocation-list"><div><span className="legend-dot eight"/><span>Gaji & operasional gabungan</span><strong>8%</strong></div><div><span className="legend-dot three"/><span>Campaign sosial</span><strong>3,5%</strong></div><div><span className="legend-dot two"/><span>Zakat</span><strong>2,5%</strong></div><div><span className="legend-dot one"/><span>Bank Collective</span><strong>1%</strong></div></div><p className="panel-footnote">Alokasi bukan otomatis pengeluaran kas.</p></article>
    </section>
    <section className="report-mini-grid">
      <article className="panel"><div className="panel-heading"><div><span className="eyebrow">PERFORMA BRAND</span><h3>Brand terlaris</h3><small className="form-hint">Diurutkan berdasarkan unit terjual; nilai item paid ikut ditampilkan. Unit dan nilai sudah dikurangi retur/refund yang selesai.</small></div></div>
        {dashboardLoading?<div className="table-empty">Memuat performa Brand…</div>:brandPerformance.length===0?<div className="table-empty">Belum ada item terjual pada periode ini.</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>BRAND</th><th>UNIT</th><th>NILAI ITEM</th></tr></thead><tbody>{brandPerformance.map((b)=><tr key={b.name}><td><strong>{b.name}</strong></td><td>{b.units.toLocaleString('id-ID')}</td><td>{formatIDR(b.sales)}</td></tr>)}</tbody></table></div>}
      </article>
      <article className="panel"><div className="panel-heading"><div><span className="eyebrow">PERFORMA SKU</span><h3>Produk paling laku</h3><small className="form-hint">Diurutkan berdasarkan unit terjual dari transaksi paid; retur belum dikurangkan dari ringkasan gross ini.</small></div></div>
        {dashboardLoading?<div className="table-empty">Memuat performa SKU…</div>:skuPerformance.length===0?<div className="table-empty">Belum ada produk terjual pada periode ini.</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>PRODUK / SKU</th><th>BRAND</th><th>UNIT</th><th>NILAI ITEM</th></tr></thead><tbody>{skuPerformance.map((x)=><tr key={x.sku}><td><strong>{x.product}</strong><small>{x.sku}</small></td><td>{x.brand}</td><td>{x.units.toLocaleString('id-ID')}</td><td>{formatIDR(x.sales)}</td></tr>)}</tbody></table></div>}
      </article>
      <article className="panel"><div className="panel-heading"><div><span className="eyebrow">MASA TITIP / STOK</span><h3>Brand mendekati batas penyimpanan</h3><small className="form-hint">Lot dengan sisa stok dan tanggal batas maksimal 7 hari atau sudah lewat.</small></div><span className="locked-label">{expiryRows.length} LOT</span></div>
        {dashboardLoading?<div className="table-empty">Memuat peringatan masa titip…</div>:expiryRows.length===0?<div className="table-empty">Tidak ada lot yang jatuh tempo dalam 7 hari.</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>BRAND / SKU</th><th>SISA</th><th>BATAS</th><th>STATUS</th></tr></thead><tbody>{expiryRows.slice(0,10).map((x,i)=><tr key={`${x.sku}-${x.expiresAt}-${i}`}><td><strong>{x.brand}</strong><small>{x.sku}</small></td><td>{x.remaining}</td><td>{new Date(x.expiresAt).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta'})}</td><td>{x.level}</td></tr>)}</tbody></table></div>}
      </article>
    </section>
    <section className="lower-grid"><article className="panel quick-panel"><div className="panel-heading"><div><span className="eyebrow">AKSES CEPAT</span><h3>Kelola operasional</h3></div></div><div className="quick-grid">{[{label:'Tambah brand',icon:Users,target:'Brand & Pemilik'},{label:'Tambah produk',icon:Package,target:'Produk & SKU'},{label:'Terima barang',icon:Boxes,target:'Penerimaan Barang'},{label:'Buat stock opname',icon:ClipboardCheck,target:'Stock Opname'}].filter(q=>allowed.includes(q.target)).map(q=>{const Icon=q.icon;return <button className="quick-action" key={q.label} onClick={()=>onNavigate(q.target)}><span><Icon size={18}/></span><strong>{q.label}</strong><Plus size={15}/></button>})}</div>{!['Brand & Pemilik','Produk & SKU','Penerimaan Barang','Stock Opname'].some(t=>allowed.includes(t))&&<p className="form-hint">Tidak ada aksi cepat yang tersedia untuk peran Anda.</p>}</article><article className="panel control-panel"><div className="panel-heading"><div><span className="eyebrow">KONTROL SISTEM</span><h3>Fondasi & kesiapan</h3></div><BadgeCheck size={19} className="control-check"/></div><div className="control-row"><span>Autentikasi & organisasi</span><span className="state-pending">Perlu verifikasi staging</span></div><div className="control-row"><span>Database & RLS</span><span className="state-pending">Belum runtime-tested</span></div><div className="control-row"><span>POS &amp; sesi kasir</span><span className="state-pending">Terintegrasi · perlu uji staging</span></div></article></section>
  </>;
}

function ModulePlaceholder({ title }: { title:string }) {
  const descriptions: Record<string,string> = {
    'Brand & Pemilik':'Data brand, pemilik, kontrak konsinyasi, rekening settlement, dan persetujuan.',
    'Produk & SKU':'Master produk, varian, prefix brand, nomor SKU otomatis, barcode, dan histori harga.',
    'Penerimaan Barang':'Penerimaan, pemeriksaan kondisi, barang ditolak, dan aktivasi stok tersedia.',
    'Persediaan':'Ledger pergerakan stok, ketersediaan per outlet, retur brand, serta masa penitipan 30 hari.',
    'Stock Opname':'Pemeriksaan stok fisik wajib bulanan, pencatatan selisih, dan persetujuan koreksi.',
    'Penjualan':'Riwayat penjualan, snapshot harga, diskon brand, dan pembatalan yang dapat diaudit.',
    'Pembayaran':'Metode pembayaran, bukti transfer, EDC, QRIS, biaya provider, dan rekonsiliasi.',
    'Settlement Brand':'Perhitungan hak brand, potongan yang disetujui, kompensasi, dan pembayaran bulanan.',
    'Pengeluaran':'Pengajuan dan persetujuan pengeluaran, pool alokasi, serta bukti transaksi.',
    'Laporan':'Laporan penjualan, stok, settlement, arus kas, dan laporan keuangan.',
    'Pengaturan':'Outlet, identitas usaha, hak akses, aturan pembagian, dan konfigurasi sistem.',
  };
  return <section className="module-empty"><div className="module-icon"><Command size={23}/></div><span className="eyebrow">MODUL DALAM PENGEMBANGAN</span><h1>{title}</h1><p>{descriptions[title]||'Modul manajemen Bogor Collective Market.'}</p><div className="module-status"><Clock3 size={15}/> Belum diaktifkan — menunggu tahap implementasi dan audit.</div></section>;
}


type OwnerRow = { id:string; full_name:string; phone:string|null; email:string|null; is_active:boolean };
type BrandRow = { id:string; owner_id:string; brand_code:string; name:string; sku_prefix:string; description:string|null; contact_phone:string|null; contact_email:string|null; is_active:boolean };
type ContractRow = { id:string; brand_id:string; contract_number:string; starts_on:string; ends_on:string|null; status:string; settlement_frequency:string };

function BrandManagement() {
  const [owners,setOwners] = useState<OwnerRow[]>([]);
  const [brands,setBrands] = useState<BrandRow[]>([]);
  const [contracts,setContracts] = useState<ContractRow[]>([]);
  const [orgId,setOrgId] = useState('');
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [query,setQuery] = useState('');
  const [tab,setTab] = useState<'brands'|'owners'>('brands');
  const [showForm,setShowForm] = useState(false);
  const [formKind,setFormKind] = useState<'brand'|'owner'>('brand');
  const [ownerForm,setOwnerForm] = useState({full_name:'',phone:'',email:''});
  const [brandForm,setBrandForm] = useState({owner_id:'',brand_code:'',name:'',sku_prefix:'',description:'',contact_phone:'',contact_email:''});
  const [contractBrand,setContractBrand] = useState<BrandRow|null>(null);

  async function load() {
    if (!supabase) { setLoading(false); setError('Supabase belum dikonfigurasi.'); return; }
    setLoading(true); setError('');
    try {
      const org = await supabase.from('organizations').select('id').eq('slug','bogor-collective-market').single();
      if (org.error || !org.data?.id) throw new Error('Organisasi BCM belum tersedia atau akses database belum siap.');
      setOrgId(org.data.id);
      const [o,b,c] = await Promise.all([
        fetchAllPagesResult<any>(supabase.from('brand_owners').select('id,full_name,phone,email,is_active').eq('organization_id',org.data.id).order('full_name').order('id')),
        fetchAllPagesResult<any>(supabase.from('brands').select('id,owner_id,brand_code,name,sku_prefix,description,contact_phone,contact_email,is_active').eq('organization_id',org.data.id).order('name').order('id')),
        fetchAllPagesResult<any>(supabase.from('brand_contracts').select('id,brand_id,contract_number,starts_on,ends_on,status,settlement_frequency').eq('organization_id',org.data.id).order('starts_on',{ascending:false}).order('id')),
      ]);
      if (o.error) throw o.error; if (b.error) throw b.error; if (c.error) throw c.error;
      setOwners((o.data||[]) as OwnerRow[]); setBrands((b.data||[]) as BrandRow[]); setContracts((c.data||[]) as ContractRow[]);
    } catch (e) { setError(e instanceof Error ? e.message : 'Data belum dapat dimuat.'); }
    finally { setLoading(false); }
  }
  useEffect(()=>{ void load(); },[]);

  function openCreate(kind:'brand'|'owner') {
    setError(''); setNotice(''); setFormKind(kind);
    setOwnerForm({full_name:'',phone:'',email:''});
    setBrandForm({owner_id:owners[0]?.id||'',brand_code:'',name:'',sku_prefix:'',description:'',contact_phone:'',contact_email:''});
    setShowForm(true);
  }
  async function submit(event:FormEvent) {
    event.preventDefault(); if (!supabase || !orgId) return;
    setSaving(true); setError(''); setNotice('');
    try {
      if (formKind==='owner') {
        const {error:e}=await supabase.from('brand_owners').insert({organization_id:orgId,full_name:ownerForm.full_name.trim(),phone:ownerForm.phone.trim()||null,email:ownerForm.email.trim()||null});
        if (e) throw e;
        setNotice('Data pemilik brand berhasil disimpan.');
      } else {
        if (!brandForm.owner_id) throw new Error('Pilih pemilik brand terlebih dahulu.');
        const {error:e}=await supabase.from('brands').insert({organization_id:orgId,owner_id:brandForm.owner_id,brand_code:brandForm.brand_code.trim().toUpperCase(),name:brandForm.name.trim(),sku_prefix:brandForm.sku_prefix.trim().toUpperCase(),description:brandForm.description.trim()||null,contact_phone:brandForm.contact_phone.trim()||null,contact_email:brandForm.contact_email.trim()||null});
        if (e) throw e;
        setNotice('Brand berhasil disimpan. Kontrak konsinyasi perlu dibuat dan disahkan sebelum brand diaktifkan untuk operasional.');
      }
      setShowForm(false); await load();
    } catch(e) { setError(e instanceof Error ? e.message : 'Penyimpanan gagal. Periksa data dan koneksi.'); }
    finally { setSaving(false); }
  }
  const filteredBrands=brands.filter(b=>[b.name,b.brand_code,b.sku_prefix].join(' ').toLowerCase().includes(query.toLowerCase()));
  const filteredOwners=owners.filter(o=>[o.full_name,o.phone||'',o.email||''].join(' ').toLowerCase().includes(query.toLowerCase()));
  const ownerName=(id:string)=>owners.find(o=>o.id===id)?.full_name||'Pemilik tidak ditemukan';
  const activeContracts=contracts.filter(c=>c.status==='active').length;

  return <>
    <section className="welcome-row"><div><span className="eyebrow">MASTER DATA / RELATIONSHIP</span><h1>Brand & <em>pemilik.</em></h1><p>Kelola identitas brand, pemilik, dan status kontrak konsinyasi.</p></div><button className="outline-button" onClick={()=>void load()}><RefreshCw size={15}/> Segarkan data</button></section>
    <div className="preview-banner"><div className="preview-symbol"><ShieldCheck size={18}/></div><div><strong>Data terhubung melalui akses owner</strong><p>Perubahan disimpan ke database dan tercatat pada audit log. Brand belum boleh dipakai berjualan tanpa kontrak aktif.</p></div><span className="preview-pill">MASTER DATA</span></div>
    {error&&<div className="module-alert"><AlertCircle size={17}/><span>{error}</span></div>}
    {notice&&<div className="module-success"><ShieldCheck size={17}/><span>{notice}</span></div>}
    <div className="brand-metrics"><article className="stat-card"><div className="stat-top">Total brand <span className="stat-icon sage"><BriefcaseBusiness size={17}/></span></div><strong className="stat-value">{loading?'—':brands.length}</strong><div className="stat-note">Terdaftar di master data</div></article><article className="stat-card"><div className="stat-top">Pemilik brand <span className="stat-icon blue"><Users size={17}/></span></div><strong className="stat-value">{loading?'—':owners.length}</strong><div className="stat-note">Identitas pemilik tercatat</div></article><article className="stat-card"><div className="stat-top">Kontrak aktif <span className="stat-icon sand"><FileBarChart size={17}/></span></div><strong className="stat-value">{loading?'—':activeContracts}</strong><div className="stat-note">Perlu kontrak sebelum operasional</div></article></div>
    <section className="panel brand-panel"><div className="brand-toolbar"><div className="brand-tabs"><button className={tab==='brands'?'selected':''} onClick={()=>{setTab('brands');setQuery('')}}>Brand <span>{brands.length}</span></button><button className={tab==='owners'?'selected':''} onClick={()=>{setTab('owners');setQuery('')}}>Pemilik <span>{owners.length}</span></button></div><div className="brand-actions"><label className="search-box"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari nama atau kode…"/></label><button className="primary-button" onClick={()=>openCreate(tab==='brands'?'brand':'owner')}><Plus size={16}/>{tab==='brands'?'Tambah brand':'Tambah pemilik'}</button></div></div>
      {loading?<div className="table-empty"><span className="loading-mark"/><strong>Memuat master data…</strong></div>:tab==='brands'?filteredBrands.length===0?<div className="table-empty"><div className="empty-mark"><BriefcaseBusiness size={22}/></div><strong>{query?'Brand tidak ditemukan':'Belum ada brand terdaftar'}</strong><span>{query?'Coba kata kunci lain.':'Tambahkan pemilik terlebih dahulu, lalu daftarkan brand dan prefix SKU.'}</span>{!query&&<button className="outline-button" onClick={()=>openCreate(owners.length?'brand':'owner')}><Plus size={15}/>{owners.length?'Tambah brand pertama':'Tambah pemilik pertama'}</button>}</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>BRAND</th><th>PEMILIK</th><th>PREFIX SKU</th><th>KONTRAK</th><th>STATUS</th></tr></thead><tbody>{filteredBrands.map(b=>{const contract=contracts.find(c=>c.brand_id===b.id&&c.status==='active');return <tr key={b.id}><td><strong>{b.name}</strong><small>{b.brand_code}</small></td><td>{ownerName(b.owner_id)}</td><td><code className="sku-prefix">{b.sku_prefix}</code></td><td>{contract?<span className="status-active">Aktif · {contract.contract_number}</span>:<span className="status-draft">Belum ada kontrak aktif</span>}<button type="button" className="text-button" onClick={()=>setContractBrand(b)}>Kelola kontrak</button></td><td><span className={b.is_active?'status-active':'status-draft'}>{b.is_active?'Aktif':'Nonaktif'}</span></td></tr>})}</tbody></table></div>:filteredOwners.length===0?<div className="table-empty"><div className="empty-mark"><Users size={22}/></div><strong>{query?'Pemilik tidak ditemukan':'Belum ada pemilik terdaftar'}</strong><span>Data pemilik dicatat terpisah agar satu pemilik dapat memiliki beberapa brand.</span><button className="outline-button" onClick={()=>openCreate('owner')}><Plus size={15}/>Tambah pemilik</button></div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>NAMA PEMILIK</th><th>KONTAK</th><th>JUMLAH BRAND</th><th>STATUS</th></tr></thead><tbody>{filteredOwners.map(o=><tr key={o.id}><td><strong>{o.full_name}</strong><small>{o.email||'Email belum diisi'}</small></td><td>{o.phone||'—'}</td><td>{brands.filter(b=>b.owner_id===o.id).length} brand</td><td><span className={o.is_active?'status-active':'status-draft'}>{o.is_active?'Aktif':'Nonaktif'}</span></td></tr>)}</tbody></table></div>}
      <div className="table-footnote">Menampilkan {tab==='brands'?filteredBrands.length:filteredOwners.length} dari {tab==='brands'?brands.length:owners.length} data · Hak akses owner</div>
    </section>
    {contractBrand&&<BrandContractsModal brand={contractBrand} orgId={orgId} contracts={contracts} onClose={()=>setContractBrand(null)} onChanged={load}/>}
    {showForm&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setShowForm(false)}}><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="brand-form-title"><div className="modal-heading"><div><span className="eyebrow">MASTER DATA / INPUT</span><h2 id="brand-form-title">{formKind==='brand'?'Daftarkan brand':'Daftarkan pemilik'}</h2></div><button className="icon-button" onClick={()=>setShowForm(false)} disabled={saving} aria-label="Tutup"><X size={18}/></button></div><form onSubmit={submit} className="data-form">{formKind==='owner'?<><label>Nama lengkap pemilik *<input required maxLength={120} value={ownerForm.full_name} onChange={e=>setOwnerForm({...ownerForm,full_name:e.target.value})} placeholder="Nama sesuai identitas / perjanjian"/></label><div className="form-two"><label>Nomor telepon<input maxLength={30} value={ownerForm.phone} onChange={e=>setOwnerForm({...ownerForm,phone:e.target.value})} placeholder="08…"/></label><label>Email<input type="email" maxLength={160} value={ownerForm.email} onChange={e=>setOwnerForm({...ownerForm,email:e.target.value})} placeholder="opsional"/></label></div></>:<><label>Pemilik brand *<select required value={brandForm.owner_id} onChange={e=>setBrandForm({...brandForm,owner_id:e.target.value})}><option value="">Pilih pemilik</option>{owners.filter(o=>o.is_active).map(o=><option key={o.id} value={o.id}>{o.full_name}</option>)}</select></label><div className="form-two"><label>Nama brand *<input required maxLength={120} value={brandForm.name} onChange={e=>setBrandForm({...brandForm,name:e.target.value})} placeholder="Nama brand"/></label><label>Kode brand *<input required maxLength={20} pattern="[A-Za-z0-9_-]{2,20}" value={brandForm.brand_code} onChange={e=>setBrandForm({...brandForm,brand_code:e.target.value.toUpperCase()})} placeholder="Contoh: NVR"/></label></div><div className="form-two"><label>Prefix SKU *<input required maxLength={8} pattern="[A-Za-z0-9]{1,8}" value={brandForm.sku_prefix} onChange={e=>setBrandForm({...brandForm,sku_prefix:e.target.value.toUpperCase()})} placeholder="Contoh: NVR"/><small>1–8 huruf/angka, unik per organisasi.</small></label><label>Nomor kontak<input maxLength={30} value={brandForm.contact_phone} onChange={e=>setBrandForm({...brandForm,contact_phone:e.target.value})} placeholder="Nomor brand"/></label></div><label>Email brand<input type="email" maxLength={160} value={brandForm.contact_email} onChange={e=>setBrandForm({...brandForm,contact_email:e.target.value})} placeholder="opsional"/></label><label>Deskripsi<textarea rows={3} maxLength={1000} value={brandForm.description} onChange={e=>setBrandForm({...brandForm,description:e.target.value})} placeholder="Catatan singkat tentang brand"/></label><div className="form-note"><ShieldCheck size={16}/><span>Persentase 85% brand / 15% toko, settlement bulanan, dan masa konsinyasi maksimal 30 hari ditetapkan di kontrak. Pendaftaran brand tidak otomatis mengaktifkan penjualan.</span></div></>}{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setShowForm(false)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving|| (formKind==='brand'&&owners.filter(o=>o.is_active).length===0)}><Save size={15}/>{saving?'Menyimpan…':'Simpan data'}</button></div></form></section></div>}
  </>;
}


type ProductRow = { id:string; brand_id:string; product_name:string; category:string|null; description:string|null; is_active:boolean; created_at:string };
type VariantRow = { id:string; product_id:string; sku:string; barcode:string|null; variant_name:string; size:string|null; color:string|null; is_active:boolean };
type PriceRow = { id:string; variant_id:string; selling_price:number|string; effective_from:string; effective_until:string|null; change_reason?:string|null };
type AuditRow = { id:number; table_name:string; action:string; record_key:string|null; created_at:string };
type ProductDraftVariant = { key:string; variant_name:string; size:string; color:string; barcode:string; selling_price:string };

function ProductManagement() {
  const [products,setProducts] = useState<ProductRow[]>([]);
  const [variants,setVariants] = useState<VariantRow[]>([]);
  const [prices,setPrices] = useState<PriceRow[]>([]);
  const [brands,setBrands] = useState<BrandRow[]>([]);
  const [loading,setLoading] = useState(true);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [query,setQuery] = useState('');
  const [brandFilter,setBrandFilter] = useState('all');
  const [categoryFilter,setCategoryFilter] = useState('all');
  const [statusFilter,setStatusFilter] = useState<'all'|'active'|'inactive'>('all');
  const [showForm,setShowForm] = useState(false);
  const [priceTarget,setPriceTarget] = useState<VariantRow|null>(null);
  const [detailProduct,setDetailProduct] = useState<ProductRow|null>(null);
  const [editTarget,setEditTarget] = useState<ProductRow|null>(null);
  const [appendTarget,setAppendTarget] = useState<ProductRow|null>(null);
  const [editForm,setEditForm] = useState({product_name:'',category:'',description:'',is_active:true});
  const [detailAudit,setDetailAudit] = useState<AuditRow[]>([]);
  const [priceForm,setPriceForm] = useState({selling_price:'',effective_from:'',reason:''});
  const [productForm,setProductForm] = useState({brand_id:'',product_name:'',category:'',description:''});
  const [draftVariants,setDraftVariants] = useState<ProductDraftVariant[]>([{key:'v1',variant_name:'',size:'',color:'',barcode:'',selling_price:''}]);

  async function load() {
    if (!supabase) { setLoading(false); setError('Supabase belum dikonfigurasi.'); return; }
    setLoading(true); setError('');
    try {
      const [b,p,v,pr] = await Promise.all([
        fetchAllPagesResult<any>(supabase.from('brands').select('id,owner_id,brand_code,name,sku_prefix,description,contact_phone,contact_email,is_active').order('name').order('id')),
        fetchAllPagesResult<any>(supabase.from('products').select('id,brand_id,product_name,category,description,is_active,created_at').order('created_at',{ascending:false}).order('id')),
        fetchAllPagesResult<any>(supabase.from('product_variants').select('id,product_id,sku,barcode,variant_name,size,color,is_active').order('sku').order('id')),
        fetchAllPagesResult<any>(supabase.from('product_prices').select('id,variant_id,selling_price,effective_from,effective_until,change_reason').order('effective_from',{ascending:false}).order('id')),
      ]);
      if (b.error) throw b.error; if (p.error) throw p.error; if (v.error) throw v.error; if (pr.error) throw pr.error;
      setBrands((b.data||[]) as BrandRow[]); setProducts((p.data||[]) as ProductRow[]);
      setVariants((v.data||[]) as VariantRow[]); setPrices((pr.data||[]) as PriceRow[]);
    } catch(e) { setError(e instanceof Error ? e.message : 'Katalog belum dapat dimuat.'); }
    finally { setLoading(false); }
  }
  useEffect(()=>{ void load(); },[]);

  function openCreate() {
    setError(''); setNotice('');
    setProductForm({brand_id:brands.find(b=>b.is_active)?.id||'',product_name:'',category:'',description:''});
    setDraftVariants([{key:'v1',variant_name:'',size:'',color:'',barcode:'',selling_price:''}]);
    setShowForm(true);
  }
  function openEditProduct(product:ProductRow) {
    setError(''); setNotice(''); setEditTarget(product);
    setEditForm({product_name:product.product_name,category:product.category||'',description:product.description||'',is_active:product.is_active});
  }
  function openAppendVariants(product:ProductRow) {
    setError(''); setNotice(''); setAppendTarget(product);
    setDraftVariants([{key:'append-1',variant_name:'',size:'',color:'',barcode:'',selling_price:''}]);
  }
  async function submitProductEdit(event:FormEvent) {
    event.preventDefault(); if (!supabase||!editTarget) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const {error:e}=await supabase.rpc('update_product_master',{p_product_id:editTarget.id,p_product_name:editForm.product_name.trim(),p_category:editForm.category.trim()||null,p_description:editForm.description.trim()||null,p_is_active:editForm.is_active});
      if (e) throw e;
      setEditTarget(null); setNotice('Data produk berhasil diperbarui. Identitas SKU dan riwayat harga tidak berubah.'); await load();
    } catch(e) { setError(e instanceof Error?e.message:'Perubahan produk gagal disimpan.'); }
    finally { setSaving(false); }
  }
  async function submitAppendVariants(event:FormEvent) {
    event.preventDefault(); if (!supabase||!appendTarget) return;
    if (draftVariants.some(v=>!v.variant_name.trim()||!v.selling_price.trim())) { setError('Nama varian dan harga wajib diisi untuk setiap baris.'); return; }
    if (draftVariants.some(v=>!/^[0-9]+(\.[0-9]{1,2})?$/.test(v.selling_price)||Number(v.selling_price)<=0)) { setError('Harga harus berupa angka positif dengan maksimal dua desimal.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const {data,error:e}=await supabase.rpc('append_product_variants',{p_product_id:appendTarget.id,p_variants:draftVariants.map(v=>({variant_name:v.variant_name.trim(),size:v.size.trim()||null,color:v.color.trim()||null,barcode:v.barcode.trim()||null,selling_price:v.selling_price.trim()}))});
      if (e) throw e;
      setAppendTarget(null); setNotice(`${Number(data)||draftVariants.length} varian baru berhasil ditambahkan. SKU sebelumnya tetap permanen.`); await load();
    } catch(e) { setError(e instanceof Error?e.message:'Penambahan varian gagal. Tidak boleh ada data parsial.'); }
    finally { setSaving(false); }
  }
  async function toggleVariantActive(variant:VariantRow) {
    if (!supabase) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const {error:e}=await supabase.rpc('update_product_variant_details',{p_variant_id:variant.id,p_variant_name:variant.variant_name,p_size:variant.size,p_color:variant.color,p_barcode:variant.barcode,p_is_active:!variant.is_active});
      if (e) throw e;
      setNotice(variant.is_active?'Varian dinonaktifkan. SKU tetap tercatat dan tidak dapat digunakan ulang.':'Varian diaktifkan kembali.');
      await load();
    } catch(e) { setError(e instanceof Error?e.message:'Status varian gagal diperbarui.'); }
    finally { setSaving(false); }
  }
  function addVariant() {
    setDraftVariants(current=>[...current,{key:`v${Date.now()}-${current.length}`,variant_name:'',size:'',color:'',barcode:'',selling_price:''}]);
  }
  function updateVariant(key:string,field:keyof Omit<ProductDraftVariant,'key'>,value:string) {
    setDraftVariants(current=>current.map(v=>v.key===key?{...v,[field]:value}:v));
  }
  async function submitProduct(event:FormEvent) {
    event.preventDefault(); if (!supabase) return;
    if (!productForm.brand_id) { setError('Pilih brand aktif terlebih dahulu.'); return; }
    if (draftVariants.some(v=>!v.variant_name.trim()||!v.selling_price.trim())) { setError('Nama varian dan harga wajib diisi untuk setiap baris.'); return; }
    if (draftVariants.some(v=>!/^\d+(\.\d{1,2})?$/.test(v.selling_price)||Number(v.selling_price)<=0)) { setError('Harga harus berupa angka positif dengan maksimal dua desimal.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const {data,error:e}=await supabase.rpc('create_product_with_variants',{p_payload:{
        brand_id:productForm.brand_id, product_name:productForm.product_name.trim(),
        category:productForm.category.trim()||null, description:productForm.description.trim()||null,
        variants:draftVariants.map(v=>({variant_name:v.variant_name.trim(),size:v.size.trim()||null,color:v.color.trim()||null,barcode:v.barcode.trim()||null,selling_price:v.selling_price.trim()}))
      }});
      if (e) throw e;
      if (!data) throw new Error('Database tidak mengembalikan identitas produk.');
      setShowForm(false); setNotice('Produk dan seluruh varian berhasil dibuat dalam satu transaksi database. SKU diterbitkan permanen.');
      await load();
    } catch(e) { setError(e instanceof Error ? e.message : 'Pembuatan produk gagal. Tidak ada data parsial yang boleh tersimpan.'); }
    finally { setSaving(false); }
  }

  async function openProductDetails(product:ProductRow) {
    setDetailProduct(product); setDetailAudit([]); setError('');
    if (!supabase) return;
    const variantIds=variants.filter(v=>v.product_id===product.id).map(v=>v.id);
    const ids=[product.id,...variantIds,...prices.filter(p=>variantIds.includes(p.variant_id)).map(p=>p.id)];
    const {data,error:e}=await supabase.from('audit_logs').select('id,table_name,action,record_key,created_at').in('record_key',ids).order('created_at',{ascending:false}).limit(100);
    if (e) { setError('Riwayat audit belum dapat dimuat.'); return; }
    setDetailAudit((data||[]) as AuditRow[]);
  }

  function openPriceEditor(variant:VariantRow) {
    setError(''); setNotice(''); setPriceTarget(variant);
    setPriceForm({selling_price:'',effective_from:toLocalDateTimeInput(new Date(Date.now()+60000)),reason:''});
  }
  async function submitPrice(event:FormEvent) {
    event.preventDefault(); if (!supabase||!priceTarget) return;
    const amount=Number(priceForm.selling_price);
    if (!Number.isFinite(amount)||amount<=0) { setError('Masukkan harga positif yang valid.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const effective=new Date(priceForm.effective_from);
      if (Number.isNaN(effective.getTime())) throw new Error('Waktu berlaku harga tidak valid.');
      const {error:e}=await supabase.rpc('add_variant_price',{p_variant_id:priceTarget.id,p_selling_price:priceForm.selling_price,p_effective_from:effective.toISOString(),p_change_reason:priceForm.reason.trim()||null});
      if (e) throw e;
      setPriceTarget(null); setNotice('Harga baru berhasil dicatat. Riwayat harga sebelumnya tetap tersimpan.'); await load();
    } catch(e) { setError(e instanceof Error?e.message:'Perubahan harga gagal disimpan.'); }
    finally { setSaving(false); }
  }
  const activePrice=(variantId:string)=>prices.find(p=>p.variant_id===variantId&&new Date(p.effective_from).getTime()<=Date.now());
  const brandName=(id:string)=>brands.find(b=>b.id===id)?.name||'Brand';
  const visible=products.filter(p=>{
    if (brandFilter!=='all'&&p.brand_id!==brandFilter) return false;
    if (categoryFilter!=='all'&&(p.category||'Tanpa kategori')!==categoryFilter) return false;
    if (statusFilter==='active'&&!p.is_active) return false;
    if (statusFilter==='inactive'&&p.is_active) return false;
    const child=variants.filter(v=>v.product_id===p.id);
    const haystack=[p.product_name,p.category||'',brandName(p.brand_id),...child.flatMap(v=>[v.sku,v.barcode||'',v.variant_name,v.size||'',v.color||''])].join(' ').toLowerCase();
    return haystack.includes(query.toLowerCase());
  });
  const activeVariants=variants.filter(v=>v.is_active).length;
  return <>
    <section className="welcome-row"><div><span className="eyebrow">MASTER DATA / CATALOGUE</span><h1>Produk & <em>SKU.</em></h1><p>Katalog produk, varian, identitas SKU permanen, dan harga aktif.</p></div><button className="outline-button" onClick={()=>void load()}><RefreshCw size={15}/> Segarkan data</button></section>
    <div className="preview-banner"><div className="preview-symbol"><ShieldCheck size={18}/></div><div><strong>SKU diterbitkan oleh transaksi database</strong><p>Nomor artikel dan seluruh varian dibuat atomik di server. SKU yang sudah terbit tidak dapat diganti atau digunakan kembali.</p></div><span className="preview-pill">PHASE 2</span></div>
    {error&&<div className="module-alert"><AlertCircle size={17}/><span>{error}</span></div>}{notice&&<div className="module-success"><ShieldCheck size={17}/><span>{notice}</span></div>}
    <div className="brand-metrics"><article className="stat-card"><div className="stat-top">Artikel produk <span className="stat-icon sage"><Package size={17}/></span></div><strong className="stat-value">{loading?'—':products.length}</strong><div className="stat-note">Master produk tersimpan</div></article><article className="stat-card"><div className="stat-top">Varian aktif <span className="stat-icon blue"><Boxes size={17}/></span></div><strong className="stat-value">{loading?'—':activeVariants}</strong><div className="stat-note">SKU telah diterbitkan</div></article><article className="stat-card"><div className="stat-top">Brand aktif <span className="stat-icon sand"><BriefcaseBusiness size={17}/></span></div><strong className="stat-value">{loading?'—':brands.filter(b=>b.is_active).length}</strong><div className="stat-note">Tersedia untuk katalog</div></article></div>
    <section className="panel brand-panel"><div className="brand-toolbar"><div className="brand-tabs"><strong className="catalog-heading">Katalog produk <span>{visible.length}</span></strong></div><div className="brand-actions"><label className="search-box"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari produk, SKU, barcode…"/></label><select className="catalog-filter" value={brandFilter} onChange={e=>setBrandFilter(e.target.value)}><option value="all">Semua brand</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><select className="catalog-filter" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="all">Semua kategori</option>{[...new Set(products.map(p=>p.category||'Tanpa kategori'))].sort().map(c=><option key={c} value={c}>{c}</option>)}</select><select className="catalog-filter" value={statusFilter} onChange={e=>setStatusFilter(e.target.value as 'all'|'active'|'inactive')}><option value="all">Semua status</option><option value="active">Aktif</option><option value="inactive">Nonaktif</option></select><button className="primary-button" onClick={openCreate} disabled={!brands.some(b=>b.is_active)}><Plus size={16}/>Tambah produk</button></div></div>
      {loading?<div className="table-empty"><span className="loading-mark"/><strong>Memuat katalog…</strong></div>:visible.length===0?<div className="table-empty"><div className="empty-mark"><Package size={22}/></div><strong>{query?'Produk tidak ditemukan':'Belum ada produk'}</strong><span>{brands.some(b=>b.is_active)?'Tambahkan produk dan beberapa varian sekaligus.':'Daftarkan brand aktif terlebih dahulu sebelum membuat produk.'}</span>{brands.some(b=>b.is_active)&&<button className="outline-button" onClick={openCreate}><Plus size={15}/>Tambah produk pertama</button>}</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>PRODUK</th><th>BRAND</th><th>VARIAN / SKU</th><th>HARGA AKTIF</th><th>STATUS</th></tr></thead><tbody>{visible.map(p=>{const rows=variants.filter(v=>v.product_id===p.id);return <tr key={p.id}><td><strong>{p.product_name}</strong><small>{p.category||'Tanpa kategori'}</small><button type="button" className="text-button price-edit-button" onClick={()=>void openProductDetails(p)}>Detail & riwayat</button></td><td>{brandName(p.brand_id)}</td><td><div className="sku-list">{rows.map(v=><span key={v.id}><strong>{v.variant_name}</strong><code>{v.sku}</code>{v.barcode&&<small>Barcode: {v.barcode}</small>}</span>)}</div></td><td><div className="sku-list">{rows.map(v=>{const price=activePrice(v.id);return <span key={v.id}><strong>{price?formatRupiah(Number(price.selling_price)):'—'}</strong><small>{v.variant_name}</small><button type="button" className="text-button price-edit-button" onClick={()=>openPriceEditor(v)}>Ubah harga</button></span>})}</div></td><td><span className={p.is_active?'status-active':'status-draft'}>{p.is_active?'Aktif':'Nonaktif'}</span></td></tr>})}</tbody></table></div>}
      <div className="table-footnote">Menampilkan {visible.length} dari {products.length} produk · Pencarian mencakup nama, brand, kategori, varian, SKU, dan barcode.</div>
    </section>
    {detailProduct&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setDetailProduct(null)}}><section className="form-modal product-modal" role="dialog" aria-modal="true" aria-labelledby="product-detail-title"><div className="modal-heading"><div><span className="eyebrow">PRODUCT / VARIANT DETAIL</span><h2 id="product-detail-title">{detailProduct.product_name}</h2><p className="price-target-sku">{brandName(detailProduct.brand_id)} · {detailProduct.category||'Tanpa kategori'}</p></div><button className="icon-button" onClick={()=>setDetailProduct(null)} aria-label="Tutup"><X size={18}/></button></div><div className="product-detail-content"><div className="detail-action-row"><button type="button" className="outline-button" onClick={()=>openEditProduct(detailProduct)}>Edit informasi produk</button><button type="button" className="outline-button" onClick={()=>openAppendVariants(detailProduct)} disabled={!detailProduct.is_active}>Tambah varian</button></div><h3>Daftar varian & riwayat harga</h3>{variants.filter(v=>v.product_id===detailProduct.id).map(v=><article className="detail-variant" key={v.id}><div><strong>{v.variant_name}</strong><code>{v.sku}</code><small>{[v.size,v.color].filter(Boolean).join(' · ')||'Tanpa ukuran/warna'}{v.barcode?` · Barcode ${v.barcode}`:''} · {v.is_active?'Aktif':'Nonaktif'}</small><button type="button" className="text-button price-edit-button" disabled={saving} onClick={()=>void toggleVariantActive(v)}>{v.is_active?'Nonaktifkan varian':'Aktifkan varian'}</button></div><div className="detail-price-history">{prices.filter(p=>p.variant_id===v.id).map(p=><span key={p.id}><strong>{formatRupiah(Number(p.selling_price))}</strong><small>{new Date(p.effective_from).toLocaleString('id-ID')} · {p.change_reason||'Perubahan harga'}</small></span>)}</div></article>)}<h3>Riwayat perubahan master data</h3>{detailAudit.length?detailAudit.map(a=><div className="audit-history-row" key={a.id}><strong>{a.action}</strong><span>{a.table_name}</span><small>{new Date(a.created_at).toLocaleString('id-ID')}</small></div>):<p className="detail-empty">Belum ada catatan audit untuk produk ini atau audit log belum tersedia.</p>}</div><div className="modal-actions"><button type="button" className="primary-button" onClick={()=>setDetailProduct(null)}>Tutup detail</button></div></section></div>}
    {editTarget&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setEditTarget(null)}}><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="edit-product-title"><div className="modal-heading"><div><span className="eyebrow">PRODUCT / MASTER DATA</span><h2 id="edit-product-title">Edit produk</h2><p className="price-target-sku">SKU dan riwayat harga tidak dapat diubah dari form ini.</p></div><button className="icon-button" onClick={()=>setEditTarget(null)} disabled={saving} aria-label="Tutup"><X size={18}/></button></div><form className="data-form" onSubmit={submitProductEdit}><label>Nama produk *<input required maxLength={160} value={editForm.product_name} onChange={e=>setEditForm({...editForm,product_name:e.target.value})}/></label><label>Kategori<input maxLength={100} value={editForm.category} onChange={e=>setEditForm({...editForm,category:e.target.value})}/></label><label>Deskripsi<textarea rows={3} maxLength={1000} value={editForm.description} onChange={e=>setEditForm({...editForm,description:e.target.value})}/></label><label className="checkbox-label"><input type="checkbox" checked={editForm.is_active} onChange={e=>setEditForm({...editForm,is_active:e.target.checked})}/> Produk aktif</label>{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setEditTarget(null)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving}><Save size={15}/>{saving?'Menyimpan…':'Simpan perubahan'}</button></div></form></section></div>}
    {appendTarget&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setAppendTarget(null)}}><section className="form-modal product-modal" role="dialog" aria-modal="true" aria-labelledby="append-variant-title"><div className="modal-heading"><div><span className="eyebrow">PRODUCT / APPEND VARIANTS</span><h2 id="append-variant-title">Tambah varian</h2><p className="price-target-sku">{appendTarget.product_name} · SKU baru mengikuti prefix dan artikel yang sudah diterbitkan.</p></div><button className="icon-button" onClick={()=>setAppendTarget(null)} disabled={saving} aria-label="Tutup"><X size={18}/></button></div><form onSubmit={submitAppendVariants} className="data-form"><div className="variant-editor-head"><strong>Varian tambahan</strong><button type="button" className="outline-button" onClick={addVariant}><Plus size={14}/>Tambah baris</button></div>{draftVariants.map((v,i)=><div className="variant-draft" key={v.key}><div className="variant-draft-title"><strong>Varian {i+1}</strong>{draftVariants.length>1&&<button type="button" className="text-button danger-text" onClick={()=>setDraftVariants(current=>current.filter(item=>item.key!==v.key))}>Hapus</button>}</div><label>Nama varian *<input required maxLength={120} value={v.variant_name} onChange={e=>updateVariant(v.key,'variant_name',e.target.value)}/></label><div className="form-two"><label>Ukuran<input maxLength={40} value={v.size} onChange={e=>updateVariant(v.key,'size',e.target.value)}/></label><label>Warna<input maxLength={60} value={v.color} onChange={e=>updateVariant(v.key,'color',e.target.value)}/></label></div><div className="form-two"><label>Barcode (opsional)<input maxLength={64} value={v.barcode} onChange={e=>updateVariant(v.key,'barcode',e.target.value)}/></label><label>Harga jual (Rp) *<input required inputMode="decimal" value={v.selling_price} onChange={e=>updateVariant(v.key,'selling_price',e.target.value)}/></label></div></div>)}{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setAppendTarget(null)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving}><Save size={15}/>{saving?'Menerbitkan SKU…':'Terbitkan varian'}</button></div></form></section></div>}
    {priceTarget&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setPriceTarget(null)}}><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="price-form-title"><div className="modal-heading"><div><span className="eyebrow">PRICE MANAGEMENT / APPEND ONLY</span><h2 id="price-form-title">Perbarui harga</h2><p className="price-target-sku">{priceTarget.sku}</p></div><button className="icon-button" onClick={()=>setPriceTarget(null)} disabled={saving} aria-label="Tutup"><X size={18}/></button></div><form onSubmit={submitPrice} className="data-form"><label>Harga jual baru (Rp) *<input required inputMode="decimal" value={priceForm.selling_price} onChange={e=>setPriceForm({...priceForm,selling_price:e.target.value})} placeholder="150000"/></label><label>Berlaku mulai *<input required type="datetime-local" value={priceForm.effective_from} onChange={e=>setPriceForm({...priceForm,effective_from:e.target.value})}/></label><label>Alasan perubahan<input maxLength={300} value={priceForm.reason} onChange={e=>setPriceForm({...priceForm,reason:e.target.value})} placeholder="Contoh: penyesuaian harga brand"/></label><div className="form-note"><ShieldCheck size={16}/><span>Perubahan akan menambahkan catatan harga baru. Harga historis tidak akan ditimpa atau dihapus, dan tanggal berlaku harus lebih baru dari catatan sebelumnya.</span></div>{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setPriceTarget(null)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving}><Save size={15}/>{saving?'Menyimpan…':'Simpan harga baru'}</button></div></form></section></div>}
    {showForm&&<div className="modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)setShowForm(false)}}><section className="form-modal product-modal" role="dialog" aria-modal="true" aria-labelledby="product-form-title"><div className="modal-heading"><div><span className="eyebrow">MASTER DATA / NEW ARTICLE</span><h2 id="product-form-title">Tambah produk</h2></div><button className="icon-button" onClick={()=>setShowForm(false)} disabled={saving} aria-label="Tutup"><X size={18}/></button></div><form onSubmit={submitProduct} className="data-form"><label>Brand *<select required value={productForm.brand_id} onChange={e=>setProductForm({...productForm,brand_id:e.target.value})}><option value="">Pilih brand</option>{brands.filter(b=>b.is_active).map(b=><option key={b.id} value={b.id}>{b.name} · {b.sku_prefix}</option>)}</select></label><label>Nama produk *<input required maxLength={160} value={productForm.product_name} onChange={e=>setProductForm({...productForm,product_name:e.target.value})} placeholder="Nama artikel produk"/></label><div className="form-two"><label>Kategori<input maxLength={100} value={productForm.category} onChange={e=>setProductForm({...productForm,category:e.target.value})} placeholder="Contoh: Apparel"/></label><label>Deskripsi<input maxLength={1000} value={productForm.description} onChange={e=>setProductForm({...productForm,description:e.target.value})} placeholder="Deskripsi opsional"/></label></div><div className="form-note"><ShieldCheck size={16}/><span>SKU dibuat otomatis dengan format PREFIX-ARTIKEL-VARIAN. Nomor yang pernah diterbitkan tidak akan digunakan ulang.</span></div><div className="variant-editor-head"><strong>Varian produk</strong><button type="button" className="outline-button" onClick={addVariant}><Plus size={14}/>Tambah varian</button></div>{draftVariants.map((v,i)=><div className="variant-draft" key={v.key}><div className="variant-draft-title"><strong>Varian {i+1}</strong>{draftVariants.length>1&&<button type="button" className="text-button danger-text" onClick={()=>setDraftVariants(current=>current.filter(item=>item.key!==v.key))}>Hapus</button>}</div><label>Nama varian *<input required maxLength={120} value={v.variant_name} onChange={e=>updateVariant(v.key,'variant_name',e.target.value)} placeholder="Contoh: Basic / Oversize"/></label><div className="form-two"><label>Ukuran<input maxLength={40} value={v.size} onChange={e=>updateVariant(v.key,'size',e.target.value)} placeholder="S / M / L"/></label><label>Warna<input maxLength={60} value={v.color} onChange={e=>updateVariant(v.key,'color',e.target.value)} placeholder="Hitam"/></label></div><div className="form-two"><label>Barcode (opsional)<input maxLength={64} value={v.barcode} onChange={e=>updateVariant(v.key,'barcode',e.target.value)} placeholder="Input barcode manual"/></label><label>Harga jual (Rp) *<input required inputMode="decimal" value={v.selling_price} onChange={e=>updateVariant(v.key,'selling_price',e.target.value)} placeholder="150000"/></label></div></div>)}{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setShowForm(false)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving||!brands.some(b=>b.is_active)}><Save size={15}/>{saving?'Menerbitkan SKU…':'Simpan produk & SKU'}</button></div></form></section></div>}
  </>;
}

function toLocalDateTimeInput(date:Date) {
  const pad=(value:number)=>String(value).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatRupiah(value:number) {
  return new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(value);
}

function AccessDenied() {
  async function signOut() { if (supabase) { const { error } = await supabase.auth.signOut({ scope: 'local' }); if (error) console.error('Local sign-out failed:', error); } }
  return <main className="login-shell"><section className="login-panel"><div className="login-panel-inner"><span className="eyebrow">AKSES WORKSPACE</span><h2 style={{fontFamily:'Manrope',letterSpacing:'-.05em'}}>Akses belum diberikan.</h2><p style={{color:'var(--muted)',fontSize:13,lineHeight:1.7}}>Akun ini belum memiliki peran aktif yang diizinkan untuk Management System. Minta owner menetapkan peran dan status akun melalui proses administrasi yang aman.</p><button className="primary-button full" onClick={signOut}>Keluar</button></div></section></main>;
}

function AccessUnavailable({ message, onRetry, checking }: { message: string; onRetry: () => void; checking: boolean }) {
  return <main className="login-shell"><section className="login-panel"><div className="login-panel-inner"><span className="eyebrow">KONEKSI DATABASE</span><h2 style={{fontFamily:'Manrope',letterSpacing:'-.05em'}}>Akses sedang tertunda.</h2><p style={{color:'var(--muted)',fontSize:13,lineHeight:1.7}}>Sesi login tersedia, tetapi BCM belum dapat memverifikasi peran akun melalui database. Data tidak akan dibuka dengan hak akses sementara.</p><div className="setup-notice" role="alert"><AlertCircle size={20}/><div><strong>Verifikasi belum berhasil</strong><p>{message}</p></div></div><button className="primary-button full" onClick={onRetry} disabled={checking}>{checking?'Memeriksa…':'Coba verifikasi lagi'}</button><button className="text-button" onClick={()=>void (supabase?.auth.signOut({ scope: 'local' }))}>Keluar dari akun</button></div></section></main>;
}

export default function App() {
  const [session, setSession] = useState<Session|null>(null);
  const [loading, setLoading] = useState(true);
  const [authMessage, setAuthMessage] = useState('');
  const [authCheckVersion, setAuthCheckVersion] = useState(0);
  const [access, setAccess] = useState<'checking'|'owner'|'admin'|'supervisor'|'cashier'|'staff'|'denied'|'unavailable'>('checking');
  const [accessError, setAccessError] = useState('');
  const [accessCheckVersion, setAccessCheckVersion] = useState(0);

  useEffect(()=>{
    if (!supabase) { setAuthMessage('Variabel VITE_SUPABASE_URL atau VITE_SUPABASE_ANON_KEY belum tersedia pada build aplikasi.'); setLoading(false); return; }
    let alive = true;
    setLoading(true);
    setAuthMessage('');
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event,next)=>{
      if (!alive) return;
      setSession(next);
      setAuthMessage('');
      setLoading(false);
    });
    withTimeout(supabase.auth.getSession(), AUTH_REQUEST_TIMEOUT_MS, 'Pemeriksaan sesi Supabase')
      .then(({data,error})=>{
        if (error) throw error;
        if (!alive) return;
        setSession(data.session);
        setAuthMessage('');
      })
      .catch(error=>{
        if (!alive) return;
        setSession(null);
        setAuthMessage(readableAuthError(error));
      })
      .finally(()=>{ if (alive) setLoading(false); });
    return ()=>{ alive=false; subscription.unsubscribe(); };
  },[authCheckVersion]);

  useEffect(()=>{
    let alive = true;
    async function verifyOwner() {
      if (!session || !supabase) { if (alive) { setAccess('checking'); setAccessError(''); } return; }
      setAccess('checking'); setAccessError('');
      try {
        const {data,error} = await withTimeout(
          supabase.from('user_profiles').select('role,is_active').eq('user_id',session.user.id).maybeSingle(),
          AUTH_REQUEST_TIMEOUT_MS,
          'Verifikasi peran akun',
        );
        if (error) throw error;
        if (!alive) return;
        const profileRole=data?.role;
        const allowedRole=profileRole==='owner'||profileRole==='admin'||profileRole==='supervisor'||profileRole==='cashier'||profileRole==='staff'?profileRole:null;
        setAccess(data?.is_active === true && allowedRole ? allowedRole : 'denied');
      } catch(error) {
        if (!alive) return;
        setAccessError(readableProfileError(error));
        setAccess('unavailable');
      }
    }
    void verifyOwner();
    return ()=>{alive=false};
  },[session,accessCheckVersion]);

  if (loading) return <div className="boot-screen"><span className="brand-mark">BCM</span><span>Memeriksa sesi dan koneksi aman…</span></div>;
  if (!session) return <LoginScreen serviceMessage={authMessage} onRetry={()=>setAuthCheckVersion(v=>v+1)} checking={loading}/>;
  if (access==='checking') return <div className="boot-screen"><span className="brand-mark">BCM</span><span>Memverifikasi peran dan akses workspace…</span></div>;
  if (access==='unavailable') return <AccessUnavailable message={accessError} onRetry={()=>setAccessCheckVersion(v=>v+1)} checking={false}/>;
  if (access==='denied') return <AccessDenied/>;
  return <AppShell session={session} role={access}/>;
}
