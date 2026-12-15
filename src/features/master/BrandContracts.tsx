import { useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Save, ShieldCheck, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { localDateString } from '../../lib/format';

export type BrandContractRow = {
  id: string;
  brand_id: string;
  contract_number: string;
  starts_on: string;
  ends_on: string | null;
  status: string;
  settlement_frequency: string;
};

type Props = {
  brand: { id: string; name: string };
  orgId: string;
  contracts: BrandContractRow[];
  onClose: () => void;
  onChanged: () => Promise<void>;
};

const statusLabel: Record<string, string> = {
  draft: 'Draf', active: 'Aktif', expired: 'Berakhir', terminated: 'Dihentikan',
};

/**
 * Owner-only consignment contract management. Without an active contract a brand
 * has no sellable price (view variant_active_prices) and the sales engine rejects
 * its lines, so this screen is a prerequisite of the whole sales chain.
 * The 85/15 split, monthly settlement and 30-day consignment term are fixed by
 * database CHECK constraints and are intentionally not editable here.
 * Authorization stays in RLS (owner-only); overlap protection stays in a trigger.
 */
export function BrandContractsModal({ brand, orgId, contracts, onClose, onChanged }: Props) {
  const [contractNumber, setContractNumber] = useState('');
  const [startsOn, setStartsOn] = useState(localDateString());
  const [endsOn, setEndsOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const rows = contracts.filter(c => c.brand_id === brand.id);

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); setNotice(success); await onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Operasi kontrak gagal. Periksa data dan hak akses owner.'); }
    finally { setBusy(false); }
  }

  async function createDraft(event: FormEvent) {
    event.preventDefault();
    const client = supabase;
    if (!client || !orgId) return;
    const number = contractNumber.trim();
    if (number.length < 3) { setError('Nomor kontrak minimal 3 karakter.'); return; }
    if (endsOn && endsOn < startsOn) { setError('Tanggal berakhir tidak boleh sebelum tanggal mulai.'); return; }
    await run(async () => {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError || !userData.user) throw new Error('Sesi pengguna tidak valid. Silakan masuk kembali.');
      const { error: insertError } = await client.from('brand_contracts').insert({
        organization_id: orgId, brand_id: brand.id, contract_number: number,
        starts_on: startsOn, ends_on: endsOn || null, status: 'draft', created_by: userData.user.id,
      });
      if (insertError) throw insertError;
      setContractNumber(''); setEndsOn('');
    }, 'Kontrak draf tersimpan. Aktifkan hanya setelah dokumen kontrak ditandatangani kedua pihak.');
  }

  async function changeStatus(contract: BrandContractRow, from: 'draft' | 'active', to: 'active' | 'terminated') {
    const client = supabase;
    if (!client) return;
    const prompt = to === 'active'
      ? `Aktifkan kontrak ${contract.contract_number}? Pastikan dokumen kontrak sudah ditandatangani. Brand baru dapat berjualan setelah kontrak aktif.`
      : `Hentikan kontrak ${contract.contract_number}? Brand tidak dapat berjualan lagi dan harganya tidak akan tampil di kasir.`;
    if (!window.confirm(prompt)) return;
    await run(async () => {
      const { data, error: updateError } = await client.from('brand_contracts')
        .update({ status: to }).eq('id', contract.id).eq('status', from).select('id');
      if (updateError) throw updateError;
      if (!data || data.length === 0) throw new Error('Status kontrak sudah berubah. Muat ulang data lalu coba lagi.');
    }, to === 'active' ? 'Kontrak diaktifkan.' : 'Kontrak dihentikan.');
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section className="form-modal product-modal" role="dialog" aria-modal="true" aria-labelledby="contract-title">
      <div className="modal-heading"><div><span className="eyebrow">KONTRAK KONSINYASI</span><h2 id="contract-title">{brand.name}</h2></div>
        <button className="icon-button" onClick={onClose} disabled={busy} aria-label="Tutup"><X size={18}/></button></div>
      <div className="product-detail-content">
        {error && <div className="module-alert"><AlertCircle size={16}/><span>{error}</span></div>}
        {notice && <div className="module-success"><CheckCircle2 size={16}/><span>{notice}</span></div>}
        <h3>Daftar kontrak</h3>
        {rows.length === 0
          ? <p className="detail-empty">Belum ada kontrak. Brand ini belum dapat berjualan sampai ada kontrak aktif.</p>
          : rows.map(c => <article className="detail-variant" key={c.id}>
            <div>
              <strong>{c.contract_number}</strong>
              <small>{c.starts_on} – {c.ends_on || 'tanpa tanggal akhir'} · settlement {c.settlement_frequency === 'monthly' ? 'bulanan' : c.settlement_frequency} · 85% brand / 15% toko · titipan maks. 30 hari</small>
              <span className={c.status === 'active' ? 'status-active' : 'status-draft'}>{statusLabel[c.status] || c.status}</span>
            </div>
            <div className="detail-price-history">
              {c.status === 'draft' && <button type="button" className="text-button" disabled={busy} onClick={() => void changeStatus(c, 'draft', 'active')}>Aktifkan kontrak</button>}
              {c.status === 'active' && <button type="button" className="text-button danger-text" disabled={busy} onClick={() => void changeStatus(c, 'active', 'terminated')}>Hentikan kontrak</button>}
            </div>
          </article>)}
        <h3>Tambah kontrak baru</h3>
        <form className="data-form" onSubmit={createDraft}>
          <label>Nomor kontrak *<input required minLength={3} maxLength={60} value={contractNumber} onChange={e => setContractNumber(e.target.value)} placeholder="Contoh: BCM-KONS-2026-001"/></label>
          <div className="form-two">
            <label>Berlaku mulai *<input required type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)}/></label>
            <label>Berakhir (opsional)<input type="date" min={startsOn} value={endsOn} onChange={e => setEndsOn(e.target.value)}/></label>
          </div>
          <div className="form-note"><ShieldCheck size={16}/><span>Persentase 85% brand / 15% toko, settlement bulanan, dan masa titipan 30 hari dikunci oleh database dan tidak dapat diubah di sini. Dua kontrak aktif untuk brand yang sama tidak boleh tumpang tindih.</span></div>
          <div className="modal-actions"><button type="button" className="outline-button" onClick={onClose} disabled={busy}>Tutup</button><button className="primary-button" disabled={busy}><Save size={15}/>{busy ? 'Menyimpan…' : 'Simpan kontrak draf'}</button></div>
        </form>
      </div>
    </section>
  </div>;
}
