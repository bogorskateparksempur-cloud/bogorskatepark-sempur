export const MAX_RANGE_DAYS: number;

export type PeriodKey = 'today' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'thisYear';
export type DateRange = { from: string; to: string };
export type Bucket = 'day' | 'week' | 'month';

export function jakartaToday(now?: Date): string;
export function isIsoDate(value: unknown): value is string;
export function addDays(iso: string, delta: number): string;
export function daysBetween(from: string, to: string): number;
export const PERIOD_PRESETS: ReadonlyArray<{ key: PeriodKey; label: string }>;
export function periodPreset(key: PeriodKey, now?: Date): DateRange;
export function validateRange(from: string, to: string): { ok: boolean; message: string };
export function suggestBucket(from: string, to: string): Bucket;

export function toNumber(value: unknown): number | null;
export function formatCount(value: unknown): string;
export function formatDecimal(value: unknown, digits?: number): string;
export function formatPercent(value: unknown, digits?: number): string;
export function formatDays(value: unknown, digits?: number): string;
export function formatRupiah(value: unknown): string;

export const MOVEMENT_CLASSES: Readonly<Record<string, string>>;
export function movementClassLabel(value: string | null | undefined): string;
export const MOVEMENT_TYPE_LABELS: Readonly<Record<string, string>>;
export function movementTypeLabel(value: string | null | undefined): string;
export const JOURNAL_SOURCE_LABELS: Readonly<Record<string, string>>;
export function journalSourceLabel(value: string | null | undefined): string;
export function analyticsErrorMessage(error: unknown): string;

export function csvCell(value: unknown): string;
export function toCsv(headers: string[], rows: unknown[][]): string;
export function csvFileName(topic: string, from: string, to?: string): string;

export type KpiStatus = 'computed' | 'blocked';
export type KpiTab = 'sales' | 'inventory' | 'finance';
export type KpiEntry = {
  key: string;
  label: string;
  status: KpiStatus;
  tab: KpiTab;
  source: string | null;
  definition: string;
  formula: string;
  period: string;
  aggregation: string;
  emptyData: string;
  consignment: string;
  blockedReason?: string;
};
export const KPI_CATALOGUE: ReadonlyArray<KpiEntry>;
export const BLOCKED_KPI_KEYS: ReadonlyArray<string>;
