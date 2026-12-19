import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, CheckCircle2, ClipboardCheck, RefreshCw, Save, ShieldCheck, Upload, Warehouse } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate, localDateString } from '../../lib/format';
import { fetchAllPagesResult } from '../../lib/pagination';

type Outlet = { id: string; name: string; code: string };
type Brand = { id: string; name: string };
type Product = { id: string; product_name: string };
type Variant = { id: string; sku: string; variant_name: string; brand_id: string; product_id: string };
type Receipt = { id: string; receipt_number: string; delivery_date: string; status: string; brand_id: string; outlet_id: string; created_at: string };
type ReceiptLine = { id: string; receipt_id: string; variant_id: string; received_qty: number; accepted_qty: number; rejected_qty: number; inspection_status: string };
type Stocktake = { id: string; outlet_id: string; period_start: string; status: string; started_at: string };
type StocktakeLine = { id: string; stocktake_id: string; variant_id: string; system_qty: number; counted_qty: number | null; variance: number | null; investigation_note: string | null; investigation_evidence: string[] };
type InventoryBalance = { organization_id: string; outlet_id: string; variant_id: string; available_qty: number };
type ExpiryAlert = { lot_id: string; outlet_id: string; variant_id: string; expires_at: string; remaining_qty: number; alert_level: string };

