/**
 * Stable BCM POS integration boundary.
 * External cashier clients must use the same authenticated Supabase project,
 * complete the contract handshake, and call these server RPCs rather than
 * writing transaction, inventory, payment, or journal tables directly.
 */

export const BCM_POS_CONTRACT_ID = 'bcm.pos' as const;
export const BCM_POS_CONTRACT_VERSION = 1 as const;
export const BCM_POS_MIN_SCHEMA_REVISION = 25 as const;

export type PosTender = 'cash' | 'edc' | 'qris' | 'bank_transfer' | 'e_wallet' | 'virtual_account';
export type PosPaymentStatus = 'pending' | 'authorized' | 'paid' | 'failed' | 'expired' | 'unknown';

export type PosSaleLineInput = {
  variant_id: string;
  quantity: number;
  discount_amount: number;
  discount_approval_id: string | null;
};

export type PosContract = {
  contract_id: typeof BCM_POS_CONTRACT_ID;
  contract_version: number;
  server_release: string;
  schema_revision: number;
  minimum_schema_revision: number;
  minimum_client_contract_version: number;
  business_rules: {
    brand_share_percent: number;
    store_share_percent: number;
    allocation_basis: string;
    offline_payment_allowed: boolean;
    offline_stock_mutation_allowed: boolean;
  };
  capabilities: string[];
  read_models: Record<string, string[]>;
  enums: Record<string, string[]>;
  required_rpcs: string[];
  retry_policy: {
    reuse_idempotency_key_after_timeout: boolean;
    never_generate_new_key_for_ambiguous_request: boolean;
    payload_mismatch_is_terminal: boolean;
    payment_must_not_be_replayed_with_modified_payload: boolean;
  };
};

type RpcResult = { data: unknown; error: unknown };
type RpcClient = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<RpcResult> };
type JsonRecord = Record<string, unknown>;

export class PosIntegrationError extends Error {
  readonly code: string | null;
  readonly retryable: boolean;
  readonly details: string | null;

  constructor(message: string, options: { code?: string | null; retryable?: boolean; details?: string | null } = {}) {
    super(message);
    this.name = 'PosIntegrationError';
    this.code = options.code ?? null;
    this.retryable = options.retryable ?? false;
    this.details = options.details ?? null;
  }
}

function asRecord(value: unknown, label: string): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PosIntegrationError(`Respons ${label} dari BCM tidak valid.`, { code: 'BCM_INVALID_RESPONSE' });
  }
  return value as JsonRecord;
}

function asText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new PosIntegrationError(`Respons BCM tidak menyertakan ${label}.`, { code: 'BCM_INVALID_RESPONSE' });
  }
  return value;
}

function asFiniteNumber(value: unknown, label: string): number {
  if (value === null || value === undefined || value === '') {
    throw new PosIntegrationError(`Respons BCM tidak menyertakan ${label}.`, { code: 'BCM_INVALID_RESPONSE' });
  }
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) {
    throw new PosIntegrationError(`Respons BCM memiliki ${label} yang tidak valid.`, { code: 'BCM_INVALID_RESPONSE' });
  }
  return number;
}

function errorText(error: unknown): { message: string; code: string | null; details: string | null } {
  if (error instanceof Error) return { message: error.message, code: null, details: null };
  const value = error && typeof error === 'object' ? error as JsonRecord : {};
  return {
    message: typeof value.message === 'string' ? value.message : 'Permintaan ke server BCM gagal.',
    code: typeof value.code === 'string' ? value.code : null,
    details: typeof value.details === 'string' ? value.details : null,
  };
}

function isTransient(message: string, code: string | null): boolean {
  if (code && /^(08|40|53|57P01|57P02|57P03)/.test(code)) return true;
  return /failed to fetch|network|fetch error|connection|timed? ?out|offline|temporar|gateway|502|503|504/i.test(message);
}

async function callRpc(client: RpcClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  let result: RpcResult;
  try {
    result = await client.rpc(name, args);
  } catch (error) {
    const normalized = errorText(error);
    throw new PosIntegrationError(normalized.message, {
      code: normalized.code,
      details: normalized.details,
      retryable: isTransient(normalized.message, normalized.code),
    });
  }
  if (result.error) {
    const normalized = errorText(result.error);
    throw new PosIntegrationError(normalized.message, {
      code: normalized.code,
      details: normalized.details,
      retryable: isTransient(normalized.message, normalized.code),
    });
  }
  return result.data;
}

