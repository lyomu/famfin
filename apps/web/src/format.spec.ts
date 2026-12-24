import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cents,
  formatDate,
  formatDateTime,
  fromCents,
  money,
  percent,
  relativeDue,
  setDisplayCurrency,
  shiftMonth,
} from './format.ts';

test('dates are unambiguous and instants use the Nairobi day', () => {
  assert.equal(formatDate('2026-12-16'), '16 Dec 2026');
  assert.equal(formatDate('2026-12-16T22:30:00Z'), '17 Dec 2026');
  assert.equal(formatDateTime('2026-12-16T11:05:00Z'), '16 Dec 2026, 14:05');
  assert.equal(formatDate(null), '—');
  assert.equal(shiftMonth('2026-01-15', -1), '2025-12-01');
});

test('due dates read relative to today', () => {
  assert.equal(relativeDue('2026-12-24', '2026-12-24'), 'Due today');
  assert.equal(relativeDue('2026-12-29', '2026-12-24'), 'Due in 5 days');
  assert.equal(relativeDue('2026-12-21', '2026-12-24'), '3 days overdue');
});

test('money keeps negatives exact and only relabels the currency', () => {
  assert.equal(cents('-12.05'), -1205n);
  assert.equal(fromCents(-1205n), '-12.05');
  assert.equal(percent('50.00', '200.00'), 25);
  assert.equal(percent('1.00', '0.00'), 0);
  assert.equal(money('-1234567.50'), '-KES 1,234,567.50');
  setDisplayCurrency('USD');
  assert.equal(money('1250.00'), 'USD 1,250');
  setDisplayCurrency('KES');
});
