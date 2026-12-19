import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { AlertCircle, Barcode, CheckCircle2, CreditCard, Printer, Plus, RefreshCw, ShieldCheck, ShoppingBag, WifiOff } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { formatDate } from '../../lib/format';
import { uploadFinancialEvidence } from '../../lib/evidence';
import { createPosSaleDraft, finalizePosSale, getPosIntegrationContract, PosIntegrationError, recordPosPayment } from '../../lib/posIntegration';
import { beginOfflineSessionClose, cancelOfflineSessionClose, createOfflineQueueBackup, createOfflineSaleIntent, finalizeOfflineSessionClose, listOfflineSaleIntents, removeOfflineSaleIntent, recoverOfflineSessionClose, restoreOfflineQueueBackup, saveOfflineSaleIntent, subscribeOfflineQueue, type OfflineSaleIntent } from '../pos/offlineQueue';
import { fetchAllPagesResult } from '../../lib/pagination';

type Variant = { id:string; sku:string; barcode:string|null; variant_name:string; is_active:boolean; product_id:string; brand_id:string };
type Product = { id:string; product_name:string; is_active:boolean };
type Price = { variant_id:string; selling_price:number|string; effective_from:string; effective_until:string|null };
type Balance = { variant_id:string; outlet_id:string; available_qty:number };
type Sale = { id:string; transaction_number:string; status:string; payment_state:string; amount_due:number|string; created_at:string; store_share:number|string; brand_payable:number|string };
type UnknownPayment = { id:string; sale_id:string; tender_type:string; amount:number|string; provider_reference:string|null; created_at:string };
type CartLine = { key:string; variant_id:string; quantity:string; discount_amount:string; discount_approval_id:string };
type CashierSession = { id:string; outlet_id:string; opening_cash:number|string; opened_at:string; status:'open'|'closed' };
type ReceiptLine = { sku_snapshot:string; product_snapshot:string; quantity:number; original_unit_price:number|string; discount_amount:number|string; customer_line_amount:number|string };
type ReceiptPayment = { tender_type:string; amount:number|string; provider_reference:string|null; status:string };
const money=(value:number)=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:4}).format(value);

