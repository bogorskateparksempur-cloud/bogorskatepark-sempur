function jakartaDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
}

function dateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function shiftCalendarDays({ year, month, day }, delta) {
  const shifted = new Date(Date.UTC(year, month - 1, day + delta));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

export function jakartaDayRange(now = new Date()) {
  const p = jakartaDateParts(now);
  const day = dateKey(p.year, p.month, p.day);
  const startDate = new Date(`${day}T00:00:00+07:00`);
  return { start: startDate.toISOString(), end: new Date(startDate.getTime() + 86400000).toISOString(), startDate: day };
}

export function jakartaPeriodRange(period = 'month', now = new Date()) {
  const p = jakartaDateParts(now);
  let start;
  if (period === 'week') start = shiftCalendarDays(p, -6);
  else if (period === 'year') start = { year: p.year, month: 1, day: 1 };
  else start = { year: p.year, month: p.month, day: 1 };
  const startKey = dateKey(start.year, start.month, start.day);
  return {
    start: new Date(`${startKey}T00:00:00+07:00`).toISOString(),
    end: new Date(now.getTime() + 1000).toISOString(),
    startDate: startKey,
  };
}

export function jakartaDateKey(timestamp) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(timestamp));
}
