import { QUOTA_CATEGORIES } from '../deals/sold-deal.rules';

/**
 * The CRM 360 "Demand — interested project × quota" chart (2026-10-06).
 *
 * The chart drew a bar per quota category, and three separate lists decided what those bars meant:
 *
 *   api/src/crm360/crm360.service.ts   a local QUOTA_CATS literal -> the bar INDEX
 *   web/src/pages/Crm360FlowPage.tsx   a local quotaCats literal  -> the bar NAME and COLOUR
 *   api/src/deals/sold-deal.rules.ts   QUOTA_CATEGORIES           -> what a deal may actually store
 *
 * All five copies in the repo hold the same five values, but NOT in the same order: the two feeding
 * the chart happened to agree, so the legend was right by coincidence. Nothing held them together,
 * and the next person to add a category would have had to find all of them.
 *
 * Two things were already wrong, independent of any future edit:
 *
 *   1. A visit with an interested project but NO quota recorded counted toward the project's total
 *      and toward no bar. So the bars quietly summed to less than the "N interested" figure printed
 *      beside them, with nothing on the screen admitting the gap. Same for any stored value the
 *      list does not know - the old 'Sub-Ing-Sis' spelling, for instance, before its migration.
 *
 *   2. The page read `quotaCats[i].c` for the i-th bar. A sixth category from the server would have
 *      been `undefined.c` - not a wrong colour, a thrown TypeError that takes the whole dashboard
 *      down with it.
 *
 * So the server now owns the list, sends it as `categories` for the legend to read, and ends it
 * with an explicit "Not specified" bucket. The bars sum to the total by construction, which is the
 * invariant the tests pin.
 */

/** Where a visit lands when it recorded a project but no quota we recognise. */
export const QUOTA_UNSPECIFIED = 'Not specified';

/**
 * The chart's categories, in bar order: the stored quota values, then the catch-all.
 *
 * Derived from QUOTA_CATEGORIES rather than retyped, so a category added to the deal rules appears
 * on the chart instead of silently falling into "Not specified".
 */
export const DEMAND_CATEGORIES: readonly string[] = [...QUOTA_CATEGORIES, QUOTA_UNSPECIFIED];

/** Only the two fields the chart reads, so a test does not have to build a whole OfficeVisit. */
export interface DemandVisit {
  interestedProjects?: string[] | null;
  interestedQuota?: string | null;
}

export interface DemandProject {
  name: string;
  /** Visits interested in this project. Always equal to the sum of `bars`. */
  total: number;
  /** One count per entry of DEMAND_CATEGORIES, in that order. */
  bars: number[];
}

export interface Demand {
  categories: string[];
  projects: DemandProject[];
}

/** The bar a stored quota value belongs in; the last one when we do not recognise it. */
export function barIndexFor(quota: string | null | undefined): number {
  const v = String(quota ?? '').trim();
  const i = QUOTA_CATEGORIES.indexOf(v as (typeof QUOTA_CATEGORIES)[number]);
  return i >= 0 ? i : DEMAND_CATEGORIES.length - 1;
}

/** The projects a visit counts for, each once. The chart and the list behind each project both read it. */
export function projectsOf(v: DemandVisit): string[] {
  return [...new Set((v.interestedProjects ?? []).map((p) => String(p).trim()).filter(Boolean))];
}

/**
 * Interested project × quota, counted from office visits.
 *
 * Office visits are the source because that is where Sales actually record "Interested Project" and
 * "Interested Quota"; a booking's quotaCategory is rarely filled in. A visit listing the same
 * project twice counts once.
 */
export function buildDemand(visits: readonly DemandVisit[], limit = 6): Demand {
  const total = new Map<string, number>();
  const bars = new Map<string, number[]>();
  for (const v of visits) {
    const bar = barIndexFor(v.interestedQuota);
    for (const p of projectsOf(v)) {
      total.set(p, (total.get(p) ?? 0) + 1);
      if (!bars.has(p)) bars.set(p, DEMAND_CATEGORIES.map(() => 0));
      bars.get(p)![bar] += 1;
    }
  }
  const projects = [...total.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, n]) => ({ name, total: n, bars: bars.get(name) ?? DEMAND_CATEGORIES.map(() => 0) }));
  return { categories: [...DEMAND_CATEGORIES], projects };
}
