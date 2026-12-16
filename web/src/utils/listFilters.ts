/**
 * The From–To, Project and Seller filters of a list page (#40, owner 2026-12-16: "from–to date search
 * on every page; filter by project or seller", for every list page that lacked one).
 *
 * The boxes are `components/FromToDates`, empty until somebody chooses, so a page reads exactly as it
 * did until a date is picked. These are the rules behind them, kept out of the components so the API
 * suite can run them (its jest reads `.ts`, not `.tsx`).
 *
 * Each end is open while it is empty: only a From is "from that day on", only a To is "up to that
 * day". That is what the server's `dayRangeFilter` does with a one-sided range, so a page that filters
 * in the browser and a page that asks the server answer the same question. (Agencies → Scores reads
 * a lone From as "up to today" instead, for a history that cannot run into the future —
 * `recordHistory.readDates`. A list of payments due or promotions running can.)
 *
 * Days are Bangkok days: a timestamp is read with `businessYmd`, and a date-only value
 * (`2026-12-01`, or the UTC midnight a `@db.Date` column comes back as) is that same day.
 */
import type { FromTo } from './recordHistory';
import type { PersonOption } from './peopleFilter';
import { businessYmd } from './today';

export type { FromTo };
export const NO_DATES: FromTo = { from: '', to: '' };

/** The days chosen: null while none are; 'backwards' when From is after To, which is said beside the boxes. */
export type ChosenDates = { from: string; to: string } | null | 'backwards';

/**
 * A day somebody has finished choosing. A date box being typed into passes through the years 0002,
 * 0020 and 0202 on the way to 2026, and none of those is a day to filter by; nor is 30 February, which
 * `new Date` would quietly read as 2 March.
 */
export function isChosenDay(day: string): boolean {
  if (!/^2\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export function chosenDates(d: FromTo): ChosenDates {
  const from = isChosenDay(d.from) ? d.from : '';
  const to = isChosenDay(d.to) ? d.to : '';
  if (!from && !to) return null;
  if (from && to && from > to) return 'backwards';
  return { from, to };
}

/** Do the dates narrow anything: some are chosen and they do not run backwards. */
export function datesApply(range: ChosenDates): range is { from: string; to: string } {
  return !!range && range !== 'backwards';
}

/** The Bangkok day of a stored date or timestamp, or null when there is none. */
export function dayOf(at: string | Date | null | undefined): string | null {
  if (!at) return null;
  if (typeof at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const t = new Date(at).getTime();
  return Number.isNaN(t) ? null : businessYmd(t);
}

/**
 * Is a record dated `at` within the dates? Every record is while none are chosen, and while they run
 * backwards: then the boxes say "From is after To" and the list stays as it was, exactly as a page
 * that asks the server sends no dates (`datesParams`). Once they are chosen, a record with no date is
 * in none of them.
 */
export function onDates(at: string | Date | null | undefined, range: ChosenDates): boolean {
  if (!range || range === 'backwards') return true;
  const day = dayOf(at);
  if (!day) return false;
  return (!range.from || day >= range.from) && (!range.to || day <= range.to);
}

/** What a page sends the server: the ends chosen; nothing while none are, or while they run backwards. */
export function datesParams(range: ChosenDates): { from?: string; to?: string } {
  if (!range || range === 'backwards') return {};
  return { ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) };
}

/** The people a list's rows name, once each, by name: the choices of its Seller filter. */
export function peopleOf<T>(rows: readonly T[], person: (row: T) => { id?: string | null; name?: string | null } | null | undefined): PersonOption[] {
  const byId = new Map<string, string>();
  for (const r of rows) {
    const p = person(r);
    const name = (p?.name ?? '').trim();
    // the first name a row gives, so a row that names nobody does not blank one another row named
    if (p?.id && !byId.get(p.id)) byId.set(p.id, name);
  }
  return [...byId].map(([id, name]) => ({ id, name: name || 'Unnamed' })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The projects a list's rows name, once each, in order: the choices of its Project filter. */
export function projectsOf<T>(rows: readonly T[], project: (row: T) => string | null | undefined): string[] {
  return [...new Set(rows.map((r) => (project(r) ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Does a row's person pass the Seller filter? Everyone does while nobody is picked. */
export function byPeople(id: string | null | undefined, picked: readonly string[]): boolean {
  return !picked.length || (!!id && picked.includes(id));
}
