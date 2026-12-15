export type OfflineSaleLine = {
  variant_id: string;
  quantity: number;
  discount_amount: number;
  discount_approval_id: string | null;
};

export type OfflineSaleIntent = {
  schemaVersion: 1;
  id: string;
  idempotencyKey: string;
  clientTransactionId: string;
  outletId: string;
  cashierSessionId: string;
  createdAt: string;
  lines: OfflineSaleLine[];
  state: 'pending' | 'conflict';
  lastError: string | null;
};

type OfflineSessionGuard = {
  sessionId: string;
  state: 'closing' | 'closed';
  updatedAt: string;
};

const DB_NAME = 'bcm-pos-offline';
const STORE_NAME = 'sale-intents';
const GUARD_STORE_NAME = 'session-guards';
const DB_VERSION = 3;
const CHANNEL_NAME = 'bcm-pos-offline-queue-v1';
// Close RPCs should complete quickly; five minutes avoids another tab clearing
// a live reservation while still recovering abandoned browser sessions.
const STALE_CLOSE_GUARD_MS = 5 * 60 * 1000;

export function createOfflineSaleIntent(input: {
  id?: string;
  outletId: string;
  cashierSessionId: string;
  lines: OfflineSaleLine[];
  createdAt?: string;
}): OfflineSaleIntent {
  if (!input.outletId || !input.cashierSessionId) throw new Error('Outlet dan sesi kasir wajib tersedia untuk antrean lokal.');
  if (!input.lines.length || input.lines.length > 50 || input.lines.some(line => !line.variant_id || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100 || !Number.isFinite(line.discount_amount) || line.discount_amount < 0)) {
    throw new Error('Baris transaksi lokal tidak valid.');
  }
  const ids = new Set(input.lines.map(line => line.variant_id));
  if (ids.size !== input.lines.length) throw new Error('SKU yang sama harus digabung sebelum disimpan ke antrean lokal.');
  const id = input.id || crypto.randomUUID();
  return {
    schemaVersion: 1,
    id,
    idempotencyKey: id,
    clientTransactionId: `BCM-${id}`,
    outletId: input.outletId,
    cashierSessionId: input.cashierSessionId,
    createdAt: input.createdAt || new Date().toISOString(),
    lines: input.lines.map(line => ({ ...line })),
    state: 'pending',
    lastError: null,
  };
}

function validateIntent(value: unknown): OfflineSaleIntent {
  if (!value || typeof value !== 'object') throw new Error('Format draft lokal tidak valid. Draft tidak dihapus.');
  const item = value as Partial<OfflineSaleIntent>;
  const valid = item.schemaVersion === 1 && typeof item.id === 'string' && item.id.length >= 16 &&
    item.idempotencyKey === item.id && typeof item.clientTransactionId === 'string' &&
    item.clientTransactionId === `BCM-${item.id}` && typeof item.outletId === 'string' &&
    typeof item.cashierSessionId === 'string' && typeof item.createdAt === 'string' &&
    Number.isFinite(Date.parse(item.createdAt)) && (item.state === 'pending' || item.state === 'conflict') &&
    (item.lastError === null || typeof item.lastError === 'string') && Array.isArray(item.lines) &&
    item.lines.length > 0 && item.lines.length <= 50 && item.lines.every(line =>
      !!line && typeof line.variant_id === 'string' && !!line.variant_id &&
      Number.isInteger(line.quantity) && line.quantity > 0 && line.quantity <= 100 &&
      Number.isFinite(line.discount_amount) && line.discount_amount >= 0 &&
      (line.discount_approval_id === null || typeof line.discount_approval_id === 'string'));
  if (!valid) throw new Error(`Draft lokal ${typeof item.id === 'string' ? item.id : '(ID tidak terbaca)'} tidak valid atau berasal dari versi yang tidak dikenal. Data dipertahankan; ekspor/periksa antrean sebelum tindakan manual.`);
  const variants = new Set(item.lines!.map(line => line.variant_id));
  if (variants.size !== item.lines!.length) throw new Error(`Draft lokal ${item.id} berisi SKU duplikat. Data dipertahankan untuk pemeriksaan.`);
  return item as OfflineSaleIntent;
}

