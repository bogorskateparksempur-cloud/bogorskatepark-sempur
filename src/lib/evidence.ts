import { supabase } from './supabase';

const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const extensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
};

export async function uploadFinancialEvidence(file: File, purpose: 'discount-approval' | 'payment-reconciliation' | 'settlement' | 'provider-fee' | 'provider-fee-adjustment' | 'customer-refund' | 'expense'): Promise<string> {
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
  if (!allowedTypes.has(file.type)) throw new Error('Bukti harus berupa JPG, PNG, WebP, atau PDF.');
  if (file.size <= 0 || file.size > 15 * 1024 * 1024) throw new Error('Ukuran bukti maksimal 15 MB.');
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) throw new Error('Sesi pengguna tidak valid.');
  const { data: profile, error: profileError } = await supabase.from('user_profiles').select('organization_id').eq('user_id', authData.user.id).single();
  if (profileError || !profile?.organization_id) throw new Error('Organisasi pengguna tidak ditemukan.');
  const path = `${profile.organization_id}/${purpose}/${crypto.randomUUID()}.${extensions[file.type]}`;
  const { error } = await supabase.storage.from('financial-evidence').upload(path, file, { upsert: false, contentType: file.type });
  if (error) throw error;
  return path;
}
