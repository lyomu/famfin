import { Prisma } from '@famfin/db';
import { ApiError } from '../common/errors.js';

const invalid = (field: string, message: string) =>
  new ApiError(400, 'validation_failed', message, [{ field, message }]);

export function money(value: string, positive = true, field = 'amount'): Prisma.Decimal {
  const message = positive
    ? 'Enter an amount above 0 with at most 2 decimal places.'
    : 'Enter an amount of 0 or more with at most 2 decimal places.';
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) throw invalid(field, message);
  const decimal = new Prisma.Decimal(value);
  if (positive ? decimal.lte(0) : decimal.lt(0)) throw invalid(field, message);
  return decimal;
}
export const moneyString = (value: Prisma.Decimal) => value.toFixed(2);
export const dateString = (date: Date) => date.toISOString().slice(0, 10);
export function calendarDate(value: string, first = false, field = 'date'): Date {
  const message = first
    ? 'Enter the first day of a month between 2000 and 2100 (YYYY-MM-01).'
    : 'Enter a real date between 2000-01-01 and 2100-12-31 (YYYY-MM-DD).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01' || value > '2100-12-31')
    throw invalid(field, message);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    dateString(date) !== value ||
    (first && !value.endsWith('-01'))
  )
    throw invalid(field, message);
  return date;
}
export function nairobiToday(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
export function nextMonth(month: string): string {
  const date = calendarDate(month, true);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return dateString(date);
}