function useInventoryReferenceData() {
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!supabase) return;
    setError('');
    const [o, b, p, v] = await Promise.all([
      fetchAllPagesResult<any>(supabase.from('outlets').select('id,name,code').eq('is_active', true).order('name').order('id')),
      fetchAllPagesResult<any>(supabase.from('brands').select('id,name').eq('is_active', true).order('name').order('id')),
      fetchAllPagesResult<any>(supabase.from('products').select('id,product_name').eq('is_active', true).order('product_name').order('id')),
      fetchAllPagesResult<any>(supabase.from('product_variants').select('id,sku,variant_name,brand_id,product_id').eq('is_active', true).order('sku').order('id')),
    ]);
    const failed = [o.error, b.error, p.error, v.error].find(Boolean);
    if (failed) { setError(failed.message); return; }
    setOutlets((o.data || []) as Outlet[]); setBrands((b.data || []) as Brand[]);
    setProducts((p.data || []) as Product[]); setVariants((v.data || []) as Variant[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { outlets, brands, products, variants, error, reloadReferences: load };
}


async function uploadInventoryEvidence(file: File): Promise<string> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
  if (!['image/jpeg','image/png','image/webp'].includes(file.type)) throw new Error('Bukti harus berupa JPG, PNG, atau WebP.');
  if (file.size > 10 * 1024 * 1024) throw new Error('Ukuran foto maksimal 10 MB.');
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) throw new Error('Sesi pengguna tidak valid.');
  const { data: profile, error: profileError } = await supabase.from('user_profiles').select('organization_id').eq('user_id', authData.user.id).single();
  if (profileError || !profile?.organization_id) throw new Error('Organisasi pengguna tidak ditemukan.');
  const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp';
  const path = `${profile.organization_id}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await supabase.storage.from('inventory-evidence').upload(path, file, { upsert: false, contentType: file.type });
  if (uploadError) throw uploadError;
  return path;
}

function Feedback({ error, notice }: { error: string; notice: string }) {
  return <>
    {error && <div className="module-alert"><AlertCircle size={16}/><span>{error}</span></div>}
    {notice && <div className="module-success"><CheckCircle2 size={16}/><span>{notice}</span></div>}
  </>;
}

export function ReceivingWorkspace() {
  const { outlets, brands, products, variants, error: referenceError, reloadReferences } = useInventoryReferenceData();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [lines, setLines] = useState<ReceiptLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [brandId, setBrandId] = useState('');
  const [outletId, setOutletId] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [deliveryDate, setDeliveryDate] = useState(localDateString());
  const [documentRef, setDocumentRef] = useState('');
  const [notes, setNotes] = useState('');
  const [draftLines, setDraftLines] = useState([{ variant_id: '', expected_qty: '', received_qty: '1' }]);
  const [inspection, setInspection] = useState<Record<string, { accepted: string; rejected: string; condition: string; evidence: string; notes: string }>>({});
  const variantMap = useMemo(() => new Map(variants.map(v => [v.id, v])), [variants]);
  const brandMap = useMemo(() => new Map(brands.map(b => [b.id, b.name])), [brands]);
  const productMap = useMemo(() => new Map(products.map(p => [p.id, p.product_name])), [products]);

  const load = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true); setError('');
    const [r, l] = await Promise.all([
      supabase.from('goods_receipts').select('id,receipt_number,delivery_date,status,brand_id,outlet_id,created_at').order('created_at', { ascending: false }).limit(100),
      supabase.from('goods_receipt_lines').select('id,receipt_id,variant_id,received_qty,accepted_qty,rejected_qty,inspection_status').order('created_at', { ascending: false }).limit(500),
    ]);
    const failed = r.error || l.error;
    if (failed) setError(failed.message);
    else { setReceipts((r.data || []) as Receipt[]); setLines((l.data || []) as ReceiptLine[]); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function attachInspectionEvidence(lineId: string, file: File) {
    setSaving(true); setError('');
    try { const path = await uploadInventoryEvidence(file); setInspection(v => ({ ...v, [lineId]: { ...(v[lineId] || { accepted: String(lines.find(x=>x.id===lineId)?.received_qty||0), rejected: '0', condition: 'good', notes: '' }), evidence: path } })); setNotice('Foto bukti berhasil diunggah ke penyimpanan privat.'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unggah bukti gagal.'); }
    finally { setSaving(false); }
  }

  async function createReceipt(event: FormEvent) {
    event.preventDefault(); if (!supabase) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const payload = draftLines.map(line => ({ variant_id: line.variant_id, received_qty: Number(line.received_qty), expected_qty: line.expected_qty === '' ? null : Number(line.expected_qty) }));
      const { error: rpcError } = await supabase.rpc('create_goods_receipt', {
        p_outlet_id: outletId, p_brand_id: brandId, p_receipt_number: receiptNumber.trim(),
        p_delivery_date: deliveryDate, p_delivery_document_ref: documentRef.trim() || null,
        p_notes: notes.trim() || null, p_lines: payload,
      });
      if (rpcError) throw rpcError;
      setNotice('Penerimaan tercatat. Semua unit masih berstatus menunggu pemeriksaan dan belum masuk stok tersedia.');
      setReceiptNumber(''); setDocumentRef(''); setNotes(''); setDraftLines([{ variant_id: '', expected_qty: '', received_qty: '1' }]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Penerimaan gagal disimpan.'); }
    finally { setSaving(false); }
  }

  async function inspect(line: ReceiptLine) {
    if (!supabase) return;
    const form = inspection[line.id] || { accepted: String(line.received_qty), rejected: '0', condition: 'good', evidence: '', notes: '' };
    setSaving(true); setError(''); setNotice('');
    try {
      const evidence = form.evidence.trim() ? [form.evidence.trim()] : [];
      const { error: rpcError } = await supabase.rpc('inspect_goods_receipt_line', {
        p_line_id: line.id, p_accepted_qty: Number(form.accepted), p_rejected_qty: Number(form.rejected),
        p_condition_code: form.condition, p_evidence: evidence, p_notes: form.notes.trim() || null,
      });
      if (rpcError) throw rpcError;
      setNotice('Hasil pemeriksaan tersimpan. Hanya kuantitas yang diterima yang masuk ledger stok.');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Pemeriksaan gagal disimpan.'); }
    finally { setSaving(false); }
  }

  const pendingLines = lines.filter(line => line.inspection_status === 'pending');
  const receiptMap = new Map(receipts.map(r => [r.id, r]));
  return <section className="inventory-workspace">
    <div className="welcome-row"><div><span className="eyebrow">PHASE 2 / INVENTORY CONTROL</span><h1>Penerimaan <em>barang.</em></h1><p>Barang baru masuk antrean pemeriksaan. Stok tersedia hanya bertambah setelah inspeksi disahkan.</p></div><button className="outline-button" onClick={() => { void reloadReferences(); void load(); }}><RefreshCw size={15}/> Segarkan</button></div>
    <Feedback error={error || referenceError} notice={notice}/>
    <div className="inventory-two-col">
      <section className="panel inventory-form-panel"><div className="panel-heading"><div><span className="eyebrow">GOODS INTAKE</span><h3>Catat barang datang</h3></div><Upload size={18}/></div>
        <form className="data-form" onSubmit={createReceipt}>
          <div className="form-two"><label>Brand *<select required value={brandId} onChange={e=>{setBrandId(e.target.value);setDraftLines([{variant_id:'',expected_qty:'',received_qty:'1'}]);}}><option value="">Pilih brand</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label>Outlet *<select required value={outletId} onChange={e=>setOutletId(e.target.value)}><option value="">Pilih outlet</option>{outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label></div>
          <div className="form-two"><label>Nomor dokumen penerimaan *<input required maxLength={60} value={receiptNumber} onChange={e=>setReceiptNumber(e.target.value)} placeholder="GR-2026-001"/></label><label>Tanggal pengiriman *<input type="date" required value={deliveryDate} onChange={e=>setDeliveryDate(e.target.value)}/></label></div>
          <label>Referensi surat jalan / dokumen<input maxLength={160} value={documentRef} onChange={e=>setDocumentRef(e.target.value)} placeholder="Nomor surat jalan atau referensi"/></label>
          <div className="inventory-line-editor"><div className="variant-editor-head"><strong>SKU yang diterima</strong><button type="button" className="price-edit-button" onClick={()=>setDraftLines(v=>[...v,{variant_id:'',expected_qty:'',received_qty:'1'}])}>+ Tambah baris</button></div>
            {draftLines.map((line,index)=><div className="variant-draft" key={index}><div className="variant-editor-head"><strong>Baris {index+1}</strong>{draftLines.length>1&&<button type="button" className="price-edit-button danger-text" onClick={()=>setDraftLines(v=>v.filter((_,i)=>i!==index))}>Hapus</button>}</div>
              <label>Varian / SKU *<select required value={line.variant_id} onChange={e=>setDraftLines(v=>v.map((x,i)=>i===index?{...x,variant_id:e.target.value}:x))}><option value="">Pilih varian</option>{variants.filter(v=>v.brand_id===brandId).map(v=><option key={v.id} value={v.id}>{v.sku} · {productMap.get(v.product_id)||'Produk'} · {v.variant_name}</option>)}</select></label>
              <div className="form-two"><label>Qty sesuai dokumen<input type="number" min="0" value={line.expected_qty} onChange={e=>setDraftLines(v=>v.map((x,i)=>i===index?{...x,expected_qty:e.target.value}:x))}/></label><label>Qty fisik diterima *<input type="number" min="1" required value={line.received_qty} onChange={e=>setDraftLines(v=>v.map((x,i)=>i===index?{...x,received_qty:e.target.value}:x))}/></label></div>
            </div>)}
          </div>
          <label>Catatan<textarea rows={2} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Catatan kondisi pengiriman atau selisih dokumen"/></label>
          <div className="form-note"><ShieldCheck size={16}/> Penerimaan tidak menambah stok. Setiap baris harus diperiksa; unit rusak saat datang masuk kuantitas ditolak dan tidak dapat dijual.</div>
          <button className="primary-button" disabled={saving||!brands.length||!outlets.length||!variants.length}><Save size={15}/>{saving?'Menyimpan…':'Simpan penerimaan'}</button>
        </form>
      </section>
      <section className="panel inventory-list-panel"><div className="panel-heading"><div><span className="eyebrow">INSPECTION QUEUE</span><h3>Menunggu pemeriksaan</h3></div><span className="count-pill">{pendingLines.length}</span></div>
        {loading?<div className="table-empty">Memuat penerimaan…</div>:pendingLines.length===0?<div className="table-empty"><Warehouse size={25}/><strong>Tidak ada barang menunggu pemeriksaan</strong><span>Penerimaan baru akan muncul di sini.</span></div>:<div className="inspection-list">{pendingLines.map(line=>{const receipt=receiptMap.get(line.receipt_id);const variant=variantMap.get(line.variant_id);const form=inspection[line.id]||{accepted:String(line.received_qty),rejected:'0',condition:'good',evidence:'',notes:''};const update=(key:string,value:string)=>setInspection(v=>({...v,[line.id]:{...form,[key]:value}}));return <article className="inspection-card" key={line.id}><div className="inspection-card-head"><div><strong>{variant?.sku||'SKU tidak ditemukan'}</strong><small>{brandMap.get(receipt?.brand_id||'')||'Brand'} · {receipt?.receipt_number||'Penerimaan'}</small></div><span className="status-draft">{line.received_qty} unit</span></div><div className="inspection-fields"><label>Diterima baik<input type="number" min="0" max={line.received_qty} value={form.accepted} onChange={e=>update('accepted',e.target.value)}/></label><label>Ditolak<input type="number" min="0" max={line.received_qty} value={form.rejected} onChange={e=>update('rejected',e.target.value)}/></label><label>Kondisi<select value={form.condition} onChange={e=>update('condition',e.target.value)}><option value="good">Baik</option><option value="partial_damage">Sebagian rusak</option><option value="damaged">Rusak</option><option value="wrong_item">Barang tidak sesuai</option><option value="other">Lainnya</option></select></label></div><label className="evidence-field">Foto bukti pemeriksaan *<input required type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void attachInspectionEvidence(line.id,file);}}/><small>{form.evidence ? `Tersimpan: ${form.evidence}` : 'JPG, PNG, WebP · maksimal 10 MB'}</small></label><label className="evidence-field">Catatan pemeriksaan<input value={form.notes} onChange={e=>update('notes',e.target.value)} placeholder="Kondisi kemasan, cacat, atau selisih"/></label><button className="primary-button" disabled={saving||!form.evidence.trim()||Number(form.accepted)+Number(form.rejected)!==line.received_qty} onClick={()=>void inspect(line)}><ClipboardCheck size={15}/> Simpan hasil inspeksi</button></article>;})}</div>}
      </section>
    </div>
    <section className="panel recent-receipts"><div className="panel-heading"><div><span className="eyebrow">RECEIVING HISTORY</span><h3>Riwayat penerimaan</h3></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>DOKUMEN</th><th>BRAND</th><th>TANGGAL</th><th>STATUS</th></tr></thead><tbody>{receipts.map(r=><tr key={r.id}><td><strong>{r.receipt_number}</strong></td><td>{brandMap.get(r.brand_id)||'—'}</td><td>{formatDate(new Date(`${r.delivery_date}T00:00:00`))}</td><td><span className={r.status==='accepted'?'status-active':'status-draft'}>{r.status.replaceAll('_',' ')}</span></td></tr>)}</tbody></table></div></section>
  </section>;
}

export function InventoryWorkspace() {
  const { outlets, variants, error: referenceError, reloadReferences } = useInventoryReferenceData();
  const [balances,setBalances]=useState<InventoryBalance[]>([]); const [alerts,setAlerts]=useState<ExpiryAlert[]>([]);
  const [loading,setLoading]=useState(true); const [error,setError]=useState('');
  const outletMap=useMemo(()=>new Map(outlets.map(o=>[o.id,o.name])),[outlets]);
  const variantMap=useMemo(()=>new Map(variants.map(v=>[v.id,v])),[variants]);
  const load=useCallback(async()=>{if(!supabase){setLoading(false);return;}setLoading(true);const [b,a]=await Promise.all([fetchAllPagesResult<any>(supabase.from('inventory_balances').select('organization_id,outlet_id,variant_id,available_qty').order('available_qty',{ascending:false}).order('variant_id').order('outlet_id')),fetchAllPagesResult<any>(supabase.from('consignment_expiry_alerts').select('lot_id,outlet_id,variant_id,expires_at,remaining_qty,alert_level').order('expires_at').order('lot_id'))]);const failed=b.error||a.error;if(failed)setError(failed.message);else{setBalances((b.data||[]) as InventoryBalance[]);setAlerts((a.data||[]) as ExpiryAlert[]);}setLoading(false);},[]);
  useEffect(()=>{void load();},[load]);
  return <section className="inventory-workspace"><div className="welcome-row"><div><span className="eyebrow">PHASE 2 / STOCK LEDGER</span><h1>Persediaan <em>tersedia.</em></h1><p>Saldo dihitung dari ledger pergerakan, bukan dari input angka stok manual.</p></div><button className="outline-button" onClick={()=>{void reloadReferences();void load();}}><RefreshCw size={15}/> Segarkan</button></div><Feedback error={error||referenceError} notice=""/><div className="stats-grid inventory-stats"><article className="stat-card"><div className="stat-top">SKU dengan stok</div><strong className="stat-value">{loading?'—':balances.filter(b=>b.available_qty>0).length}</strong><div className="stat-note">Saldo ledger di atas nol</div></article><article className="stat-card"><div className="stat-top">Total unit tersedia</div><strong className="stat-value">{loading?'—':balances.reduce((n,b)=>n+Number(b.available_qty),0).toLocaleString('id-ID')}</strong><div className="stat-note">Seluruh outlet yang dapat diakses</div></article><article className="stat-card"><div className="stat-top">Lot perlu perhatian</div><strong className="stat-value">{loading?'—':alerts.length}</strong><div className="stat-note">H-7, H-3, atau melewati 30 hari</div></article></div><section className="panel"><div className="panel-heading"><div><span className="eyebrow">CURRENT BALANCE</span><h3>Saldo persediaan per outlet & SKU</h3></div></div>{loading?<div className="table-empty">Memuat ledger…</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>SKU</th><th>VARIAN</th><th>OUTLET</th><th>QTY TERSEDIA</th></tr></thead><tbody>{balances.map(b=>{const v=variantMap.get(b.variant_id);return <tr key={`${b.outlet_id}-${b.variant_id}`}><td><strong>{v?.sku||'SKU'}</strong></td><td>{v?.variant_name||'—'}</td><td>{outletMap.get(b.outlet_id)||'—'}</td><td><strong>{b.available_qty}</strong></td></tr>;})}{balances.length===0&&<tr><td colSpan={4}>Belum ada stok yang lolos inspeksi.</td></tr>}</tbody></table></div>}</section><section className="panel"><div className="panel-heading"><div><span className="eyebrow">CONSIGNMENT AGING</span><h3>Pengingat masa titipan</h3></div></div><div className="table-wrap"><table className="data-table"><thead><tr><th>SKU</th><th>OUTLET</th><th>SISA LOT</th><th>JATUH TEMPO</th><th>ALERT</th></tr></thead><tbody>{alerts.map(a=><tr key={a.lot_id}><td><strong>{variantMap.get(a.variant_id)?.sku||'—'}</strong></td><td>{outletMap.get(a.outlet_id)||'—'}</td><td>{a.remaining_qty}</td><td>{formatDate(new Date(a.expires_at))}</td><td><span className={a.alert_level==='expired'?'status-draft':'status-active'}>{a.alert_level}</span></td></tr>)}{alerts.length===0&&<tr><td colSpan={5}>Tidak ada lot yang sedang memasuki jangka pengingat.</td></tr>}</tbody></table></div></section></section>;
}

export function StocktakeWorkspace() {
  const { outlets, variants, error: referenceError, reloadReferences } = useInventoryReferenceData();
  const [stocktakes,setStocktakes]=useState<Stocktake[]>([]); const [lines,setLines]=useState<StocktakeLine[]>([]);
  const [selected,setSelected]=useState(''); const [outletId,setOutletId]=useState('');
  const [loading,setLoading]=useState(true); const [saving,setSaving]=useState(false); const [error,setError]=useState(''); const [notice,setNotice]=useState('');
  const [counts,setCounts]=useState<Record<string,string>>({}); const [investigations,setInvestigations]=useState<Record<string,{note:string;evidence:string}>>({});
  const [approvalNote,setApprovalNote]=useState('');
  const variantMap=useMemo(()=>new Map(variants.map(v=>[v.id,v])),[variants]);
  const selectedStocktake=stocktakes.find(s=>s.id===selected);
  const selectedLines=lines.filter(l=>l.stocktake_id===selected);
  const load=useCallback(async()=>{if(!supabase){setLoading(false);return;}setLoading(true);const [h,l]=await Promise.all([supabase.from('monthly_stocktakes').select('id,outlet_id,period_start,status,started_at').order('period_start',{ascending:false}).limit(24),supabase.from('monthly_stocktake_lines').select('id,stocktake_id,variant_id,system_qty,counted_qty,variance,investigation_note,investigation_evidence').limit(2000)]);const failed=h.error||l.error;if(failed)setError(failed.message);else{const headers=(h.data||[]) as Stocktake[];setStocktakes(headers);setLines((l.data||[]) as StocktakeLine[]);setSelected(current=>current||headers[0]?.id||'');}setLoading(false);},[]);
  useEffect(()=>{void load();},[load]);
  async function attachStocktakeEvidence(lineId:string,file:File) {
    setSaving(true);setError('');
    try { const path=await uploadInventoryEvidence(file);const current=investigations[lineId]||{note:'',evidence:''};setInvestigations(v=>({...v,[lineId]:{...current,evidence:path}}));setNotice('Foto investigasi berhasil diunggah ke penyimpanan privat.'); }
    catch(e){setError(e instanceof Error?e.message:'Unggah bukti gagal.');}
    finally{setSaving(false);}
  }

  async function start(event:FormEvent){event.preventDefault();if(!supabase)return;setSaving(true);setError('');setNotice('');try{const period=`${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-01`; const {data,error:rpcError}=await supabase.rpc('start_monthly_stocktake',{p_outlet_id:outletId,p_period_start:period});if(rpcError)throw rpcError;setNotice('Stock opname bulanan dibuat dengan snapshot saldo sistem.');if(typeof data==='string')setSelected(data);await load();}catch(e){setError(e instanceof Error?e.message:'Stock opname gagal dibuat.');}finally{setSaving(false);}}
  async function saveCount(line:StocktakeLine){if(!supabase)return;setSaving(true);setError('');try{const {error:rpcError}=await supabase.rpc('record_monthly_stocktake_count',{p_line_id:line.id,p_counted_qty:Number(counts[line.id]??line.counted_qty??0)});if(rpcError)throw rpcError;setNotice('Hitung fisik tersimpan. Jika semua SKU selesai, status berpindah ke menunggu persetujuan owner.');await load();}catch(e){setError(e instanceof Error?e.message:'Hitung fisik gagal disimpan.');}finally{setSaving(false);}}
  async function investigate(line:StocktakeLine){if(!supabase)return;const form=investigations[line.id]||{note:'',evidence:''};setSaving(true);setError('');try{const {error:rpcError}=await supabase.rpc('record_monthly_stocktake_investigation',{p_line_id:line.id,p_investigation_note:form.note,p_evidence:form.evidence.trim()?[form.evidence.trim()]:[]});if(rpcError)throw rpcError;setNotice('Investigasi selisih tersimpan dengan referensi bukti.');await load();}catch(e){setError(e instanceof Error?e.message:'Investigasi gagal disimpan.');}finally{setSaving(false);}}
  async function refreshBaseline(line:StocktakeLine){if(!supabase)return;const form=investigations[line.id]||{note:'',evidence:''};setSaving(true);setError('');try{const {error:rpcError}=await supabase.rpc('refresh_monthly_stocktake_system_qty',{p_line_id:line.id,p_reason:form.note,p_evidence:form.evidence.trim()?[form.evidence.trim()]:[]});if(rpcError)throw rpcError;setNotice('Snapshot saldo sistem diperbarui berdasarkan ledger penerimaan yang sudah diverifikasi.');await load();}catch(e){setError(e instanceof Error?e.message:'Pembaruan baseline gagal.');}finally{setSaving(false);}}
  async function approve(){if(!supabase||!selected)return;setSaving(true);setError('');try{const {error:rpcError}=await supabase.rpc('approve_monthly_stocktake',{p_stocktake_id:selected,p_approval_note:approvalNote});if(rpcError)throw rpcError;setNotice('Stock opname selesai. Koreksi yang disetujui sudah masuk ledger dan tidak mengubah riwayat lama.');setApprovalNote('');await load();}catch(e){setError(e instanceof Error?e.message:'Persetujuan stock opname gagal.');}finally{setSaving(false);}}
  return <section className="inventory-workspace"><div className="welcome-row"><div><span className="eyebrow">PHASE 2 / MONTHLY CONTROL</span><h1>Stock <em>opname.</em></h1><p>Satu jadwal per outlet per bulan, dengan investigasi selisih dan persetujuan owner sebelum koreksi.</p></div><button className="outline-button" onClick={()=>{void reloadReferences();void load();}}><RefreshCw size={15}/> Segarkan</button></div><Feedback error={error||referenceError} notice={notice}/>
    <section className="panel stocktake-toolbar"><div><span className="eyebrow">SCHEDULED CONTROL</span><h3>Buat stock opname bulan berjalan</h3><p>Database mencegah duplikasi untuk outlet dan periode kalender yang sama.</p></div><form className="stocktake-start" onSubmit={start}><select required value={outletId} onChange={e=>setOutletId(e.target.value)}><option value="">Pilih outlet</option>{outlets.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select><button className="primary-button" disabled={saving||!outlets.length}><ClipboardCheck size={15}/> Mulai bulanan</button></form></section>
    <section className="panel"><div className="panel-heading"><div><span className="eyebrow">STOCKTAKE REGISTER</span><h3>Riwayat & proses berjalan</h3></div><select className="catalog-filter" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Pilih periode</option>{stocktakes.map(s=><option key={s.id} value={s.id}>{s.period_start} · {s.status}</option>)}</select></div>
      {loading?<div className="table-empty">Memuat stock opname…</div>:!selectedStocktake?<div className="table-empty">Belum ada stock opname untuk ditampilkan.</div>:<><div className="stocktake-summary"><strong>{outlets.find(o=>o.id===selectedStocktake.outlet_id)?.name||'Outlet'}</strong><span>Periode {selectedStocktake.period_start}</span><span className="status-active">{selectedStocktake.status.replaceAll('_',' ')}</span></div><div className="table-wrap"><table className="data-table"><thead><tr><th>SKU / VARIAN</th><th>SISTEM</th><th>FISIK</th><th>SELISIH</th><th>AKSI</th></tr></thead><tbody>{selectedLines.map(line=>{const v=variantMap.get(line.variant_id);const count=counts[line.id]??(line.counted_qty===null?'':String(line.counted_qty));const form=investigations[line.id]||{note:line.investigation_note||'',evidence:(line.investigation_evidence||[]).join(',')};return <tr key={line.id}><td><strong>{v?.sku||'—'}</strong><small>{v?.variant_name||'Varian'}</small></td><td>{line.system_qty}</td><td>{selectedStocktake.status==='in_progress'?<input className="stock-count-input" type="number" min="0" value={count} onChange={e=>setCounts(x=>({...x,[line.id]:e.target.value}))}/>:line.counted_qty??'—'}</td><td><strong>{line.variance??'—'}</strong></td><td>{selectedStocktake.status==='in_progress'?<button className="price-edit-button" disabled={saving||count===''} onClick={()=>void saveCount(line)}>Simpan hitung</button>:line.variance!==0&&line.variance!==null?<div className="stocktake-investigation"><input value={form.note} onChange={e=>setInvestigations(x=>({...x,[line.id]:{...form,note:e.target.value}}))} placeholder="Catatan investigasi min. 10 karakter"/><label className="stocktake-evidence-upload">Foto bukti *<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];if(file)void attachStocktakeEvidence(line.id,file);}}/><small>{form.evidence||'JPG, PNG, WebP · maksimal 10 MB'}</small></label><button className="price-edit-button" disabled={saving} onClick={()=>void investigate(line)}>Simpan investigasi</button>{line.variance>0&&<button className="price-edit-button" disabled={saving} onClick={()=>void refreshBaseline(line)}>Refresh baseline setelah penerimaan terverifikasi</button>}</div>:<span className="status-active">Sesuai</span>}</td></tr>;})}{selectedLines.length===0&&<tr><td colSpan={5}>Tidak ada SKU aktif pada saat snapshot.</td></tr>}</tbody></table></div>{selectedStocktake.status==='awaiting_approval'&&<div className="stocktake-approval"><label>Catatan persetujuan owner *<input value={approvalNote} onChange={e=>setApprovalNote(e.target.value)} placeholder="Alasan persetujuan koreksi"/></label><button className="primary-button" disabled={saving||approvalNote.trim().length<5} onClick={()=>void approve()}><ShieldCheck size={15}/> Setujui & selesaikan</button></div>}</>}
    </section></section>;
}