export function validateSaleLines(lines: PosSaleLineInput[]): void {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 50) {
    throw new PosIntegrationError('Transaksi harus memiliki 1–50 baris produk.', { code: 'BCM_INVALID_REQUEST' });
  }
  const variants = new Set<string>();
  for (const line of lines) {
    if (!line || typeof line.variant_id !== 'string' || !line.variant_id.trim()) {
      throw new PosIntegrationError('Setiap baris wajib memiliki variant_id.', { code: 'BCM_INVALID_REQUEST' });
    }
    if (variants.has(line.variant_id)) {
      throw new PosIntegrationError('SKU duplikat harus digabung menjadi satu baris sebelum dikirim.', { code: 'BCM_DUPLICATE_SKU' });
    }
    variants.add(line.variant_id);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100) {
      throw new PosIntegrationError('Jumlah produk harus bilangan bulat 1–100.', { code: 'BCM_INVALID_REQUEST' });
    }
    if (!Number.isFinite(line.discount_amount) || line.discount_amount < 0) {
      throw new PosIntegrationError('Nilai diskon tidak valid.', { code: 'BCM_INVALID_REQUEST' });
    }
    if (line.discount_approval_id !== null && typeof line.discount_approval_id !== 'string') {
      throw new PosIntegrationError('ID persetujuan diskon tidak valid.', { code: 'BCM_INVALID_REQUEST' });
    }
  }
}

