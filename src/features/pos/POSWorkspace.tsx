import { Barcode, Monitor, ShieldCheck } from 'lucide-react';
import { SalesWorkspace } from '../sales/SalesWorkspace';

/** DEPRECATED LEGACY WORKSPACE: no longer routed from BCM Management. The active cashier UI is the separately deployed BCM POS application. Kept temporarily for source-history/transition audit. All authoritative transaction writes remain
 * inside the existing server-backed sales engine. Local offline intents are
 * explicitly uncommitted until the same server RPC accepts them.
 */
export function POSWorkspace() {
  return <div className="pos-workspace" data-testid="separate-pos-workspace">
    <section className="welcome-row">
      <div>
        <span className="eyebrow">POINT OF SALE / CASHIER TERMINAL</span>
        <h1>POS <em>Kasir.</em></h1>
        <p>Terminal transaksi terpisah dari ruang administrasi penjualan. Setiap transaksi wajib terikat ke sesi kasir aktif.</p>
      </div>
      <span className="preview-pill"><Monitor size={13}/> POS MODE</span>
    </section>
    <div className="preview-banner">
      <div className="preview-symbol"><Barcode size={18}/></div>
      <div><strong>Checkout tervalidasi server</strong><p>Harga, stok, alokasi 85/15, diskon berizin, pembayaran, dan finalisasi tetap diproses oleh sales engine yang sama. Antrean offline hanya menyimpan instruksi draft; tidak mengurangi stok, menerima pembayaran, atau membuat jurnal sebelum server memvalidasinya.</p></div>
      <span className="preview-pill"><ShieldCheck size={13}/> CONTROLLED</span>
    </div>
    <SalesWorkspace role="cashier" />
    <p className="form-hint pos-limit-note">Mode antrean offline memerlukan penyimpanan browser aktif. Antrean tersimpan lokal per perangkat/origin dan dapat hilang jika data situs dihapus; gunakan Ekspor Cadangan secara berkala. Sinkronisasi memerlukan sesi kasir yang masih sah; konflik harus diselesaikan secara manual.</p>
  </div>;
}
