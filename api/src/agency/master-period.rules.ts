import { BadRequestException } from '@nestjs/common';
import { bangkokToday, businessDayStart, dayRangeFilter, parseDayUTC } from '../common/day-range';

/**
 * The period an agency's "with us" figures are counted over (owner, 2026-12-10, Agencies → Scores:
 * "a from–to date search", "a view of all years, a single year, or several years").
 *
 * `GET /agencies/master-stats` counted everything ever recorded. The Scores page asks the same
 * question for a stretch of time, and must get the same answer the list and the agency page give
 * for all time - so the period is a filter laid over the master definitions (agency-master.rules
 * `masterWhere`), never a second way of counting.
 *
 * A period is one or more windows of whole Bangkok days, both ends included. `null` is all time.
 * Several years that do not touch ("2024 and 2026") are two windows; touching years are one.
 *
 * How each kind of record is placed in a window:
 *   - a visit, a Call / Text activity, an attended appointment: its day (`planDate`, `apptDate`,
 *     calendar dates stored at UTC midnight);
 *   - a phone call: the moment it was made, else the moment it reached us (the Calls page's rule);
 *   - an office visit, a customer brought: the moment it was recorded, as a Bangkok day;
 *   - a won deal: the day it was sold (SALE_DATE_BASIS). A won deal with no date at all cannot be
 *     put in any window, so it is counted under all time only - and the answer says how many.
 */

export interface DayWindow {
  /** First day, yyyy-mm-dd; null = since the first record. */
  from: string | null;
  /** Last day, yyyy-mm-dd, included. */
  to: string;
}

export interface MasterPeriod {
  kind: 'years' | 'range';
  windows: DayWindow[];
  /** What the page prints for it: "2026", "2024, 2026", "2026-11-01 – 2026-11-30". */
  label: string;
}

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const DAY = 86_400_000;

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => dayOf(new Date(Date.parse(`${ymd}T00:00:00.000Z`) + n * DAY));

/** Whole years as a period; years next to each other become one window. */
export function yearsPeriod(years: readonly number[]): MasterPeriod {
  const list = [...new Set(years)].sort((a, b) => a - b);
  const windows: DayWindow[] = [];
  for (const y of list) {
    const last = windows[windows.length - 1];
    if (last && last.to === `${y - 1}-12-31`) last.to = `${y}-12-31`;
    else windows.push({ from: `${y}-01-01`, to: `${y}-12-31` });
  }
  return { kind: 'years', windows, label: list.join(', ') };
}

/** A From–To range of days, both included. */
export function rangePeriod(from: string, to: string): MasterPeriod {
  return { kind: 'range', windows: [{ from, to }], label: from === to ? from : `${from} – ${to}` };
}

/**
 * The period a request asks for: `?years=2024,2026`, or `?from=&to=`, or neither (all time).
 *
 * Refused with a 400, never guessed: a year that is not a year, a day that does not exist, a range
 * that runs backwards (dayRangeFilter's rules), half a range, or both kinds at once.
 */
export function readMasterPeriod(q: { from?: string | null; to?: string | null; years?: string | null }): MasterPeriod | null {
  const years = (q.years ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const hasRange = !!(q.from || q.to);
  if (years.length && hasRange) throw new BadRequestException('Choose years or a date range, not both.');
  if (years.length) {
    const nums = years.map(Number);
    if (nums.some((y) => !Number.isInteger(y) || y < MIN_YEAR || y > MAX_YEAR)) {
      throw new BadRequestException(`Years must be whole years between ${MIN_YEAR} and ${MAX_YEAR}.`);
    }
    return yearsPeriod(nums);
  }
  if (!hasRange) return null;
  if (!q.from || !q.to) throw new BadRequestException('A date range needs both a From and a To day.');
  dayRangeFilter(q.from, q.to); // throws on a malformed, unreal or backwards range
  return rangePeriod(q.from, q.to);
}

/** The last day of the period; null for all time. */
export function periodEnd(p: MasterPeriod | null): string | null {
  if (!p || !p.windows.length) return null;
  return p.windows.reduce((m, w) => (w.to > m ? w.to : m), p.windows[0].to);
}

/** Days the period covers, all windows together; null when a window has no start (or all time). */
export function periodDays(p: MasterPeriod | null): number | null {
  if (!p || p.windows.some((w) => !w.from)) return null;
  return p.windows.reduce((n, w) => n + Math.round((Date.parse(w.to) - Date.parse(w.from as string)) / DAY) + 1, 0);
}

/**
 * The period just before this one, of the same length - what growth is measured against.
 *
 * Whole calendar months move back by as many months (November is compared with October, a year
 * of months with the year before); any other range moves back by its own length (10–16 Nov with
 * 3–9 Nov). Years move back by the span they cover, so "2025, 2026" is compared with "2023, 2024"
 * and "2024, 2026" with "2021, 2023": the same years, never overlapping the ones asked about. All
 * time has no period before it.
 */
export function previousPeriod(p: MasterPeriod | null): MasterPeriod | null {
  if (!p || p.windows.some((w) => !w.from)) return null;
  if (p.kind === 'years') {
    const years = p.windows.flatMap((w) => {
      const out: number[] = [];
      for (let y = Number((w.from as string).slice(0, 4)); y <= Number(w.to.slice(0, 4)); y++) out.push(y);
      return out;
    });
    const span = Math.max(...years) - Math.min(...years) + 1;
    return yearsPeriod(years.map((y) => y - span));
  }
  const w = p.windows[0];
  const from = w.from as string;
  // Whole calendar months are compared with as many whole months before them: November with
  // October, this quarter with the last - not with "the 30 days before".
  const months = wholeMonths(from, w.to);
  if (months) {
    const [y, m] = from.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1 - months, 1));
    return rangePeriod(dayOf(start), addDays(from, -1));
  }
  const len = periodDays(p) as number;
  return rangePeriod(addDays(from, -len), addDays(from, -1));
}

