/**
 * Working out what "the period before this one" actually is (owner, 2026-10-06 — compare
 * month-over-month and year-over-year).
 *
 * Every range report can now be asked for a second period and show the difference. The hard part is
 * not the subtraction, it is deciding WHICH earlier period a reader means, and the answer depends on
 * the range they are looking at:
 *
 *   - A whole calendar month compared to "the previous period" means the PREVIOUS CALENDAR MONTH.
 *     Shifting such a range back by its own length gives 1–31 August for September, which is right
 *     by luck, and 1–28 February for March, which is wrong by three days and silently so.
 *   - A rolling window (the last 30 days) means the 30 days before it. Shifting by a calendar month
 *     there would overlap or leave a gap depending on the month.
 *
 * So a whole-calendar-month range shifts by months and everything else shifts by its own length.
 * Which rule applied is returned alongside the range, so the screen can say so rather than leaving
 * the reader to assume.
 *
 * Year-over-year is the same dates one year earlier, with one real edge: 29 February has no
 * counterpart in a non-leap year. It clamps to 28 February rather than rolling into 1 March, so a
 * February comparison never silently includes a day from another month.
 */

export type CompareMode = 'previous' | 'yearAgo';

export interface DateRange {
  /** ISO yyyy-mm-dd, inclusive. */
  from: string;
  /** ISO yyyy-mm-dd, inclusive. */
  to: string;
}

export interface ComparedRange extends DateRange {
  /** How the earlier range was derived, so the screen can label it honestly. */
  basis: 'calendar-month' | 'same-length' | 'calendar-year';
  /** A short phrase for the UI, e.g. "1–30 Sep 2026". */
  label: string;
}

const MS_DAY = 86_400_000;

const parse = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
};

const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Days in a month, 1-indexed month. Handles leap years. */
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Inclusive day count — the way someone reading "Last 30 days" counts it. */
export function lengthInDays(r: DateRange): number {
  const a = Date.parse(`${r.from}T00:00:00Z`);
  const b = Date.parse(`${r.to}T00:00:00Z`);
  return Math.round((b - a) / MS_DAY) + 1;
}

/** True when the range is exactly one whole calendar month, first day to last day. */
export function isWholeCalendarMonth(r: DateRange): boolean {
  const f = parse(r.from);
  const t = parse(r.to);
  return f.y === t.y && f.m === t.m && f.d === 1 && t.d === daysInMonth(f.y, f.m);
}

/** Shift a yyyy-mm period by whole months. Used by the reports that take a period, not a range. */
export function shiftPeriod(period: string, months: number): string {
  const [y, m] = period.split('-').map(Number);
  const zero = y * 12 + (m - 1) + months;
  return `${String(Math.floor(zero / 12)).padStart(4, '0')}-${String((zero % 12) + 1).padStart(2, '0')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1–30 Sep 2026", or "14 Sep 2026" for a single day. The dash is an en dash, not a hyphen. */
export function labelRange(r: DateRange): string {
  const f = parse(r.from);
  const t = parse(r.to);
  if (r.from === r.to) return `${f.d} ${MONTHS[f.m - 1]} ${f.y}`;
  if (f.y === t.y && f.m === t.m) return `${f.d}–${t.d} ${MONTHS[f.m - 1]} ${f.y}`;
  if (f.y === t.y) return `${f.d} ${MONTHS[f.m - 1]} – ${t.d} ${MONTHS[t.m - 1]} ${f.y}`;
  return `${f.d} ${MONTHS[f.m - 1]} ${f.y} – ${t.d} ${MONTHS[t.m - 1]} ${t.y}`;
}

/** Shift one ISO date back by whole years, clamping 29 Feb to 28 Feb in a non-leap year. */
function yearsBack(isoDate: string, years: number): string {
  const { y, m, d } = parse(isoDate);
  const ty = y - years;
  return iso(ty, m, Math.min(d, daysInMonth(ty, m)));
}

/** Shift one ISO date back by whole months, clamping the day to the shorter month. */
function monthsBack(isoDate: string, months: number): string {
  const { y, m, d } = parse(isoDate);
  const zero = y * 12 + (m - 1) - months;
  const ty = Math.floor(zero / 12);
  const tm = (zero % 12) + 1;
  return iso(ty, tm, Math.min(d, daysInMonth(ty, tm)));
}

/**
 * The range to compare against.
 *
 * `previous` on a whole calendar month gives the previous calendar month — the full one, not the
 * same number of days. On anything else it gives the window of identical length ending the day
 * before this one starts, so the two never overlap and never leave a gap.
 */
export function comparedRange(r: DateRange, mode: CompareMode): ComparedRange {
  if (mode === 'yearAgo') {
    const range = { from: yearsBack(r.from, 1), to: yearsBack(r.to, 1) };
    return { ...range, basis: 'calendar-year', label: labelRange(range) };
  }

  if (isWholeCalendarMonth(r)) {
    const from = monthsBack(r.from, 1);
    const { y, m } = parse(from);
    const range = { from, to: iso(y, m, daysInMonth(y, m)) };
    return { ...range, basis: 'calendar-month', label: labelRange(range) };
  }

  const days = lengthInDays(r);
  const end = new Date(Date.parse(`${r.from}T00:00:00Z`) - MS_DAY);
  const start = new Date(end.getTime() - (days - 1) * MS_DAY);
  const range = { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  return { ...range, basis: 'same-length', label: labelRange(range) };
}

export interface Delta {
  /** now - before, or null when either side is unavailable. */
  change: number | null;
  /** Percentage change, or null when it cannot be expressed as one. */
  pct: number | null;
  direction: 'up' | 'down' | 'flat' | 'unknown';
  /**
   * Why there is no percentage, when there isn't:
   * `from-zero` — it went from nothing to something, which is not a percentage increase
   * `both-zero` — nothing either time
   * `missing`   — one side was not measured
   */
  note: 'from-zero' | 'both-zero' | 'missing' | null;
}

/**
 * Compare two figures.
 *
 * A percentage change from zero is not a percentage — it is "there was none before". Reporting it
 * as +100% or ∞ would be a number nobody can act on, so it comes back as `pct: null` with the
 * reason, and the screen shows the absolute change instead.
 *
 * `null` means not measured and is kept distinct from `0`: a report with no response times yet must
 * not read as "0 seconds, unchanged".
 */
export function delta(now: number | null | undefined, before: number | null | undefined): Delta {
  if (now === null || now === undefined || before === null || before === undefined) {
    return { change: null, pct: null, direction: 'unknown', note: 'missing' };
  }
  const change = now - before;
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  if (before === 0) {
    return { change, pct: null, direction, note: now === 0 ? 'both-zero' : 'from-zero' };
  }
  // One decimal place: these are read at a glance, and 23.4% carries no more meaning than 23%.
  const pct = Math.round((change / Math.abs(before)) * 1000) / 10;
  return { change, pct, direction, note: null };
}

/**
 * Whether a change is good news, which the figure itself cannot say.
 *
 * Conversations going up is good; average response time going up is bad. A chip that painted every
 * rise green would congratulate the team for getting slower, so each figure declares which way is
 * better and `none` means do not colour it at all.
 */
export type GoodDirection = 'up' | 'down' | 'none';

export function deltaTone(d: Delta, good: GoodDirection): 'good' | 'bad' | 'neutral' {
  if (good === 'none' || d.direction === 'flat' || d.direction === 'unknown') return 'neutral';
  return d.direction === good ? 'good' : 'bad';
}