export async function getPosIntegrationContract(client: RpcClient): Promise<PosContract> {
  const data = asRecord(await callRpc(client, 'get_pos_integration_contract', {}), 'kontrak POS');
  const contractId = asText(data.contract_id, 'contract_id');
  const contractVersion = asFiniteNumber(data.contract_version, 'contract_version');
  const schemaRevision = asFiniteNumber(data.schema_revision, 'schema_revision');
  const minimumSchemaRevision = asFiniteNumber(data.minimum_schema_revision, 'minimum_schema_revision');
  const minimumClientVersion = asFiniteNumber(data.minimum_client_contract_version, 'minimum_client_contract_version');
  if (contractId !== BCM_POS_CONTRACT_ID || contractVersion !== BCM_POS_CONTRACT_VERSION ||
      schemaRevision < BCM_POS_MIN_SCHEMA_REVISION || minimumSchemaRevision > schemaRevision || minimumSchemaRevision < BCM_POS_MIN_SCHEMA_REVISION || minimumClientVersion > BCM_POS_CONTRACT_VERSION) {
    throw new PosIntegrationError(
      `Backend kasir tidak kompatibel (contract ${contractId} v${contractVersion}, schema ${schemaRevision}). Diperlukan BCM POS contract v${BCM_POS_CONTRACT_VERSION} dan schema minimal ${BCM_POS_MIN_SCHEMA_REVISION}.`,
      { code: 'BCM_CONTRACT_MISMATCH' },
    );
  }
  const rules = asRecord(data.business_rules, 'business_rules');
  if (asFiniteNumber(rules.brand_share_percent, 'brand_share_percent') !== 85 ||
      asFiniteNumber(rules.store_share_percent, 'store_share_percent') !== 15) {
    throw new PosIntegrationError('Aturan alokasi BCM tidak cocok. Operasi kasir dihentikan demi keamanan.', { code: 'BCM_BUSINESS_RULE_MISMATCH' });
  }
  if (!Array.isArray(data.capabilities) || !Array.isArray(data.required_rpcs) || !data.read_models || typeof data.read_models !== 'object' || !data.enums || typeof data.enums !== 'object') {
    throw new PosIntegrationError('Metadata kemampuan backend BCM tidak lengkap.', { code: 'BCM_INVALID_CONTRACT' });
  }
  const requiredReadModels: Record<string, string[]> = {
    outlets: ['id','is_active'],
    products: ['id','product_name','is_active'],
    product_variants: ['id','sku','barcode','variant_name','is_active','product_id','brand_id'],
    product_prices: ['variant_id','selling_price','effective_from','effective_until'],
    sellable_inventory_balances: ['variant_id','outlet_id','available_qty'],
    cashier_sessions: ['id','outlet_id','cashier_user_id','opening_cash','opened_at','status'],
    sales: ['id','outlet_id','cashier_user_id','cashier_session_id','transaction_number','status','payment_state','amount_due','created_at','store_share','brand_payable'],
    unresolved_sale_payment_attempts: ['id','sale_id','tender_type','amount','provider_reference','created_at'],
    sale_lines: ['id','sale_id','variant_id','brand_id','sku_snapshot','product_snapshot','quantity','original_unit_price','discount_amount','customer_line_amount'],
    sale_payments: ['id','sale_id','tender_type','amount','provider_reference','status','created_at'],
    sale_receipt_print_events: ['id','sale_id'],
  };
  const readModels = data.read_models as Record<string, unknown>;
  for (const [model, columns] of Object.entries(requiredReadModels)) {
    const advertised = readModels[model];
    if (!Array.isArray(advertised) || columns.some(column => !advertised.includes(column))) {
      throw new PosIntegrationError(`Read model ${model} tidak kompatibel atau kolom wajib tidak tersedia.`, { code: 'BCM_READ_MODEL_MISMATCH' });
    }
  }
  const enums = data.enums as Record<string, unknown>;
  const requiredEnums: Record<string, string[]> = {
    payment_tenders: ['cash','edc','qris','bank_transfer','e_wallet','virtual_account'],
    payment_statuses: ['pending','authorized','paid','failed','expired','unknown','reversed','refund_pending','refunded'],
    sale_statuses: ['pending_payment','paid','cancelled','reversal_pending','reversed'],
    payment_states: ['pending','authorized','paid','unknown','failed','expired','reversed','refund_pending','refunded'],
    cashier_session_statuses: ['open','closed'],
  };
  for (const [name, values] of Object.entries(requiredEnums)) {
    const advertised = enums[name];
    if (!Array.isArray(advertised) || values.some(value => !advertised.includes(value))) {
      throw new PosIntegrationError(`Enum ${name} tidak kompatibel dengan kontrak BCM.`, { code: 'BCM_ENUM_MISMATCH' });
    }
  }
  const requiredRpcs = ['get_pos_integration_contract','open_cashier_session','close_cashier_session','create_sale_draft_pos','record_sale_payment','finalize_paid_sale','reconcile_unknown_sale_payment','record_sale_receipt_print'];
  const advertisedRpcs = data.required_rpcs.filter((item): item is string => typeof item === 'string');
  const missingRpcs = requiredRpcs.filter((item) => !advertisedRpcs.includes(item));
  if (missingRpcs.length) throw new PosIntegrationError(`Backend BCM tidak mengiklankan RPC wajib: ${missingRpcs.join(', ')}.`, { code: 'BCM_CAPABILITY_MISMATCH' });
  if (rules.offline_payment_allowed !== false || rules.offline_stock_mutation_allowed !== false) {
    throw new PosIntegrationError('Backend mengiklankan kemampuan transaksi offline yang tidak diizinkan oleh BCM.', { code: 'BCM_BUSINESS_RULE_MISMATCH' });
  }
  const retryPolicy = asRecord(data.retry_policy, 'retry_policy');
  if (retryPolicy.reuse_idempotency_key_after_timeout !== true || retryPolicy.never_generate_new_key_for_ambiguous_request !== true || retryPolicy.payload_mismatch_is_terminal !== true || retryPolicy.payment_must_not_be_replayed_with_modified_payload !== true) {
    throw new PosIntegrationError('Kebijakan retry backend tidak kompatibel dengan keamanan transaksi BCM.', { code: 'BCM_INVALID_CONTRACT' });
  }
  const requiredCapabilities = [
    'single_active_store_per_organization',
    'cashier_session_scoping',
    'sale_draft_idempotency_payload_binding',
    'payment_idempotency_payload_binding',
    'cross_table_provider_reference_guard',
    'provider_reference_update_guard',
    'finalization_replay_after_session_close',
    'atomic_stock_and_journal_finalization',
    'offline_draft_only',
  ];
  const capabilities = data.capabilities.filter((item): item is string => typeof item === 'string');
  const missing = requiredCapabilities.filter((item) => !capabilities.includes(item));
  if (missing.length) {
    throw new PosIntegrationError(`Backend BCM belum menyediakan kemampuan wajib: ${missing.join(', ')}.`, { code: 'BCM_CAPABILITY_MISMATCH' });
  }
  return data as unknown as PosContract;
}