export function SalesWorkspace({role='owner'}:{role?:'owner'|'admin'|'supervisor'|'cashier'}){
  const [products,setProducts]=useState<Product[]>([]);
  const [variants,setVariants]=useState<Variant[]>([]);
  const [prices,setPrices]=useState<Price[]>([]);
  const [balances,setBalances]=useState<Balance[]>([]);
  const [sales,setSales]=useState<Sale[]>([]);
  const [unknownPayments,setUnknownPayments]=useState<UnknownPayment[]>([]);
  const [selectedUnknown,setSelectedUnknown]=useState<UnknownPayment|null>(null);
  const [reconcileEvidence,setReconcileEvidence]=useState<File|null>(null);
  const [approvalEvidence,setApprovalEvidence]=useState<File|null>(null);
  const [reconcileForm,setReconcileForm]=useState({status:'paid',reference:'',source:'merchant_dashboard',evidence:'',note:'',key:crypto.randomUUID()});
  const [outletId,setOutletId]=useState('');
  const [cashierSession,setCashierSession]=useState<CashierSession|null>(null);
  const [openingCash,setOpeningCash]=useState('');
  const [closingCash,setClosingCash]=useState('');
  const [sessionNote,setSessionNote]=useState('');
  const [sessionBusy,setSessionBusy]=useState(false);
  const [cart,setCart]=useState<CartLine[]>([{key:'line-1',variant_id:'',quantity:'1',discount_amount:'0',discount_approval_id:''}]);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [selectedSale,setSelectedSale]=useState<Sale|null>(null);
  const [tender,setTender]=useState('cash');
  const [paymentAmount,setPaymentAmount]=useState('');
  const [providerReference,setProviderReference]=useState('');
  const [paymentIdempotencyKey,setPaymentIdempotencyKey]=useState('');
  const [draftIdempotencyKey,setDraftIdempotencyKey]=useState(()=>crypto.randomUUID());
  const [offlineIntents,setOfflineIntents]=useState<OfflineSaleIntent[]>([]);
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'?true:navigator.onLine);
  const [syncingOffline,setSyncingOffline]=useState(false);
  const [barcodeValue,setBarcodeValue]=useState('');
  const [receiptSale,setReceiptSale]=useState<Sale|null>(null);
  const [receiptLines,setReceiptLines]=useState<ReceiptLine[]>([]);
  const [receiptPayments,setReceiptPayments]=useState<ReceiptPayment[]>([]);
  const [receiptLoading,setReceiptLoading]=useState(false);
  const [receiptPrintCount,setReceiptPrintCount]=useState(0);
  const [receiptReprintReason,setReceiptReprintReason]=useState('');
  const [receiptPrinting,setReceiptPrinting]=useState(false);
  const [approvalForm,setApprovalForm]=useState({variant_id:'',approved_discount:'',valid_from:new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16),valid_until:'',approval_reference:'',evidence_path:'',approved_by_brand_name:''});

  const load=useCallback(async()=>{
    if(!supabase){setLoading(false);return;}
    setLoading(true);setError('');
    try{
      // Fail closed when a separately deployed cashier client/backend pair is
      // out of protocol sync; no POS write is allowed before this handshake.
      await getPosIntegrationContract(supabase);
      const [outletRes,productRes,variantRes,priceRes,balanceRes,saleRes,unknownRes]=await Promise.all([
        supabase.from('outlets').select('id').eq('is_active',true).order('created_at').limit(1).single(),
        fetchAllPagesResult<any>(supabase.from('products').select('id,product_name,is_active').eq('is_active',true).order('id')),
        fetchAllPagesResult<any>(supabase.from('product_variants').select('id,sku,barcode,variant_name,is_active,product_id,brand_id').eq('is_active',true).order('id')),
        fetchAllPagesResult<any>(supabase.from('product_prices').select('variant_id,selling_price,effective_from,effective_until').order('effective_from',{ascending:false}).order('id')),
        fetchAllPagesResult<any>(supabase.from('sellable_inventory_balances').select('variant_id,outlet_id,available_qty').order('variant_id').order('outlet_id')),
        supabase.from('sales').select('id,transaction_number,status,payment_state,amount_due,created_at,store_share,brand_payable').order('created_at',{ascending:false}).limit(50),
        supabase.from('unresolved_sale_payment_attempts').select('id,sale_id,tender_type,amount,provider_reference,created_at').order('created_at',{ascending:false}).limit(50),
      ]);
      for(const result of [outletRes,productRes,variantRes,priceRes,balanceRes,saleRes,unknownRes])if(result.error)throw result.error;
      // `.single()` can still expose nullable data in the generated response
      // type. Guard it once before using the active outlet ID.
      const outlet=outletRes.data;
      if(!outlet)throw new Error('Outlet aktif tidak ditemukan. Pastikan minimal satu outlet sudah diaktifkan.');
      const {data:userData,error:userError}=await supabase.auth.getUser();
      if(userError)throw userError;
      if(!userData.user)throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk kembali.');
      const {data:sessionData,error:sessionError}=await supabase.from('cashier_sessions').select('id,outlet_id,opening_cash,opened_at,status').eq('outlet_id',outlet.id).eq('cashier_user_id',userData.user.id).eq('status','open').maybeSingle();
      if(sessionError)throw sessionError;
      // A tab may have crashed after reserving close but before the RPC. Clear
      // only that stale reservation, and only after the server confirms OPEN.
      if(sessionData?.status==='open')await recoverOfflineSessionClose(sessionData.id,'open');
      setOutletId(outlet.id);setCashierSession(sessionData as CashierSession|null);setProducts(productRes.data||[]);setVariants(variantRes.data||[]);setPrices(priceRes.data||[]);setBalances(balanceRes.data||[]);setSales(saleRes.data||[]);setUnknownPayments(unknownRes.data||[]);
    }catch(e){setError(e instanceof Error?e.message:'Data penjualan gagal dimuat.');}
    finally{setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{
    const update=()=>{setOnline(navigator.onLine);if(navigator.onLine)void syncOfflineDrafts();};
    window.addEventListener('online',update);window.addEventListener('offline',update);
    const refreshQueue=()=>void listOfflineSaleIntents().then(setOfflineIntents).catch(e=>setError(e instanceof Error?e.message:'Antrean lokal tidak dapat dibaca.'));
    refreshQueue();
    if(navigator.onLine)void syncOfflineDrafts();
    const unsubscribeQueue=subscribeOfflineQueue(refreshQueue);
    return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);unsubscribeQueue();};
  },[]);

  const productName=useMemo(()=>new Map(products.map(p=>[p.id,p.product_name])),[products]);
  const activePrice=(id:string)=>prices.filter(p=>p.variant_id===id&&new Date(p.effective_from).getTime()<=Date.now()&&(!p.effective_until||new Date(p.effective_until).getTime()>Date.now())).sort((a,b)=>new Date(b.effective_from).getTime()-new Date(a.effective_from).getTime())[0];
  const stockFor=(id:string)=>Number(balances.find(b=>b.variant_id===id&&b.outlet_id===outletId)?.available_qty||0);
  const updateLine=(key:string,field:keyof Omit<CartLine,'key'>,value:string)=>setCart(rows=>rows.map(row=>row.key===key?{...row,[field]:value}:row));
  const addLine=()=>setCart(rows=>[...rows,{key:crypto.randomUUID(),variant_id:'',quantity:'1',discount_amount:'0',discount_approval_id:''}]);
  const draftTotal=cart.reduce((sum,line)=>{const price=activePrice(line.variant_id);return sum+(price?Number(price.selling_price)*Math.max(0,Number(line.quantity)||0):0);},0);

  async function openCashierSession(event:FormEvent){
    event.preventDefault();if(!supabase)return;setSessionBusy(true);setError('');setNotice('');
    try{
      const amount=Number(openingCash);
      if(!Number.isFinite(amount)||amount<0)throw new Error('Kas awal harus berupa angka nol atau lebih.');
      const {data,error:rpcError}=await supabase.rpc('open_cashier_session',{p_outlet_id:outletId,p_opening_cash:amount,p_opening_note:sessionNote.trim()||null});
      if(rpcError)throw rpcError;
      setNotice(`Sesi kasir dibuka. ID sesi: ${data}`);setOpeningCash('');setSessionNote('');await load();
    }catch(e){setError(e instanceof Error?e.message:'Sesi kasir gagal dibuka.');}
    finally{setSessionBusy(false);}
  }

  async function closeCashierSession(event:FormEvent){
    event.preventDefault();if(!supabase||!cashierSession)return;setSessionBusy(true);setError('');setNotice('');
    let closeGuardAcquired=false;
    let serverSessionClosed=false;
    try{
      const amount=Number(closingCash);
      if(!Number.isFinite(amount)||amount<0)throw new Error('Kas fisik akhir harus berupa angka nol atau lebih.');
      // The IndexedDB read/write transaction reserves this session against new
      // drafts across tabs. Queue writes use the same stores and reject once the
      // reservation commits, closing the check-then-close race.
      const reservation=await beginOfflineSessionClose(cashierSession.id);
      if(reservation.blockedCount>0){
        setOfflineIntents(await listOfflineSaleIntents());
        throw new Error(`Sesi belum dapat ditutup: ${reservation.blockedCount} draft lokal masih terkait sesi ini. Sinkronkan draft atau selesaikan konflik/hapus antrean secara sadar terlebih dahulu.`);
      }
      closeGuardAcquired=true;
      const {data,error:rpcError}=await supabase.rpc('close_cashier_session',{p_session_id:cashierSession.id,p_closing_cash:amount,p_closing_note:sessionNote.trim()||null});
      if(rpcError)throw rpcError;
      serverSessionClosed=true;
      // If this local finalization fails, the 'closing' reservation remains in
      // place (fail-closed), so another tab cannot enqueue against a closed ID.
      let localGuardFinalized=true;
      try{await finalizeOfflineSessionClose(cashierSession.id);}catch{localGuardFinalized=false;}
      setNotice(`Sesi ditutup. Kas ekspektasi ${money(Number(data.expected_cash))}; kas fisik ${money(Number(data.closing_cash))}; selisih ${money(Number(data.cash_variance))}.${localGuardFinalized?'':' Penguncian lokal tetap aktif untuk keamanan.'}`);setClosingCash('');setSessionNote('');await load();
    }catch(e){
      let serverConfirmedOpen=false;
      if(closeGuardAcquired&&!serverSessionClosed){
        try{
          const {data:statusRow,error:statusError}=await supabase.from('cashier_sessions').select('status').eq('id',cashierSession.id).maybeSingle();
          if(!statusError&&statusRow?.status==='open')serverConfirmedOpen=true;
          if(!statusError&&statusRow?.status==='closed')serverSessionClosed=true;
        }catch{/* ambiguous server state: retain the local reservation */}
        if(serverConfirmedOpen){try{await cancelOfflineSessionClose(cashierSession.id);}catch{/* retain fail-closed reservation if cleanup fails */}}
      }
      const base=e instanceof Error?e.message:'Sesi kasir gagal ditutup.';
      setError(closeGuardAcquired&&!serverConfirmedOpen&&!serverSessionClosed?`${base} Status server belum dapat dipastikan; penguncian lokal dipertahankan agar draft tidak masuk ke sesi yang mungkin sudah tertutup.`:base);
    }
    finally{setSessionBusy(false);}
  }

  async function queueCurrentDraft(idempotencyKey=draftIdempotencyKey){
    if(!outletId||!cashierSession)throw new Error('Outlet dan sesi kasir aktif wajib tersedia sebelum menyimpan antrean lokal.');
    const lines=cart.map(line=>({variant_id:line.variant_id,quantity:Number(line.quantity),discount_amount:Number(line.discount_amount||0),discount_approval_id:line.discount_approval_id.trim()||null}));
    if(lines.some(line=>!line.variant_id||!Number.isInteger(line.quantity)||line.quantity<1||!Number.isFinite(line.discount_amount)||line.discount_amount<0))throw new Error('Lengkapi SKU, jumlah, dan diskon yang valid.');
    const intent=createOfflineSaleIntent({id:idempotencyKey,outletId,cashierSessionId:cashierSession.id,lines});
    await saveOfflineSaleIntent(intent);
    setOfflineIntents(await listOfflineSaleIntents());
    setNotice(`Draft lokal ${intent.clientTransactionId} disimpan sebagai BELUM TRANSAKSI. Tidak ada stok, pembayaran, atau jurnal yang diposting.`);
    setCart([{key:crypto.randomUUID(),variant_id:'',quantity:'1',discount_amount:'0',discount_approval_id:''}]);
    setDraftIdempotencyKey(crypto.randomUUID());
  }

  async function exportOfflineQueue(){
    try{
      const content=await createOfflineQueueBackup();
      const blob=new Blob([content],{type:'application/json;charset=utf-8'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=`BCM-POS-Queue-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
      document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      setNotice('Cadangan antrean offline berhasil dibuat. Simpan file ini di lokasi aman; file berisi ID sesi/outlet dan detail SKU draft.');
    }catch(e){setError(e instanceof Error?e.message:'Cadangan antrean gagal dibuat.');}
  }

  async function importOfflineQueue(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];if(!file)return;
    setError('');setNotice('');
    try{
      if(file.size>2_000_000)throw new Error('File cadangan maksimal 2 MB.');
      const imported=await restoreOfflineQueueBackup(await file.text());
      setOfflineIntents(await listOfflineSaleIntents());
      setNotice(`${imported} draft dipulihkan ke antrean lokal. Sinkronisasi tetap memerlukan pengguna, outlet, sesi, dan backend yang berwenang.`);
    }catch(e){setError(e instanceof Error?e.message:'Pemulihan antrean gagal.');}
    finally{event.target.value='';}
  }

  async function discardOfflineIntent(id:string){
    await removeOfflineSaleIntent(id);setOfflineIntents(await listOfflineSaleIntents());
  }

  function restoreOfflineIntent(intent:OfflineSaleIntent){
    setCart(intent.lines.map((line,index)=>({key:`${intent.id}-${index}`,variant_id:line.variant_id,quantity:String(line.quantity),discount_amount:String(line.discount_amount),discount_approval_id:line.discount_approval_id||''})));
    setDraftIdempotencyKey(crypto.randomUUID());
    setNotice('Antrean dimuat kembali ke keranjang untuk dikoreksi. Saat dibuat ulang, sistem menggunakan identitas transaksi baru dan tetap memvalidasi seluruh aturan di server.');
  }

  async function syncOfflineDrafts(){
    if(!supabase||!navigator.onLine)return;
    setSyncingOffline(true);setError('');setNotice('');
    try{
      await getPosIntegrationContract(supabase);
      const pending=await listOfflineSaleIntents();
      let accepted=0,conflicts=0,deferred=0,cleanupPending=0;
      for(const intent of pending){
        if(intent.state==='conflict')continue;
        try{
          await createPosSaleDraft(supabase,{outletId:intent.outletId,clientTransactionId:intent.clientTransactionId,idempotencyKey:intent.idempotencyKey,lines:intent.lines,cashierSessionId:intent.cashierSessionId});
          accepted++;
          try{await removeOfflineSaleIntent(intent.id);}
          catch(cleanupError){
            cleanupPending++;
            await saveOfflineSaleIntent({...intent,state:'pending',lastError:`Server sudah mengakui draft ini, tetapi penghapusan salinan lokal tertunda. Sinkronkan ulang dengan ID yang sama; jangan buat transaksi baru. ${cleanupError instanceof Error?cleanupError.message:''}`});
            break;
          }
        }catch(e){
          const message=e instanceof Error?e.message:'Validasi server gagal.';
          // A lost/malformed response is ambiguous: keep the SAME key and retry.
          // Never turn it into a new sale identity after a timeout.
          const ambiguous=!navigator.onLine||(e instanceof PosIntegrationError&&(e.retryable||e.code==='BCM_INVALID_RESPONSE'))||/failed to fetch|network|fetch error|connection|timed? ?out|offline|gateway|502|503|504/i.test(message);
          await saveOfflineSaleIntent({...intent,state:ambiguous?'pending':'conflict',lastError:message});
          if(ambiguous){deferred++;break;}else conflicts++;
        }
      }
      setOfflineIntents(await listOfflineSaleIntents());
      await load();
      setNotice(`Sinkronisasi: ${accepted} draft diterima/dikonfirmasi server, ${conflicts} konflik validasi, ${deferred} menunggu koneksi/konfirmasi ulang, ${cleanupPending} salinan lokal menunggu pembersihan. Pembayaran, stok, dan jurnal tidak diproses secara offline.`);
    }catch(e){setError(e instanceof Error?e.message:'Sinkronisasi antrean gagal.');}
    finally{setSyncingOffline(false);}
  }

  function addScannedBarcode(raw:string){
    const code=raw.trim();if(!code)return;
    const match=variants.find(v=>v.barcode&&v.barcode.trim().toUpperCase()===code.toUpperCase());
    if(!match){setError(`Barcode ${code} tidak ditemukan pada katalog aktif.`);setBarcodeValue('');return;}
    const price=activePrice(match.id);
    if(!price||stockFor(match.id)<=0){setError(`SKU ${match.sku} tidak memiliki harga aktif atau stok tersedia.`);setBarcodeValue('');return;}
    setError('');setCart(rows=>{
      const existing=rows.find(row=>row.variant_id===match.id);
      if(existing)return rows.map(row=>row.key===existing.key?{...row,quantity:String((Number(row.quantity)||0)+1)}:row);
      const empty=rows.find(row=>!row.variant_id);
      if(empty)return rows.map(row=>row.key===empty.key?{...row,variant_id:match.id}:row);
      return [...rows,{key:crypto.randomUUID(),variant_id:match.id,quantity:'1',discount_amount:'0',discount_approval_id:''}];
    });
    setNotice(`Barcode cocok: ${productName.get(match.product_id)||'Produk'} · ${match.sku}. Jumlah ditambahkan ke draft, belum mengurangi stok.`);
    setBarcodeValue('');
  }

  async function openReceipt(sale:Sale){
    if(!supabase||sale.status!=='paid'||sale.payment_state!=='paid')return;
    setReceiptLoading(true);setReceiptSale(sale);setReceiptLines([]);setReceiptPayments([]);setReceiptPrintCount(0);setReceiptReprintReason('');setError('');
    try{
      const [lineRes,paymentRes,printRes]=await Promise.all([
        supabase.from('sale_lines').select('sku_snapshot,product_snapshot,quantity,original_unit_price,discount_amount,customer_line_amount').eq('sale_id',sale.id),
        supabase.from('sale_payments').select('tender_type,amount,provider_reference,status').eq('sale_id',sale.id).eq('status','paid').order('created_at'),
        supabase.from('sale_receipt_print_events').select('id',{count:'exact',head:true}).eq('sale_id',sale.id),
      ]);
      if(lineRes.error)throw lineRes.error;if(paymentRes.error)throw paymentRes.error;if(printRes.error)throw printRes.error;
      if(!lineRes.data?.length||!paymentRes.data?.length)throw new Error('Struk ditahan: detail item atau bukti pembayaran paid tidak ditemukan.');
      setReceiptLines(lineRes.data as ReceiptLine[]);setReceiptPayments(paymentRes.data as ReceiptPayment[]);setReceiptPrintCount(printRes.count||0);
    }catch(e){setReceiptSale(null);setError(e instanceof Error?e.message:'Data struk gagal dimuat.');}
    finally{setReceiptLoading(false);}
  }

  async function printReceipt(){
    if(!supabase||!receiptSale||receiptPrinting)return;
    if(receiptPrintCount>0&&receiptReprintReason.trim().length<8){setError('Alasan cetak ulang minimal 8 karakter.');return;}
    setReceiptPrinting(true);setError('');
    try{
      const {data,error:rpcError}=await supabase.rpc('record_sale_receipt_print',{p_sale_id:receiptSale.id,p_reprint_reason:receiptPrintCount>0?receiptReprintReason.trim():null});
      if(rpcError)throw rpcError;
      if(!data?.event_id)throw new Error('Audit cetak struk tidak mengembalikan ID peristiwa.');
      setReceiptPrintCount(Number(data.print_count||receiptPrintCount+1));setReceiptReprintReason('');
      window.print();
    }catch(e){setError(e instanceof Error?e.message:'Audit cetak struk gagal. Pencetakan dibatalkan.');}
    finally{setReceiptPrinting(false);}
  }

  async function createDraft(event:FormEvent){
    event.preventDefault();if(!supabase)return;setSaving(true);setError('');setNotice('');
    try{
      if(!outletId)throw new Error('Outlet aktif belum tersedia.');
      if(!cashierSession)throw new Error('Buka sesi kasir terlebih dahulu sebelum membuat transaksi.');
      const lines=cart.map(line=>({variant_id:line.variant_id,quantity:Number(line.quantity),discount_amount:Number(line.discount_amount||0),discount_approval_id:line.discount_approval_id.trim()||null}));
      if(lines.some(line=>!line.variant_id||!Number.isInteger(line.quantity)||line.quantity<1))throw new Error('Lengkapi SKU dan jumlah setiap baris.');
      if(!navigator.onLine){await queueCurrentDraft(draftIdempotencyKey);return;}
      const id=draftIdempotencyKey;
      const created=await createPosSaleDraft(supabase,{outletId,clientTransactionId:`BCM-${id}`,idempotencyKey:id,lines,cashierSessionId:cashierSession.id});
      setNotice(`Draft transaksi ${created.transactionNumber} berhasil ${created.replayed?'dikonfirmasi ulang':'dibuat'}. Pembayaran belum dianggap lunas.`);setDraftIdempotencyKey(crypto.randomUUID());setCart([{key:crypto.randomUUID(),variant_id:'',quantity:'1',discount_amount:'0',discount_approval_id:''}]);
      await load();
    }catch(e){
      const message=e instanceof Error?e.message:'Draft transaksi gagal dibuat.';
      if(!navigator.onLine||(e instanceof PosIntegrationError&&(e.retryable||e.code==='BCM_INVALID_RESPONSE'))||/failed to fetch|network|fetch error|connection|timed? ?out|offline|gateway|502|503|504/i.test(message)){try{await queueCurrentDraft(draftIdempotencyKey);}catch(queueError){setError(queueError instanceof Error?queueError.message:'Draft gagal disimpan lokal.');}}
      else setError(message);
    }finally{setSaving(false);}
  }

  async function createDiscountApproval(event:FormEvent){
    event.preventDefault();if(!supabase)return;setSaving(true);setError('');setNotice('');
    try{
      if(!approvalEvidence)throw new Error('Unggah bukti persetujuan brand terlebih dahulu.');
      const evidencePath=await uploadFinancialEvidence(approvalEvidence,'discount-approval');
      const {data,error:rpcError}=await supabase.rpc('create_brand_discount_approval',{p_variant_id:approvalForm.variant_id,p_approved_discount:Number(approvalForm.approved_discount),p_valid_from:new Date(approvalForm.valid_from).toISOString(),p_valid_until:approvalForm.valid_until?new Date(approvalForm.valid_until).toISOString():null,p_approval_reference:approvalForm.approval_reference.trim(),p_evidence_path:evidencePath,p_approved_by_brand_name:approvalForm.approved_by_brand_name.trim()});
      if(rpcError)throw rpcError;
      setNotice(`Persetujuan diskon tersimpan. ID approval: ${data}`);setApprovalForm(current=>({...current,approved_discount:'',approval_reference:'',evidence_path:'',approved_by_brand_name:''}));setApprovalEvidence(null);
    }catch(e){setError(e instanceof Error?e.message:'Persetujuan diskon gagal disimpan.');}
    finally{setSaving(false);}
  }

  async function recordPayment(event:FormEvent){
    event.preventDefault();if(!supabase||!selectedSale)return;setSaving(true);setError('');setNotice('');
    try{
      const key=paymentIdempotencyKey||crypto.randomUUID();setPaymentIdempotencyKey(key);const payment=await recordPosPayment(supabase,{saleId:selectedSale.id,tender:tender as 'cash'|'edc'|'qris'|'bank_transfer'|'e_wallet'|'virtual_account',amount:Number(paymentAmount),status:tender==='cash'?'paid':'unknown',idempotencyKey:key,providerName:null,providerReference:providerReference.trim()||null,evidencePath:null,verificationSource:tender==='cash'?'cashier_recorded':null});
      const verifiedTotal=payment.verifiedTotal;
      if(tender!=='cash'){setNotice('Pembayaran non-tunai masuk status UNKNOWN dan belum dianggap lunas. Lakukan rekonsiliasi menggunakan catatan resmi merchant/bank sebelum stok berkurang.');setSelectedSale(null);setPaymentAmount('');setPaymentIdempotencyKey('');setProviderReference('');await load();return;}
      if(verifiedTotal<Number(selectedSale.amount_due)){
        setNotice(`Pembayaran parsial tercatat. Sisa yang harus diverifikasi: ${money(Number(selectedSale.amount_due)-verifiedTotal)}. Transaksi belum lunas dan stok belum berkurang.`);
        setPaymentAmount(String(Number(selectedSale.amount_due)-verifiedTotal));setPaymentIdempotencyKey(crypto.randomUUID());setProviderReference('');await load();return;
      }
      await finalizePosSale(supabase,selectedSale.id);
      setNotice(`Pembayaran transaksi ${selectedSale.transaction_number} tercatat, difinalisasi, dan dijurnal.`);setSelectedSale(null);setPaymentAmount('');setPaymentIdempotencyKey('');setProviderReference('');await load();
    }catch(e){setError(e instanceof Error?e.message:'Pembayaran belum dapat difinalisasi. Periksa status dan referensi pembayaran.');await load();}
    finally{setSaving(false);}
  }

  async function reconcilePayment(event:FormEvent){
    event.preventDefault();if(!supabase||!selectedUnknown)return;setSaving(true);setError('');setNotice('');
    try{
      if(!reconcileEvidence)throw new Error('Unggah bukti resmi bank/provider terlebih dahulu.');
      const evidencePath=await uploadFinancialEvidence(reconcileEvidence,'payment-reconciliation');
      const {data,error:rpcError}=await supabase.rpc('reconcile_unknown_sale_payment',{p_payment_id:selectedUnknown.id,p_resolution_status:reconcileForm.status,p_provider_reference:reconcileForm.reference.trim()||null,p_verification_source:reconcileForm.source,p_evidence_path:evidencePath,p_resolution_note:reconcileForm.note.trim(),p_idempotency_key:reconcileForm.key});
      if(rpcError)throw rpcError;
      const verified=Number(data?.verified_total||0), due=Number(data?.amount_due||0);
      if(reconcileForm.status==='paid'&&verified===due){
        await finalizePosSale(supabase,selectedUnknown.sale_id);
        setNotice('Pembayaran terverifikasi, transaksi difinalisasi, stok diposting, dan jurnal dibuat.');
      }else setNotice(`Rekonsiliasi tersimpan (${reconcileForm.status}). Total pembayaran terverifikasi: ${money(verified)} dari ${money(due)}.`);
      setSelectedUnknown(null);setReconcileEvidence(null);setReconcileForm({status:'paid',reference:'',source:'merchant_dashboard',evidence:'',note:'',key:crypto.randomUUID()});await load();
    }catch(e){setError(e instanceof Error?e.message:'Rekonsiliasi pembayaran gagal.');await load();}finally{setSaving(false);}
  }

  return <>
    <section className="welcome-row"><div><span className="eyebrow">TRANSACTION / SALES ENGINE</span><h1>Penjualan <em>toko.</em></h1><p>Transaksi tervalidasi server, pembayaran multi-tender, dan stok hanya berkurang setelah pembayaran terverifikasi.</p></div><button className="outline-button" onClick={()=>void load()}><RefreshCw size={15}/> Segarkan</button></section>
    <div className="preview-banner"><div className="preview-symbol"><ShieldCheck size={18}/></div><div><strong>Perhitungan dikendalikan database</strong><p>Brand 85% dan toko 15% dihitung dari harga awal. Diskon hanya mengurangi hak brand setelah persetujuan brand tervalidasi.</p></div><span className="preview-pill">PHASE 3</span></div>
    {error&&<div className="module-alert"><AlertCircle size={17}/><span>{error}</span></div>}{notice&&<div className="module-success"><CheckCircle2 size={17}/><span>{notice}</span></div>}
    {role==='cashier'&&<><section className="panel brand-panel"><div className="panel-heading"><div><span className="eyebrow">CASH DRAWER CONTROL</span><h2>Sesi kasir</h2></div><ShieldCheck size={19}/></div>
      {cashierSession?<><div className="form-note"><CheckCircle2 size={16}/><span>Sesi aktif sejak {formatDate(new Date(cashierSession.opened_at))}. Kas awal: <strong>{money(Number(cashierSession.opening_cash))}</strong>. Transaksi baru akan terikat pada sesi ini.</span></div><form className="data-form" onSubmit={closeCashierSession}><label>Kas fisik saat tutup (Rp) *<input required type="number" min="0" step="0.01" value={closingCash} onChange={e=>setClosingCash(e.target.value)} placeholder="Hitung uang tunai aktual"/></label><label>Catatan penutupan (opsional)<input maxLength={500} value={sessionNote} onChange={e=>setSessionNote(e.target.value)}/></label><div className="modal-actions"><span className="form-hint">Sesi tidak dapat ditutup jika masih ada penjualan menunggu pembayaran atau antrean offline yang belum diselesaikan.</span><button className="outline-button" disabled={sessionBusy||!closingCash}>{sessionBusy?'Memproses…':'Tutup sesi & hitung selisih'}</button></div></form></>:<form className="data-form" onSubmit={openCashierSession}><p className="form-hint">Belum ada sesi kasir aktif. Buka sesi sebelum membuat transaksi agar kas awal dan seluruh pembayaran tunai dapat direkonsiliasi.</p><label>Kas awal (Rp) *<input required type="number" min="0" step="0.01" value={openingCash} onChange={e=>setOpeningCash(e.target.value)} placeholder="Masukkan kas awal laci"/></label><label>Catatan pembukaan (opsional)<input maxLength={500} value={sessionNote} onChange={e=>setSessionNote(e.target.value)}/></label><div className="modal-actions"><button className="primary-button" disabled={sessionBusy||!outletId||!openingCash}>{sessionBusy?'Membuka…':'Buka sesi kasir'}</button></div></form>}
    </section></>}
    {role==='cashier'&&<><section className="panel brand-panel pos-offline-panel"><div className="panel-heading"><div><span className="eyebrow">RESILIENT POS</span><h2>Antrean & koneksi</h2></div>{online?<span className="status-active">ONLINE</span>:<span className="status-draft"><WifiOff size={13}/> OFFLINE</span>}</div><p className="form-hint">Antrean lokal berisi instruksi draft yang belum menjadi transaksi. Saat sinkronisasi, server memeriksa ulang sesi kasir, SKU, harga, stok, diskon, dan aturan bisnis. Konflik tidak dipaksakan.</p><div className="modal-actions"><span>{offlineIntents.length} antrean lokal · {offlineIntents.filter(x=>x.state==='conflict').length} konflik</span><button type="button" className="outline-button" onClick={()=>void exportOfflineQueue()}>Ekspor cadangan</button><label className="outline-button">Pulihkan cadangan<input type="file" accept="application/json,.json" onChange={importOfflineQueue} disabled={syncingOffline} style={{display:'none'}}/></label><button type="button" className="outline-button" onClick={()=>void syncOfflineDrafts()} disabled={!online||syncingOffline||offlineIntents.length===0}>{syncingOffline?'Memvalidasi…':'Sinkronkan & validasi server'}</button></div>{offlineIntents.map(intent=><div className="form-note" key={intent.id}><span><strong>{intent.clientTransactionId}</strong> · {intent.lines.length} baris · {intent.state==='conflict'?'KONFLIK':'MENUNGGU'}{intent.lastError?` — ${intent.lastError}`:''}</span>{intent.state==='conflict'&&<><button type="button" className="text-button" onClick={()=>restoreOfflineIntent(intent)}>Muat ke keranjang untuk koreksi</button><button type="button" className="text-button danger-text" onClick={()=>void discardOfflineIntent(intent.id)}>Hapus antrean</button></>}</div>)}</section></>}
    <div className="workspace-grid">
      {role==='cashier'&&<><section className="panel brand-panel"><div className="panel-heading"><div><span className="eyebrow">NEW TRANSACTION</span><h2>Buat transaksi</h2></div><ShoppingBag size={19}/></div>
      {loading?<div className="table-empty"><span className="loading-mark"/>Memuat katalog dan stok…</div>:<form className="data-form" onSubmit={createDraft}>
        <label className="barcode-input-label"><span><Barcode size={15}/> Pindai barcode / ketik kode lalu Enter</span><input value={barcodeValue} onChange={e=>setBarcodeValue(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addScannedBarcode(barcodeValue);}}} placeholder="Scan SKU barcode…" autoComplete="off" /></label>
        {cart.map((line,index)=><div className="variant-draft" key={line.key}><div className="variant-draft-title"><strong>Item {index+1}</strong>{cart.length>1&&<button type="button" className="text-button danger-text" onClick={()=>setCart(rows=>rows.filter(row=>row.key!==line.key))}>Hapus</button>}</div>
          <label>Produk / SKU *<select required value={line.variant_id} onChange={e=>updateLine(line.key,'variant_id',e.target.value)}><option value="">Pilih SKU</option>{variants.map(v=>{const price=activePrice(v.id);return <option key={v.id} value={v.id} disabled={!price||stockFor(v.id)<=0}>{productName.get(v.product_id)||'Produk'} · {v.variant_name} · {v.sku} · stok {stockFor(v.id)} · {price?money(Number(price.selling_price)):'tanpa harga'}</option>})}</select></label>
          <div className="form-two"><label>Jumlah *<input type="number" min="1" max="100" step="1" required value={line.quantity} onChange={e=>updateLine(line.key,'quantity',e.target.value)}/></label><label>Diskon (Rp)<input type="number" min="0" step="1" value={line.discount_amount} onChange={e=>updateLine(line.key,'discount_amount',e.target.value)}/></label></div>
          {Number(line.discount_amount)>0&&<label>ID persetujuan diskon brand *<input required value={line.discount_approval_id} onChange={e=>updateLine(line.key,'discount_approval_id',e.target.value)} placeholder="UUID persetujuan tersimpan"/></label>}
          <small className="form-hint">Stok tersedia: {line.variant_id?stockFor(line.variant_id):'—'} · Harga dan hak brand/toko akan divalidasi ulang di server.</small>
        </div>)}
        <button type="button" className="outline-button" onClick={addLine}><Plus size={15}/>Tambah item</button>
        <div className="form-note"><ShieldCheck size={16}/><span>{cashierSession?'Sesi kasir aktif. Draft belum mengurangi stok.':'Buka sesi kasir sebelum transaksi. '}Draft belum mengurangi stok. Transaksi baru mengurangi stok setelah total pembayaran diverifikasi dan finalisasi berhasil.</span></div>
        <div className="modal-actions"><strong>Subtotal perkiraan: {money(draftTotal)}</strong><button className="primary-button" disabled={saving||!cashierSession||!cart.some(line=>line.variant_id)}>{saving?'Memproses…':online?'Buat draft transaksi':'Simpan antrean offline'}</button></div>
      </form>}
    </section></>}
    {role==='owner'&&<section className="panel brand-panel"><div className="panel-heading"><div><span className="eyebrow">BRAND PROMOTION CONTROL</span><h2>Persetujuan diskon brand</h2></div><ShieldCheck size={19}/></div><form className="data-form" onSubmit={createDiscountApproval}><label>SKU yang disetujui *<select required value={approvalForm.variant_id} onChange={e=>setApprovalForm({...approvalForm,variant_id:e.target.value})}><option value="">Pilih SKU</option>{variants.map(v=><option key={v.id} value={v.id}>{productName.get(v.product_id)||'Produk'} · {v.sku}</option>)}</select></label><div className="form-two"><label>Batas diskon total (Rp) *<input required type="number" min="0.01" step="0.01" value={approvalForm.approved_discount} onChange={e=>setApprovalForm({...approvalForm,approved_discount:e.target.value})}/></label><label>Disetujui oleh brand *<input required value={approvalForm.approved_by_brand_name} onChange={e=>setApprovalForm({...approvalForm,approved_by_brand_name:e.target.value})}/></label></div><div className="form-two"><label>Berlaku mulai *<input required type="datetime-local" value={approvalForm.valid_from} onChange={e=>setApprovalForm({...approvalForm,valid_from:e.target.value})}/></label><label>Berlaku sampai<input type="datetime-local" value={approvalForm.valid_until} onChange={e=>setApprovalForm({...approvalForm,valid_until:e.target.value})}/></label></div><div className="form-two"><label>Nomor / referensi persetujuan *<input required value={approvalForm.approval_reference} onChange={e=>setApprovalForm({...approvalForm,approval_reference:e.target.value})}/></label><label>File bukti persetujuan *<input required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>setApprovalEvidence(e.target.files?.[0]||null)}/></label></div><div className="form-note"><ShieldCheck size={16}/><span>Persetujuan berlaku untuk SKU, nilai maksimum dan periode ini. Bukti diunggah langsung ke bucket privat organisasi dan path-nya dicatat pada approval.</span></div><div className="modal-actions"><span className="form-hint">Diskon di atas hak brand 85% akan ditolak server.</span><button className="primary-button" disabled={saving||!variants.length}>{saving?'Menyimpan…':'Catat persetujuan brand'}</button></div></form></section>}
    {role==='owner'&&<section className="panel brand-panel"><div className="panel-heading"><div><span className="eyebrow">PAYMENT RECONCILIATION</span><h2>Pembayaran menunggu verifikasi</h2></div><span className="preview-pill">{unknownPayments.length} UNKNOWN</span></div>
      {unknownPayments.length===0?<div className="table-empty">Tidak ada pembayaran non-tunai yang menunggu rekonsiliasi.</div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>TRANSAKSI</th><th>METODE</th><th>NOMINAL</th><th>REFERENSI</th><th>AKSI</th></tr></thead><tbody>{unknownPayments.map(x=><tr key={x.id}><td>{sales.find(s=>s.id===x.sale_id)?.transaction_number||x.sale_id.slice(0,8)}</td><td>{x.tender_type}</td><td>{money(Number(x.amount))}</td><td>{x.provider_reference||'Belum ada'}</td><td><button className="text-button" disabled={saving} onClick={()=>{setSelectedUnknown(x);setReconcileEvidence(null);setReconcileForm({status:'paid',reference:x.provider_reference||'',source:'merchant_dashboard',evidence:'',note:'',key:crypto.randomUUID()});}}>Rekonsiliasi</button></td></tr>)}</tbody></table></div>}
      <p className="form-hint">UNKNOWN bukan pembayaran lunas. Cocokkan dengan dashboard merchant, mutasi bank, atau batch terminal resmi. Screenshot pelanggan atau pernyataan lisan bukan bukti pembayaran.</p>
    </section>}
    <section className="panel brand-panel"><div className="panel-heading"><div><span className="eyebrow">TRANSACTION HISTORY</span><h2>Transaksi terbaru</h2></div><span className="preview-pill">50 TERBARU</span></div>
      {loading?<div className="table-empty">Memuat transaksi…</div>:sales.length===0?<div className="table-empty"><ShoppingBag size={22}/><strong>Belum ada transaksi</strong><span>Transaksi sah akan muncul di sini.</span></div>:<div className="table-wrap"><table className="data-table"><thead><tr><th>TRANSAKSI</th><th>WAKTU</th><th>TOTAL</th><th>STATUS</th><th>AKSI</th></tr></thead><tbody>{sales.map(s=><tr key={s.id}><td><strong>{s.transaction_number}</strong><small>Hak toko {money(Number(s.store_share))} · Brand {money(Number(s.brand_payable))}</small></td><td>{formatDate(new Date(s.created_at))}</td><td><strong>{money(Number(s.amount_due))}</strong></td><td><span className={s.status==='paid'?'status-active':'status-draft'}>{s.status} / {s.payment_state}</span></td><td>{s.status==='pending_payment'&&role==='cashier'&&<button className="text-button" onClick={()=>{setSelectedSale(s);setPaymentAmount(String(s.amount_due));setPaymentIdempotencyKey(crypto.randomUUID());}}>Catat pembayaran</button>}{s.status==='paid'&&s.payment_state==='paid'&&<button className="text-button" onClick={()=>void openReceipt(s)}>Lihat / cetak struk</button>}</td></tr>)}</tbody></table></div>}
    </section>
    </div>
    {selectedUnknown&&<div className="modal-backdrop"><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="reconcile-title"><div className="modal-heading"><div><span className="eyebrow">OWNER CONTROLLED RECONCILIATION</span><h2 id="reconcile-title">Rekonsiliasi pembayaran</h2><p>{selectedUnknown.tender_type} · {money(Number(selectedUnknown.amount))}</p></div><button className="icon-button" onClick={()=>setSelectedUnknown(null)} aria-label="Tutup">×</button></div><form className="data-form" onSubmit={reconcilePayment}><label>Hasil pemeriksaan<select value={reconcileForm.status} onChange={e=>setReconcileForm(x=>({...x,status:e.target.value}))}><option value="paid">Paid — dana terkonfirmasi</option><option value="failed">Failed — tidak ada pembayaran</option><option value="expired">Expired — kedaluwarsa</option><option value="reversed">Reversed — dana dibalikkan</option></select></label><label>Referensi bank/provider<input required={reconcileForm.status==='paid'} value={reconcileForm.reference} onChange={e=>setReconcileForm(x=>({...x,reference:e.target.value}))}/></label><label>Sumber resmi<select value={reconcileForm.source} onChange={e=>setReconcileForm(x=>({...x,source:e.target.value}))}><option value="merchant_dashboard">Dashboard merchant resmi</option><option value="bank_statement">Mutasi rekening bank</option><option value="edc_terminal_batch">Batch/settlement terminal EDC</option><option value="bank_confirmation">Konfirmasi bank tertulis</option></select></label><label>File bukti resmi *<input required type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>setReconcileEvidence(e.target.files?.[0]||null)}/></label><label>Catatan keputusan *<textarea required minLength={8} value={reconcileForm.note} onChange={e=>setReconcileForm(x=>({...x,note:e.target.value}))}/></label><div className="form-note"><ShieldCheck size={16}/><span>Hanya owner yang boleh menyelesaikan rekonsiliasi. File bukti akan diunggah ke storage privat organisasi; screenshot pelanggan tidak diterima sebagai konfirmasi dana.</span></div><div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setSelectedUnknown(null)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving}>{saving?'Menyimpan…':'Simpan rekonsiliasi'}</button></div></form></section></div>}
    {role==='cashier'&&selectedSale&&<div className="modal-backdrop"><section className="form-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title"><div className="modal-heading"><div><span className="eyebrow">PAYMENT VERIFICATION</span><h2 id="payment-title">Catat pembayaran</h2><p>{selectedSale.transaction_number} · {money(Number(selectedSale.amount_due))}</p></div><button className="icon-button" onClick={()=>setSelectedSale(null)} aria-label="Tutup">×</button></div><form className="data-form" onSubmit={recordPayment}><label>Metode pembayaran<select value={tender} onChange={e=>setTender(e.target.value)}><option value="cash">Tunai</option><option value="edc">EDC</option><option value="qris">QRIS</option><option value="bank_transfer">Transfer bank</option><option value="e_wallet">E-wallet</option><option value="virtual_account">Virtual account</option></select></label><label>Nominal terverifikasi (Rp)<input required type="number" min="0.01" step="0.01" value={paymentAmount} onChange={e=>setPaymentAmount(e.target.value)}/></label>{tender!=='cash'&&<><label>Nomor referensi / approval terminal *<input required value={providerReference} onChange={e=>setProviderReference(e.target.value)}/></label><p className="form-hint">Pembayaran ini akan disimpan sebagai UNKNOWN. Verifikasi dan bukti resmi dicatat pada tahap rekonsiliasi terpisah.</p></>}<div className="form-note"><ShieldCheck size={16}/><span>Jangan masukkan pembayaran QRIS/transfer berdasarkan screenshot pelanggan. Isi hanya setelah verifikasi pada kanal resmi. Jika status belum jelas, jangan tandai lunas; gunakan rekonsiliasi terlebih dahulu.</span></div><div className="modal-actions"><button type="button" className="outline-button" onClick={()=>setSelectedSale(null)} disabled={saving}>Batal</button><button className="primary-button" disabled={saving}><CreditCard size={15}/>{saving?'Menyimpan…':tender==='cash'?'Catat tunai & finalisasi':'Catat menunggu verifikasi'}</button></div></form></section></div>}
    {receiptSale&&<div className="modal-backdrop receipt-modal-backdrop"><section className="form-modal receipt-modal" role="dialog" aria-modal="true" aria-labelledby="receipt-title"><div className="modal-heading no-print"><div><span className="eyebrow">PAID TRANSACTION RECEIPT</span><h2 id="receipt-title">Struk transaksi</h2><p>Hanya transaksi paid yang dapat dicetak.</p></div><button className="icon-button" onClick={()=>setReceiptSale(null)} aria-label="Tutup">×</button></div>{receiptLoading?<div className="table-empty">Memuat bukti transaksi…</div>:<><div className="receipt-print-area"><div className="receipt-brand"><strong>BOGOR COLLECTIVE MARKET</strong><span>BUKTI TRANSAKSI</span></div><div className="receipt-meta"><span>No. transaksi</span><strong>{receiptSale.transaction_number}</strong><span>Tanggal</span><strong>{formatDate(new Date(receiptSale.created_at))}</strong><span>Status</span><strong>LUNAS / PAID</strong></div><div className="receipt-lines">{receiptLines.map((line,index)=><div className="receipt-line" key={`${line.sku_snapshot}-${index}`}><strong>{line.product_snapshot}</strong><span>{line.sku_snapshot} · {line.quantity} × {money(Number(line.original_unit_price))}</span><span>Diskon: {money(Number(line.discount_amount))}</span><b>{money(Number(line.customer_line_amount))}</b></div>)}</div><div className="receipt-total"><span>TOTAL DIBAYAR</span><strong>{money(Number(receiptSale.amount_due))}</strong></div><div className="receipt-lines"><strong>PEMBAYARAN</strong>{receiptPayments.map((payment,index)=><div className="receipt-payment" key={`${payment.tender_type}-${index}`}><span>{payment.tender_type.toUpperCase()} · {payment.status.toUpperCase()}</span><strong>{money(Number(payment.amount))}</strong>{payment.provider_reference&&<small>Ref: {payment.provider_reference}</small>}</div>)}</div><div className="receipt-footer">Terima kasih telah berbelanja.<br/>Simpan struk ini sebagai bukti transaksi.</div></div><div className="modal-actions no-print"><div className="receipt-print-controls"><span className="form-hint">Cetak tercatat: {receiptPrintCount} kali. {receiptPrintCount>0?'Cetak ulang wajib menyertakan alasan.':'Cetak pertama.'}</span>{receiptPrintCount>0&&<input value={receiptReprintReason} onChange={e=>setReceiptReprintReason(e.target.value)} minLength={8} maxLength={500} placeholder="Alasan cetak ulang (min. 8 karakter)"/>}</div><button className="primary-button" disabled={receiptPrinting||(receiptPrintCount>0&&receiptReprintReason.trim().length<8)} onClick={()=>void printReceipt()}><Printer size={15}/>{receiptPrinting?'Mencatat…':'Cetak struk'}</button></div></>}</section></div>}
  </>;
}
