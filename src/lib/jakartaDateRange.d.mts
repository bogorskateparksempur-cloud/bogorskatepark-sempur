export type JakartaRange = { start: string; end: string; startDate: string };
export function jakartaDayRange(now?: Date): JakartaRange;
export function jakartaPeriodRange(period?: 'week' | 'month' | 'year', now?: Date): JakartaRange;
export function jakartaDateKey(timestamp: string | Date): string;