export async function createPosSaleDraft(client: RpcClient, input: {
  outletId: string;
  clientTransactionId: string;
  idempotencyKey: string;
  cashierSessionId: string;
  lines: PosSaleLineInput[];
}): Promise<{ saleId: string; transactionNumber: string; status: string; paymentState: string; replayed: boolean }> {
  validateSaleLines(input.lines);
  if (!input.outletId || !input.cashierSessionId || typeof input.idempotencyKey !== 'string' || input.idempotencyKey.trim().length < 16 || typeof input.clientTransactionId !== 'string' || input.clientTransactionId.trim().length < 8) {
    throw new PosIntegrationError('Identitas outlet, sesi, transaksi, atau idempotency key tidak valid.', { code: 'BCM_INVALID_REQUEST' });
  }
  const data = asRecord(await callRpc(client, 'create_sale_draft_pos', {
    p_outlet_id: input.outletId,
    p_client_transaction_id: input.clientTransactionId,
    p_idempotency_key: input.idempotencyKey,
    p_lines: input.lines,
    p_cashier_session_id: input.cashierSessionId,
  }), 'draft transaksi');
  return {
    saleId: asText(data.sale_id, 'sale_id'),
    transactionNumber: asText(data.transaction_number, 'transaction_number'),
    status: asText(data.status, 'status'),
    paymentState: asText(data.payment_state, 'payment_state'),
    replayed: typeof data.replayed === 'boolean' ? data.replayed : (() => { throw new PosIntegrationError('Respons BCM tidak menyertakan status replay.', { code: 'BCM_INVALID_RESPONSE' }); })(),
  };
}

export async function recordPosPayment(client: RpcClient, input: {
  saleId: string;
  tender: PosTender;
  amount: number;
  status: PosPaymentStatus;
  idempotencyKey: string;
  providerName?: string | null;
  providerReference?: string | null;
  evidencePath?: string | null;
  verificationSource?: string | null;
}): Promise<{ saleId: string; paymentId: string; verifiedTotal: number; amountDue: number; paymentState: string; replayed: boolean }> {
  const tenders: PosTender[] = ['cash','edc','qris','bank_transfer','e_wallet','virtual_account'];
  const statuses: PosPaymentStatus[] = ['pending','authorized','paid','failed','expired','unknown'];
  if (!input.saleId || !tenders.includes(input.tender) || !statuses.includes(input.status) || !Number.isFinite(input.amount) || input.amount <= 0 || typeof input.idempotencyKey !== 'string' || input.idempotencyKey.trim().length < 16) {
    throw new PosIntegrationError('Sale, nominal, atau idempotency key pembayaran tidak valid.', { code: 'BCM_INVALID_REQUEST' });
  }
  const data = asRecord(await callRpc(client, 'record_sale_payment', {
    p_sale_id: input.saleId,
    p_tender_type: input.tender,
    p_amount: input.amount,
    p_status: input.status,
    p_idempotency_key: input.idempotencyKey,
    p_provider_name: input.providerName ?? null,
    p_provider_reference: input.providerReference ?? null,
    p_evidence_path: input.evidencePath ?? null,
    p_verification_source: input.verificationSource ?? null,
  }), 'pembayaran');
  return {
    saleId: asText(data.sale_id, 'sale_id'),
    paymentId: asText(data.payment_id, 'payment_id'),
    verifiedTotal: asFiniteNumber(data.verified_total, 'verified_total'),
    amountDue: asFiniteNumber(data.amount_due, 'amount_due'),
    paymentState: asText(data.payment_state, 'payment_state'),
    replayed: typeof data.replayed === 'boolean' ? data.replayed : (() => { throw new PosIntegrationError('Respons BCM tidak menyertakan status replay pembayaran.', { code: 'BCM_INVALID_RESPONSE' }); })(),
  };
}

export async function finalizePosSale(client: RpcClient, saleId: string): Promise<{ saleId: string; status: 'paid'; replayed: boolean }> {
  if (!saleId) throw new PosIntegrationError('Sale ID wajib tersedia untuk finalisasi.', { code: 'BCM_INVALID_REQUEST' });
  const data = asRecord(await callRpc(client, 'finalize_paid_sale', { p_sale_id: saleId }), 'finalisasi');
  const status = asText(data.status, 'status');
  if (status !== 'paid') throw new PosIntegrationError('Server belum mengonfirmasi transaksi berstatus paid.', { code: 'BCM_FINALIZATION_UNCONFIRMED' });
  if (typeof data.replayed !== 'boolean') throw new PosIntegrationError('Respons finalisasi tidak menyertakan status replay.', { code: 'BCM_INVALID_RESPONSE' });
  return { saleId: asText(data.sale_id, 'sale_id'), status: 'paid', replayed: data.replayed };
}
