const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;
const NAIROBI = 3 * 3_600_000; // UTC+3, no daylight saving

/** Calendar dates pass through; instants are shown as the Nairobi day they fall on. */
const nairobi = (value: string) =>
  value.length === 10
    ? new Date(`${value}T00:00:00Z`)
    : new Date(new Date(value).getTime() + NAIROBI);

/** "16 Dec 2026" */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = nairobi(value);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "16 Dec 2026, 14:05" (Nairobi time) */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return `${formatDate(value)}, ${nairobi(value).toISOString().slice(11, 16)}`;
}

/** "December 2026" or, short, "Dec". */
export function formatMonth(value: string, short = false): string {
  const month = Number(value.slice(5, 7)) - 1;
  if (short) return MONTHS[month]!;
  const long = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });
  return `${long.format(new Date(Date.UTC(2026, month, 1)))} ${value.slice(0, 4)}`;
}

/** Whole days from `today` to `date` (both YYYY-MM-DD); negative when past. */
export const daysUntil = (date: string, today: string) =>
  Math.round((Date.parse(date) - Date.parse(today)) / DAY);

export function relativeDue(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  if (days === -1) return '1 day overdue';
  return days > 0 ? `Due in ${days} days` : `${-days} days overdue`;
}

/** Month `offset` months from a YYYY-MM-DD, as the first of that month. */
export function shiftMonth(month: string, offset: number): string {
  const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 10);
}

/** Exact decimal string to integer cents; never goes through a float. */
export function cents(amount: string): bigint {
  const negative = amount.startsWith('-');
  const [whole = '0', fraction = ''] = amount.replace('-', '').split('.');
  const value = BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

export function fromCents(value: bigint): string {
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Whole percent of `total`, truncated; 0 when there is no total. */
export function percent(amount: string, total: string): number {
  const whole = cents(total);
  return whole > 0n ? Number((cents(amount) * 100n) / whole) : 0;
}

export function formatAmount(amount: string, currency: string): string {
  const negative = amount.startsWith('-');
  const [whole = '0', decimal = '00'] = amount.replace('-', '').split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${currency} ${grouped}${decimal === '00' ? '' : `.${decimal}`}`;
}

let displayCurrency = 'KES';
/** Platform-wide label for household amounts. Nothing is converted; billing is always KES. */
export const setDisplayCurrency = (currency: string | undefined) => {
  displayCurrency = currency === 'USD' ? 'USD' : 'KES';
};
export const currencyCode = () => displayCurrency;
/** Household money in the platform display currency. */
export const money = (amount: string) => formatAmount(amount, displayCurrency);
