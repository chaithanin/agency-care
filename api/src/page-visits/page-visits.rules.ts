/**
 * Who opened which page, and how often (owner, 2027-01-02, on the Content Planner: "Each page can see
 * ... which user enter it and which activities he did, so we can see our teams' activities and
 * productivity, how often, times, dates they enter it"). The owner approved the table that day: "Yes,
 * add page_visits (Recommended)", and "Every page at once".
 *
 * One row per person, per page, per Bangkok day: how many times it was opened, the first and the last
 * time. Nothing of what was on the page is kept - only the page's path, with record ids taken out.
 *
 * Pure on purpose: no Nest, no Prisma, so the tests read it directly.
 */

/** Who may read the visits: the same people who read the audit log (GET /audit-logs). */
export const PAGE_VISIT_READERS = ['manager', 'super_admin', 'admin'] as const;

/** The longest page key kept. The web app sends at most four path parts. */
export const PAGE_KEY_MAX = 120;

/**
 * A page key as the web app sends it (utils/activityHistory.ts `pageKeyOf`): a lower-case path with
 * record ids replaced by `:id`, e.g. `/marketing/content`, `/agencies/:id`. Anything else is refused,
 * so a request cannot fill the table with made-up text.
 */
export function pageKeyOk(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key || key.length > PAGE_KEY_MAX) return null;
  if (!/^\/(?:[a-z0-9_-]+|:id)?(?:\/(?:[a-z0-9_-]+|:id))*$/.test(key)) return null;
  return key;
}

/** `YYYY-MM-DD` only; a real calendar day. */
export function dayOk(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? null : raw;
}

/** The Bangkok day of an instant, `YYYY-MM-DD` (Bangkok is UTC+7 all year). */
export function bangkokDay(at: Date): string {
  return new Date(at.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/**
 * The days a list covers. Both ends are Bangkok days and both are kept. Without `from`, the last 30
 * days to `to` (or today); a range longer than a year is cut to the year before `to`, so one request
 * never reads the whole table.
 */
export function visitRange(from: unknown, to: unknown, now: Date = new Date()): { from: string; to: string } {
  const end = dayOk(to) ?? bangkokDay(now);
  const back = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
  let start = dayOk(from) ?? back(end, 29);
  if (start > end) start = end;
  const floor = back(end, 365);
  if (start < floor) start = floor;
  return { from: start, to: end };
}

/** A repeat of the same page within this many seconds is the same visit (a reload, a quick Back). */
export const SAME_VISIT_SECONDS = 10;

export interface VisitGroup {
  userId: string;
  page?: string;
  visits: number;
  days: number;
  firstAt: Date | null;
  lastAt: Date | null;
}

/** Newest first, then the most visits, then by page: the order the window lists them in. */
export function byLatest<T extends { lastAt: Date | null; visits: number; page?: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0) || b.visits - a.visits || (a.page ?? '').localeCompare(b.page ?? ''));
}