/** How many whole calendar months a range is - the 1st of one month to the last day of another - else 0. */
export function wholeMonths(from: string, to: string): number {
  if (!from.endsWith('-01') || addDays(to, 1).slice(8) !== '01') return 0;
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/** Everything up to the period's last day - for "when did we last hear from them" and "did they ever sell". */
export function upToEndOf(p: MasterPeriod | null): MasterPeriod | null {
  const end = periodEnd(p);
  return end ? { kind: 'range', windows: [{ from: null, to: end }], label: `up to ${end}` } : null;
}

/** Is a yyyy-mm-dd day inside the period? All time holds every day; no day is in no period. */
export function dayInPeriod(day: string | null | undefined, p: MasterPeriod | null): boolean {
  if (!p) return true;
  if (!day) return false;
  return p.windows.some((w) => (!w.from || day >= w.from) && day <= w.to);
}

/** Days from `day` to `today`, both yyyy-mm-dd; null when there is no day. */
export function daysBetween(day: string | null | undefined, today: string): number | null {
  if (!day) return null;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / DAY));
}

/** The day "today" is for a period: its last day when that is past, else today in Bangkok. */
export function asOfDay(p: MasterPeriod | null, now: Date = new Date()): string {
  const today = bangkokToday(now);
  const end = periodEnd(p);
  return end && end < today ? end : today;
}

type Bounds = { gte?: Date; lt: Date };

/** A window as UTC-midnight keys, for a DATE column (`planDate`, `apptDate`). */
function dateKeys(w: DayWindow): Bounds {
  const lt = new Date((parseDayUTC(w.to) as Date).getTime() + DAY);
  return w.from ? { gte: parseDayUTC(w.from) as Date, lt } : { lt };
}

/** A window as the instants its Bangkok days span, for a TIMESTAMP column. */
function instants(w: DayWindow): Bounds {
  const k = dateKeys(w);
  return k.gte ? { gte: businessDayStart(k.gte), lt: businessDayStart(k.lt) } : { lt: businessDayStart(k.lt) };
}

/** One condition per window, OR'd when there are several. */
const anyOf = (parts: Record<string, unknown>[]) => (parts.length === 1 ? parts[0] : { OR: parts });

/** A `where` fragment putting a DATE column in the period; `{}` for all time. */
export function dateOnlyIn(field: string, p: MasterPeriod | null): Record<string, unknown> {
  if (!p) return {};
  return anyOf(p.windows.map((w) => ({ [field]: dateKeys(w) })));
}

/** A `where` fragment putting a TIMESTAMP column in the period (Bangkok days); `{}` for all time. */
export function instantIn(field: string, p: MasterPeriod | null): Record<string, unknown> {
  if (!p) return {};
  return anyOf(p.windows.map((w) => ({ [field]: instants(w) })));
}

/**
 * A phone call in the period: by the moment it was made, else - when the phone sent no start time -
 * the moment it reached us. The Calls page and the Dashboard place a call the same way
 * (dashboard/activity-today.rules).
 */
export function callMadeIn(p: MasterPeriod | null): Record<string, unknown> {
  if (!p) return {};
  return { OR: p.windows.flatMap((w) => [{ startedAt: instants(w) }, { startedAt: null, createdAt: instants(w) }]) };
}

/** A stored instant as its Bangkok day; a DATE column as its own day. */
export const bangkokDayOf = (at: Date | string | null | undefined): string | null => {
  if (!at) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : bangkokToday(d);
};
export const calendarDayOf = (at: Date | string | null | undefined): string | null => {
  if (!at) return null;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : dayOf(d);
};
