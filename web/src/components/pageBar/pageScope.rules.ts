/**
 * The rules behind the Dates and Seller of the phone page bar (owner, 2026-12-30, a phone screenshot
 * of the + Add sheet with two marks in its header: "Please add here button to search from date to
 * date that it will control the page you are at and add option to search by user seller. And see data
 * according to the details you search in the main page control"; then, asked, "Same on every page"
 * and "Every page, in batches").
 *
 * One choice of days and one seller, made in the + Add sheet, is what every page that has days or a
 * seller of its own shows, until it is cleared. The bar says it is on, over its search, so a page is
 * never narrowed without it being on screen. On a computer there is no bar, and nothing here applies.
 *
 * Kept out of the components so the API suite can run them (its jest reads `.ts`, not `.tsx`).
 */
import { PRESETS, presetRange } from '../dateRangePresets';

export interface ScopeDates { from: string; to: string }
export interface ScopePerson { id: string; name: string }
/** `null`: no choice, each page shows its own. */
export interface PageScope { dates: ScopeDates | null; seller: ScopePerson | null }

export const NO_SCOPE: PageScope = { dates: null, seller: null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** A From and a To that make a range: both days, From not after To. */
export function datesOk(d: { from?: unknown; to?: unknown } | null | undefined): d is ScopeDates {
  return !!d && isDay(d.from) && isDay(d.to) && (d.from as string) <= (d.to as string);
}

/**
 * The choice kept on this phone, as it was read back. Anything that is not a whole choice - an old
 * shape, a half-typed range, a range backwards, a seller without a name - is dropped, never guessed.
 */
export function readScope(raw: string | null | undefined): PageScope {
  if (!raw) return NO_SCOPE;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return NO_SCOPE; }
  if (!v || typeof v !== 'object') return NO_SCOPE;
  const o = v as { dates?: unknown; seller?: unknown };
  const dates = datesOk(o.dates as ScopeDates) ? { from: (o.dates as ScopeDates).from, to: (o.dates as ScopeDates).to } : null;
  const s = o.seller as Partial<ScopePerson> | null | undefined;
  const seller = s && typeof s.id === 'string' && s.id && typeof s.name === 'string' && s.name.trim()
    ? { id: s.id, name: s.name.trim() } : null;
  return { dates, seller };
}

/** Where the choice is kept: one per account, so a shared phone never hands one person's on. */
export const scopeKey = (userId: string | null | undefined): string | null => (userId ? `agencyCare.pageScope.v1.${userId}` : null);

export const sameDates = (a: { from: string; to: string } | null | undefined, b: { from: string; to: string } | null | undefined): boolean =>
  (!a && !b) || (!!a && !!b && a.from === b.from && a.to === b.to);

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The page's own person for the seller chosen. The same id first; then the same name, when exactly
 * one person on the page has it (a page may key its people by employee, another by login, another
 * by name - the name is what they share, and a namesake is never picked).
 */
export function matchPerson<P extends { id: string; name: string }>(people: readonly P[] | undefined, who: ScopePerson | null): P | null {
  if (!who || !people?.length) return null;
  const byId = people.find((p) => p.id === who.id);
  if (byId) return byId;
  const same = people.filter((p) => norm(p.name) === norm(who.name));
  return same.length === 1 ? same[0] : null;
}

/** Is this the person chosen? By id, or by name. */
export const samePerson = (a: ScopePerson | null | undefined, b: ScopePerson | null | undefined): boolean =>
  (!a && !b) || (!!a && !!b && (a.id === b.id || norm(a.name) === norm(b.name)));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (day: string) => { const [y, m, d] = day.split('-').map(Number); return { y, m, d }; };

/**
 * What the bar says for the days: the preset's own name when they are exactly one ("This Month"),
 * else the days themselves, as short as they read: "5 Dec", "1–15 Dec", "28 Nov – 5 Dec",
 * "28 Dec 2026 – 3 Jan 2027".
 */
export function datesLabel(d: ScopeDates, today?: string): string {
  const preset = PRESETS.find((p) => sameDates(presetRange(p.key), d));
  if (preset) return preset.label;
  const a = parts(d.from); const b = parts(d.to);
  const thisYear = today ? parts(today).y : b.y;
  const year = (y: number) => (y === thisYear ? '' : ` ${y}`);
  if (d.from === d.to) return `${a.d} ${MONTHS[a.m - 1]}${year(a.y)}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[b.m - 1]}${year(b.y)}`;
  if (a.y === b.y) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]}${year(b.y)}`;
  return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
}

/** Is anything chosen? */
export const scopeOn = (s: PageScope): boolean => !!s.dates || !!s.seller;