function immutablePayload(intent: OfflineSaleIntent): string {
  const lines = [...intent.lines].map(line => ({
    variant_id: line.variant_id,
    quantity: line.quantity,
    discount_amount: Math.round(line.discount_amount * 100) / 100,
    discount_approval_id: line.discount_approval_id,
  })).sort((a, b) => a.variant_id.localeCompare(b.variant_id));
  return JSON.stringify({
    id: intent.id,
    idempotencyKey: intent.idempotencyKey,
    clientTransactionId: intent.clientTransactionId,
    outletId: intent.outletId,
    cashierSessionId: intent.cashierSessionId,
    createdAt: intent.createdAt,
    lines,
  });
}

function publishQueueChange(): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage({ type: 'queue-changed', at: Date.now() });
  channel.close();
}

export function subscribeOfflineQueue(listener: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = event => {
    if (event.data?.type === 'queue-changed') listener();
  };
  return () => channel.close();
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Penyimpanan lokal aman tidak tersedia di browser ini.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    request.onupgradeneeded = event => {
      const db = request.result;
      const tx = request.transaction;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(GUARD_STORE_NAME)) db.createObjectStore(GUARD_STORE_NAME, { keyPath: 'sessionId' });
      // Preserve and annotate v2 queue rows; never clear the store during upgrade.
      if ((event as IDBVersionChangeEvent).oldVersion < 3 && tx) {
        const store = tx.objectStore(STORE_NAME);
        const cursorRequest = store.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          const current = cursor.value as Record<string, unknown>;
          cursor.update({ ...current, schemaVersion: 1 });
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Database antrean lokal gagal dibuka.'));
    request.onblocked = () => { blocked = true; reject(new Error('Pembaruan penyimpanan antrean menunggu tab POS lama ditutup. Tutup tab POS lain lalu muat ulang.')); };
  });
}

export async function listOfflineSaleIntents(): Promise<OfflineSaleIntent[]> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        try {
          const intents = (request.result as unknown[]).map(validateIntent);
          intents.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
          resolve(intents);
        } catch (error) {
          reject(error instanceof Error ? error : new Error('Draft lokal gagal divalidasi. Data tidak dihapus.'));
        }
      };
      request.onerror = () => reject(request.error || new Error('Antrean lokal gagal dibaca.'));
    });
  } finally { db.close(); }
}

/**
 * Queue writes and session-close reservation share one IndexedDB read/write
 * transaction. Existing IDs cannot be overwritten with a different payload;
 * idempotency and client transaction IDs are unique within the local queue.
 */
export async function createOfflineQueueBackup(): Promise<string> {
  const db = await openDb();
  try {
    const rawIntents = await new Promise<unknown[]>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error || new Error('Data mentah antrean lokal gagal dibaca untuk cadangan.'));
    });
    const validationErrors = rawIntents.flatMap((item, index) => {
      try { validateIntent(item); return []; }
      catch (error) { return [`record[${index}]: ${error instanceof Error ? error.message : 'record tidak valid'}`]; }
    });
    // Export raw records even if one is unreadable; never discard the only copy
    // merely because the current client cannot interpret an older/corrupt row.
    return JSON.stringify({
      format: 'bcm-pos-offline-queue',
      formatVersion: 1,
      exportedAt: new Date().toISOString(),
      validationErrors,
      intents: rawIntents,
    }, null, 2);
  } finally { db.close(); }
}

export async function restoreOfflineQueueBackup(serialized: string): Promise<number> {
  if (typeof serialized !== 'string' || serialized.length > 2_000_000) {
    throw new Error('File cadangan antrean tidak valid atau melebihi batas 2 MB.');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(serialized); }
  catch { throw new Error('File cadangan antrean bukan JSON yang valid.'); }
  if (!parsed || typeof parsed !== 'object') throw new Error('Format cadangan antrean tidak dikenali.');
  const backup = parsed as { format?: unknown; formatVersion?: unknown; intents?: unknown };
  if (backup.format !== 'bcm-pos-offline-queue' || backup.formatVersion !== 1 || !Array.isArray(backup.intents) || backup.intents.length > 500) {
    throw new Error('Format/versi cadangan antrean tidak kompatibel. Tidak ada data yang diimpor.');
  }
  // Validate the entire payload before writing any row; then each write uses the
  // same immutable-ID guard as a normal queue operation.
  const intents = backup.intents.map(validateIntent);
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const intent of intents) {
    if (ids.has(intent.id) || keys.has(intent.idempotencyKey)) throw new Error('Cadangan berisi ID/idempotency key duplikat. Tidak ada data yang diimpor.');
    ids.add(intent.id);
    keys.add(intent.idempotencyKey);
  }
  let imported = 0;
  for (const intent of intents) {
    try { await saveOfflineSaleIntent(intent); imported++; }
    catch (error) {
      throw new Error(`Pemulihan berhenti setelah ${imported} dari ${intents.length} draft. Data yang sudah tersimpan dipertahankan. ${error instanceof Error ? error.message : 'Konflik penyimpanan lokal.'}`);
    }
  }
  return imported;
}

