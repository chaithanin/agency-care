// Shared date/currency formatters (UX-010). Replaces ~40 ad-hoc `fmtDate`/`money` helpers that
// mixed en-GB / th-TH within the same screen and used THB / ฿ / no-symbol inconsistently.
// One deterministic house style: dates en-GB (DD Mon YYYY, Gregorian), money "฿" + thousands sep.

const DATE_LOCALE = 'en-GB';

export function formatDate(input?: string | number | Date | null, opts?: Intl.DateTimeFormatOptions): string {
  if (!input) return '—';
  const d = new Date(input);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(DATE_LOCALE, opts ?? { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(input?: string | number | Date | null): string {
  if (!input) return '—';
  const d = new Date(input);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(DATE_LOCALE, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Baht currency. `฿1,234`. Pass decimals for satang. Null/NaN → "—". */
export function formatMoney(value?: number | string | null, decimals = 0): string {
  if (value == null || value === '') return '—';
  const n = typeof value === 'string' ? Number(value) : value;
  if (!isFinite(n as number)) return '—';
  return '฿' + (n as number).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Compact money for tight spaces: ฿1.2M / ฿46.9K. */
export function formatMoneyShort(value?: number | null): string {
  if (value == null || !isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1e6) return `฿${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `฿${(value / 1e3).toFixed(1)}K`;
  return '฿' + value.toLocaleString('en-US');
}
