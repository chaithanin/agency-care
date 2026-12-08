/**
 * The query string `/plans` understands, and the Dashboard's drill-down into it (2026-11-11).
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 *
 * `PlansPage` had no `useSearchParams` at all. It seeded `dateFrom` to `businessDaysAgo(2)` and
 * `dateTo` to `businessToday()` and ignored the URL, so `/plans?from=X&to=Y` opened a three-day
 * window regardless of X and Y. `DashboardTodayVisits` had already written that down and refused to
 * link out because of it:
 *
 *     "the link would open roughly three times the rows the figure counted"
 *
 * So the figure stayed un-clickable rather than ship a destination that disagreed with it. That was
 * the right call and the wrong fix — the gap belonged to the other screen.
 *
 * ── Why the parsing lives here and not in the page ──────────────────────────
 *
 * This module imports nothing but types, so the api jest config can load it and the rules below are
 * tested by running them. Anything inside `PlansPage` can only be tested by reading its source
 * text, which is how an assertion ends up passing over code that no longer does what it says.
 *
 * ── The two ways a date range in a URL goes wrong ───────────────────────────
 *
 *   1. A malformed day. `new Date('last tuesday')` is Invalid Date and every row then fails the
 *      comparison, so the list is empty. Each end is validated on its own and falls back to its own
 *      default, because one broken end should not throw away the other.
 *   2. A backwards range. `from > to` is the documented trap on this codebase: the server answers
 *      200 with an empty list, and an empty list of visits reads as a business fact — "nobody
 *      visited anyone that week" — not as a broken link. So the two ends are SWAPPED rather than
 *      passed through. A wide range is visibly wrong; an empty one is invisibly wrong.
 *
 * The order of those two matters and is deliberate: the fallback runs FIRST, so a defaulted end can
 * be the one the swap moves. `?from=garbage&to=2026-10-31` defaults `from` to today-2, which is
 * after 31 October, and the result is 31 Oct → today-2 rather than an inverted range. The day the
 * caller actually named stays inside the window, and nothing backwards ever reaches the server.
 *
 * An unknown `status` is dropped for the same reason: `visit.service.listPlans` puts it straight
 * into `where.status`, where Prisma either throws on the invalid enum member or matches no row.
 */

import { PLAN_CATEGORIES } from '../utils/planCategory';
import { VISIT_STATUS_NAMES, VISIT_TILES, type VisitTile } from './todayVisits';

/** The filters `/plans` keeps in its URL. '' and [] mean "no filter", matching `countActive()`. */
export interface PlanQuery {
  from: string;
  to: string;
  status: string;
  actionType: string;
  employeeIds: string[];
  /** A key of `PLAN_CATEGORIES`. The page applies it: the rows carry what it needs. */
  category: string;
  /** Made, report written, report missing ... the Dashboard's own figures, by the same rule. */
  progress: VisitTile | '';
  search: string;
}

/** `listPlans` and `report-export` both compare `planDate` as a calendar day, never a timestamp. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `report-export` slices the seller list at 20; a URL that carries more would export a different
 *  set from the one on screen, so the cap is applied on the way in instead. */
export const MAX_EMPLOYEE_IDS = 20;

const day = (v: string | null, fallback: string): string =>
  v && ISO_DAY.test(v) ? v : fallback;

const list = (v: string | null): string[] =>
  [...new Set((v ?? '').split(',').map((s) => s.trim()).filter(Boolean))].slice(0, MAX_EMPLOYEE_IDS);

/**
 * Read the filters out of a URL, falling back to the page's own defaults.
 *
 * `search` is the raw query string (`location.search` or a `URLSearchParams`), so this can be called
 * from a test without a router.
 */
export function planQueryFromUrl(
  search: string | URLSearchParams,
  def: { from: string; to: string },
): PlanQuery {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;

  let from = day(p.get('from'), def.from);
  let to = day(p.get('to'), def.to);
  // Both ends are ISO days by now, so a string compare is a date compare.
  if (from > to) [from, to] = [to, from];

  const asked = (p.get('status') ?? '').trim();
  const status = VISIT_STATUS_NAMES.includes(asked) ? asked : '';

  return {
    from,
    to,
    status,
    actionType: (p.get('actionType') ?? '').trim(),
    employeeIds: list(p.get('employeeIds')),
    category: PLAN_CATEGORIES.some((c) => c.key === p.get('category')) ? p.get('category')! : '',
    progress: VISIT_TILES.find((t) => t === p.get('progress')) ?? '',
    search: p.get('search') ?? '',
  };
}

/**
 * The URL for a given set of filters, keeping every parameter this module does not own.
 *
 * `tab` is the one that matters: `/plans` renders `ActivityPlanPage`, which reads `?tab=office` to
 * decide which of the two tabs is showing. Rebuilding the query from scratch would drop it and send
 * someone on the Office Visits tab back to Routine Visits on their next keystroke — the pair
 * `?tab=` + the filters has to survive together, which is the failure already recorded for
 * `<Navigate to="/plans?tab=office">`.
 */
export function planQueryToParams(q: PlanQuery, current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (k: string, v: string) => (v ? next.set(k, v) : next.delete(k));

  // from/to are always written, even at their defaults: the default is a RELATIVE range, and a link
  // someone copies has to mean the days they were looking at, not "three days before you opened it".
  next.set('from', q.from);
  next.set('to', q.to);
  set('status', q.status);
  set('actionType', q.actionType);
  set('employeeIds', q.employeeIds.join(','));
  set('category', q.category);
  set('progress', q.progress);
  set('search', q.search.trim());
  return next;
}

/**
 * Where a figure of `DashboardTodayVisits` opens: the same day on Activity Plan with the same figure
 * chosen. Both pages read `/visits/plans` and ask `visitTileMatches`, so the list there is as long as
 * the figure that was clicked. The category chosen on the card goes along.
 */
export function visitTileDrillDown(tile: VisitTile | null, dayKey: string, category = ''): { href: string; label: string } {
  const p = new URLSearchParams({ from: dayKey, to: dayKey, ...(tile ? { progress: tile } : {}), ...(category ? { category } : {}) });
  return { href: `/plans?${p}`, label: tile || category ? 'Open these in Activity Plan' : 'Open today in Activity Plan' };
}