export async function saveOfflineSaleIntent(rawIntent: OfflineSaleIntent): Promise<void> {
  const intent = validateIntent(rawIntent);
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, GUARD_STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const allRequest = store.getAll();
      const guardRequest = tx.objectStore(GUARD_STORE_NAME).get(intent.cashierSessionId);
      let allLoaded = false;
      let guardLoaded = false;
      let rows: unknown[] = [];
      let guard: OfflineSessionGuard | undefined;
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        try { tx.abort(); } catch { /* transaction may already be inactive */ }
        reject(error instanceof Error ? error : new Error('Antrean lokal gagal disimpan.'));
      };
      const commit = () => {
        if (!allLoaded || !guardLoaded || settled) return;
        try {
          if (guard && (guard.state === 'closing' || guard.state === 'closed')) {
            fail(new Error('Sesi kasir sedang ditutup atau sudah ditutup. Draft offline baru tidak dapat ditambahkan.'));
            return;
          }
          const existingRows = rows.map(validateIntent);
          const sameId = existingRows.find(row => row.id === intent.id);
          if (sameId && immutablePayload(sameId) !== immutablePayload(intent)) {
            fail(new Error('ID draft lokal sudah terikat ke payload berbeda. Draft lama dipertahankan; buat identitas transaksi baru hanya setelah status lama diperiksa.'));
            return;
          }
          const duplicateIdentity = existingRows.find(row => row.id !== intent.id &&
            (row.idempotencyKey === intent.idempotencyKey || row.clientTransactionId === intent.clientTransactionId));
          if (duplicateIdentity) {
            fail(new Error(`Identitas antrean bertabrakan dengan draft ${duplicateIdentity.id}. Tidak ada data yang ditimpa.`));
            return;
          }
          const nextIntent = sameId?.state === 'conflict' && intent.state === 'pending'
            ? { ...intent, state: 'conflict' as const, lastError: sameId.lastError || intent.lastError }
            : intent;
          store.put(nextIntent);
        } catch (error) { fail(error); }
      };
      allRequest.onsuccess = () => { rows = allRequest.result as unknown[]; allLoaded = true; commit(); };
      guardRequest.onsuccess = () => { guard = guardRequest.result as OfflineSessionGuard | undefined; guardLoaded = true; commit(); };
      allRequest.onerror = () => fail(allRequest.error || new Error('Antrean lokal gagal diperiksa.'));
      guardRequest.onerror = () => fail(guardRequest.error || new Error('Status penguncian sesi gagal dibaca.'));
      tx.oncomplete = () => { if (!settled) { settled = true; publishQueueChange(); resolve(); } };
      tx.onerror = () => fail(tx.error || new Error('Antrean lokal gagal disimpan.'));
      tx.onabort = () => fail(tx.error || new Error('Penyimpanan antrean lokal dibatalkan.'));
    });
  } finally { db.close(); }
}

