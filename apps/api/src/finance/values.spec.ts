import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  calendarDate,
  dateString,
  money,
  moneyString,
  monthOf,
  nairobiToday,
  nextMonth,
} from './values.js';

const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as { status?: number }).status ?? 'other';
  }
};

describe('money()', () => {
  test('accepts positive decimals with at most 2 places and 12 integer digits', () => {
    for (const v of ['0.01', '1', '5.5', '007.50', '999999999999.99', '100.00']) {
      assert.doesNotThrow(() => money(v), v);
    }
    assert.equal(moneyString(money('5.5')), '5.50');
    assert.equal(moneyString(money('007.50')), '7.50');
  });
  test('rejects zero, negatives, exponents, extra places, whitespace and non-ASCII digits', () => {
    for (const v of [
      '0',
      '0.00',
      '-1',
      '1e3',
      '1.234',
      '',
      ' 5',
      '5 ',
      '5.',
      '.5',
      '1,000',
      '१२३',
      '1234567890123',
      'NaN',
    ]) {
      assert.equal(
        code(() => money(v)),
        400,
        JSON.stringify(v),
      );
    }
  });
  test('allocations may be zero but not negative (positive=false)', () => {
    assert.equal(moneyString(money('0', false)), '0.00');
    assert.equal(
      code(() => money('-0.01', false)),
      400,
    );
  });
  test('decimal arithmetic is exact where binary floats are not', () => {
    assert.equal(moneyString(money('0.1').plus(money('0.2'))), '0.30');
    assert.notEqual(0.1 + 0.2, 0.3, 'sanity: plain numbers would drift');
    let total = money('0.10');
    for (let i = 0; i < 9; i++) total = total.plus(money('0.10'));
    assert.equal(moneyString(total), '1.00');
  });
});

describe('calendarDate()', () => {
  test('accepts real dates in range, including leap days and the limits', () => {
    for (const v of ['2000-01-01', '2028-02-29', '2100-12-31', '2026-11-30']) {
      assert.equal(dateString(calendarDate(v)), v);
    }
  });
  test('rejects impossible, malformed and out-of-range dates', () => {
    for (const v of [
      '2026-02-30',
      '2027-02-29',
      '2100-02-29',
      '1999-12-31',
      '2101-01-01',
      '2026-13-01',
      '2026-00-10',
      '2026-11-31',
      '2026-1-01',
      '26-11-01',
      '2026/11/01',
      '',
      'today',
    ]) {
      assert.equal(
        code(() => calendarDate(v)),
        400,
        v,
      );
    }
  });
  test('first=true requires the first day of a month', () => {
    assert.doesNotThrow(() => calendarDate('2026-11-01', true));
    assert.equal(
      code(() => calendarDate('2026-11-02', true)),
      400,
    );
  });
  test('is timezone independent: always UTC midnight of the stated day', () => {
    assert.equal(calendarDate('2026-11-30').toISOString(), '2026-11-30T00:00:00.000Z');
  });
});

describe('Nairobi calendar', () => {
  test('rolls over at 21:00 UTC (UTC+3, no DST)', () => {
    assert.equal(nairobiToday(new Date('2026-10-31T20:59:59.999Z')), '2026-10-31');
    assert.equal(nairobiToday(new Date('2026-10-31T21:00:00.000Z')), '2026-11-01');
    assert.equal(monthOf(nairobiToday(new Date('2026-11-30T21:00:00Z'))), '2026-12-01');
    assert.equal(nairobiToday(new Date('2026-06-15T00:00:00Z')), '2026-06-15');
  });
  test('year and leap-day boundaries', () => {
    assert.equal(nairobiToday(new Date('2026-12-31T21:00:00Z')), '2027-01-01');
    assert.equal(nairobiToday(new Date('2028-02-29T20:59:59Z')), '2028-02-29');
    assert.equal(nairobiToday(new Date('2028-02-29T21:00:00Z')), '2028-03-01');
    assert.equal(nairobiToday(new Date('2027-02-28T21:00:00Z')), '2027-03-01');
  });
  test('nextMonth handles December and the 2100 limit', () => {
    assert.equal(nextMonth('2026-11-01'), '2026-12-01');
    assert.equal(nextMonth('2026-12-01'), '2027-01-01');
    assert.equal(nextMonth('2100-12-01'), '2101-01-01');
    assert.equal(nextMonth('2028-02-01'), '2028-03-01');
  });
});
