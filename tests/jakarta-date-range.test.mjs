import test from 'node:test';
import assert from 'node:assert/strict';
import { jakartaDayRange, jakartaPeriodRange, jakartaDateKey } from '../src/lib/jakartaDateRange.mjs';

test('daily and period boundaries use Asia/Jakarta calendar dates', () => {
  const now = new Date('2026-12-16T02:00:00.000Z'); // 09:00 Jakarta
  assert.deepEqual(jakartaDayRange(now), {
    start: '2026-12-15T17:00:00.000Z', end: '2026-12-16T17:00:00.000Z', startDate: '2026-12-16',
  });
  assert.equal(jakartaPeriodRange('week', now).start, '2026-12-09T17:00:00.000Z');
  assert.equal(jakartaPeriodRange('month', now).start, '2026-11-30T17:00:00.000Z');
  assert.equal(jakartaPeriodRange('year', now).start, '2025-12-31T17:00:00.000Z');
});

test('paid transaction date grouping is stable in Jakarta timezone', () => {
  assert.equal(jakartaDateKey('2026-12-15T17:30:00.000Z'), '2026-12-16');
});