export async function beginOfflineSessionClose(sessionId: string): Promise<{ blockedCount: number }> {
  if (!sessionId) throw new Error('ID sesi kasir wajib tersedia untuk penguncian penutupan.');
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, GUARD_STORE_NAME], 'readwrite');
      const intentsRequest = tx.objectStore(STORE_NAME).getAll();
      const guardStore = tx.objectStore(GUARD_STORE_NAME);
      const guardRequest = guardStore.get(sessionId);
      let intents: unknown[] | undefined;
      let guard: OfflineSessionGuard | undefined;
      let guardLoaded = false;
      let prepared = false;
      let blockedCount = 0;
      let settled = false;
      const fail = (error: unknown) => { if (!settled) { settled = true; reject(error instanceof Error ? error : new Error('Pemeriksaan antrean gagal.')); } };
      const prepare = () => {
        if (prepared || !intents || !guardLoaded) return;
        prepared = true;
        if (guard && (guard.state === 'closing' || guard.state === 'closed')) {
          try { tx.abort(); } catch { /* transaction may already be inactive */ }
          fail(new Error('Penguncian penutupan sesi sudah aktif. Muat ulang status sesi sebelum mencoba lagi.'));
          return;
        }
        try { blockedCount = intents.map(validateIntent).filter(intent => intent.cashierSessionId === sessionId).length; }
        catch (error) { try { tx.abort(); } catch { /* noop */ } fail(error); return; }
        if (blockedCount === 0) guardStore.put({ sessionId, state: 'closing', updatedAt: new Date().toISOString() } satisfies OfflineSessionGuard);
      };
      intentsRequest.onsuccess = () => { intents = intentsRequest.result as unknown[]; prepare(); };
      guardRequest.onsuccess = () => { guard = guardRequest.result as OfflineSessionGuard | undefined; guardLoaded = true; prepare(); };
      intentsRequest.onerror = () => fail(intentsRequest.error || new Error('Antrean lokal gagal diperiksa.'));
      guardRequest.onerror = () => fail(guardRequest.error || new Error('Status penguncian sesi gagal diperiksa.'));
      tx.oncomplete = () => { if (!settled) { settled = true; resolve({ blockedCount }); } };
      tx.onerror = () => fail(tx.error || new Error('Pemeriksaan atomik antrean gagal.'));
      tx.onabort = () => fail(tx.error || new Error('Pemeriksaan atomik antrean dibatalkan.'));
    });
  } finally { db.close(); }
}

/** Recover only a stale `closing` reservation after server confirms OPEN. */
export async function recoverOfflineSessionClose(sessionId: string, serverStatus: 'open' | 'closed' | 'unknown'): Promise<void> {
  if (!sessionId) throw new Error('ID sesi kasir wajib tersedia untuk pemulihan penguncian.');
  if (serverStatus !== 'open') return;
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GUARD_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GUARD_STORE_NAME);
      const request = store.get(sessionId);
      request.onsuccess = () => {
        const guard = request.result as OfflineSessionGuard | undefined;
        const guardAgeMs = guard ? Date.now() - Date.parse(guard.updatedAt) : 0;
        if (guard?.state === 'closing' && Number.isFinite(guardAgeMs) && guardAgeMs >= STALE_CLOSE_GUARD_MS) store.delete(sessionId);
      };
      request.onerror = () => reject(request.error || new Error('Status penguncian sesi gagal dibaca saat pemulihan.'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Pemulihan penguncian sesi gagal.'));
      tx.onabort = () => reject(tx.error || new Error('Pemulihan penguncian sesi dibatalkan.'));
    });
  } finally { db.close(); }
}

export async function finalizeOfflineSessionClose(sessionId: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GUARD_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GUARD_STORE_NAME);
      const request = store.get(sessionId);
      request.onsuccess = () => {
        const guard = request.result as OfflineSessionGuard | undefined;
        if (guard?.state === 'closing') store.put({ ...guard, state: 'closed', updatedAt: new Date().toISOString() });
      };
      request.onerror = () => reject(request.error || new Error('Status penutupan sesi gagal diperbarui.'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Status penutupan sesi gagal disimpan.'));
      tx.onabort = () => reject(tx.error || new Error('Pembaruan status penutupan sesi dibatalkan.'));
    });
  } finally { db.close(); }
}

export async function cancelOfflineSessionClose(sessionId: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(GUARD_STORE_NAME, 'readwrite');
      const store = tx.objectStore(GUARD_STORE_NAME);
      const request = store.get(sessionId);
      request.onsuccess = () => {
        const guard = request.result as OfflineSessionGuard | undefined;
        if (guard?.state === 'closing') store.delete(sessionId);
      };
      request.onerror = () => reject(request.error || new Error('Status penguncian sesi gagal dibaca.'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Penguncian penutupan sesi gagal dibatalkan.'));
      tx.onabort = () => reject(tx.error || new Error('Pembatalan penguncian sesi dibatalkan.'));
    });
  } finally { db.close(); }
}

export async function removeOfflineSaleIntent(id: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => { publishQueueChange(); resolve(); };
      tx.onerror = () => reject(tx.error || new Error('Antrean lokal gagal dihapus.'));
      tx.onabort = () => reject(tx.error || new Error('Penghapusan antrean lokal dibatalkan.'));
    });
  } finally { db.close(); }
}
