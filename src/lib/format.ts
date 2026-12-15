export function formatIDR(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', maximumFractionDigits: 0,
  }).format(value);
}

export function formatDate(value: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(value);
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Local calendar date (YYYY-MM-DD). Never use toISOString().slice(0, 10) for
 * business dates: it returns the UTC day, which is the previous day in WIB
 * between 00:00 and 07:00. */
export function localDateString(value: Date = new Date()): string {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
}

/** Local month (YYYY-MM) for <input type="month"> and period codes. */
export function localMonthString(value: Date = new Date()): string {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}`;
}

/** Local date and time (YYYY-MM-DDTHH:mm) for <input type="datetime-local">. */
export function localDateTimeInput(value: Date = new Date()): string {
  return `${localDateString(value)}T${pad2(value.getHours())}:${pad2(value.getMinutes())}`;
}
