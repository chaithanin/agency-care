import { RISK_RULES, activityTotal, type AgencyScore, type Grade, type PeriodActivity } from './agency-score.rules';

/**
 * The Scores page's "smart functions" (owner, 2026-12-10: "smart functions across all of the
 * agency score and agency reports") and its seller performance ("seller performance across
 * categories").
 *
 * Plain rules over the scored rows - no AI call, nothing fetched. Every finding says which numbers
 * it was found from, so a manager can check it against the row it names, and says the rule in words.
 */

export interface ScoredSeller {
  employeeId: string;
  userId: string | null;
  name: string;
}

/** One agency as the insights read it: the period's figures, the period before, and its score. */
export interface ScoredAgency {
  id: string;
  name: string;
  code: string;
  sellers: ScoredSeller[];
  current: PeriodActivity & { visitedUs: number; salesValue: number };
  previous: PeriodActivity | null;
  lastContact: { date: string; kind: string } | null;
  daysSinceContact: number | null;
  /** Units sold with us up to the period's last day - "used to sell". */
  unitsUpToEnd: number;
  score: AgencyScore;
}

export type FindingKey = 'falling' | 'quiet_sellers' | 'top_no_seller' | 'customers_not_visited' | 'rising';

export interface FindingItem {
  agencyId: string;
  name: string;
  code: string;
  /** The numbers this agency was found from, in words. */
  detail: string;
}

export interface Finding {
  key: FindingKey;
  title: string;
  tone: 'warning' | 'info' | 'success';
  /** The rule, in words. */
  rule: string;
  total: number;
  /** The first FINDING_ITEMS_MAX, most important first. */
  items: FindingItem[];
}

export const FINDING_ITEMS_MAX = 10;
/** A drop or a rise is only news when there was this much activity to start from. */
export const TREND_MIN_ACTIVITY = 3;
/** A rise this large is worth naming. */
export const RISING_GAIN = 0.5;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const activityLine = (prev: PeriodActivity, cur: PeriodActivity) =>
  `visits ${prev.visits} → ${cur.visits}, calls ${prev.calls} → ${cur.calls}, customers ${prev.customers} → ${cur.customers}, units ${prev.units} → ${cur.units}`;

const KIND_WORDS: Record<string, string> = {
  visit: 'a visit', call_text: 'a call / text', phone_call: 'a phone call', visited_us: 'a visit to us', customer: 'a customer brought', sale: 'a sale',
};

function finding(key: FindingKey, title: string, tone: Finding['tone'], rule: string, items: FindingItem[]): Finding {
  return { key, title, tone, rule, total: items.length, items: items.slice(0, FINDING_ITEMS_MAX) };
}

const item = (a: ScoredAgency, detail: string): FindingItem => ({ agencyId: a.id, name: a.name, code: a.code, detail });

/** Every finding for the period, in the order the page shows them; a finding with no agency is left out. */
export function smartFindings(rows: readonly ScoredAgency[]): Finding[] {
  const quiet = RISK_RULES.quietDays;
  const out: Finding[] = [];

  const falling = rows
    .filter((a) => a.previous && activityTotal(a.previous) >= TREND_MIN_ACTIVITY && (a.score.growth.change ?? 0) <= -RISK_RULES.fallingDrop)
    .sort((x, y) => (activityTotal(y.previous as PeriodActivity) - activityTotal(y.current)) - (activityTotal(x.previous as PeriodActivity) - activityTotal(x.current)))
    .map((a) => item(a, `Activity ${activityTotal(a.previous as PeriodActivity)} → ${activityTotal(a.current)} (${activityLine(a.previous as PeriodActivity, a.current)})`));
  out.push(finding('falling', 'Agencies falling', 'warning',
    `Visits + calls + customers + units down ${Math.round(RISK_RULES.fallingDrop * 100)}% or more against the period before, from at least ${TREND_MIN_ACTIVITY}.`, falling));

  const quietSellers = rows
    .filter((a) => a.unitsUpToEnd > 0 && (a.daysSinceContact === null || a.daysSinceContact >= quiet))
    .sort((x, y) => y.unitsUpToEnd - x.unitsUpToEnd || (y.daysSinceContact ?? Infinity) - (x.daysSinceContact ?? Infinity))
    .map((a) => item(a, `Sold ${plural(a.unitsUpToEnd, 'unit')} with us; `
      + (a.lastContact ? `last contact ${a.lastContact.date}, ${a.daysSinceContact} days ago (${KIND_WORDS[a.lastContact.kind] ?? a.lastContact.kind})` : 'no contact recorded')));
  out.push(finding('quiet_sellers', `Used to sell, no contact for ${quiet}+ days`, 'warning',
    `Sold at least one unit with us up to the period's end, and no visit, call, visit to us, customer or sale for ${quiet} days or more.`, quietSellers));

  const topNoSeller = rows
    .filter((a) => !a.sellers.length && (a.score.grade === 'A' || a.score.grade === 'B' || a.current.units > 0 || a.current.customers > 0))
    .sort((x, y) => y.score.total - x.score.total || y.current.units - x.current.units)
    .map((a) => item(a, `Score ${a.score.total} (${a.score.grade}) · ${plural(a.current.units, 'unit')} · ${plural(a.current.customers, 'customer')} · no seller assigned`));
  out.push(finding('top_no_seller', 'Top agencies without a seller', 'warning',
    'Grade A or B, or sold a unit or brought a customer in the period, and nobody is assigned to look after it.', topNoSeller));

  const notVisited = rows
    .filter((a) => a.current.customers > 0 && a.current.visits === 0)
    .sort((x, y) => y.current.customers - x.current.customers)
    .map((a) => item(a, `${plural(a.current.customers, 'customer')} brought, no visit we made in the period`));
  out.push(finding('customers_not_visited', 'Bringing customers, not visited', 'info',
    'Brought at least one customer in the period, and we made no visit to them in it.', notVisited));

  const rising = rows
    .filter((a) => a.previous && activityTotal(a.current) >= TREND_MIN_ACTIVITY
      && (a.score.growth.status === 'new' || (a.score.growth.change ?? 0) >= RISING_GAIN))
    .sort((x, y) => (activityTotal(y.current) - activityTotal(y.previous as PeriodActivity)) - (activityTotal(x.current) - activityTotal(x.previous as PeriodActivity)))
    .map((a) => item(a, `Activity ${activityTotal(a.previous as PeriodActivity)} → ${activityTotal(a.current)} (${activityLine(a.previous as PeriodActivity, a.current)})`));
  out.push(finding('rising', 'Agencies rising', 'success',
    `Visits + calls + customers + units up ${Math.round(RISING_GAIN * 100)}% or more against the period before (or new), reaching at least ${TREND_MIN_ACTIVITY}.`, rising));

  return out.filter((f) => f.total > 0);
}

// ── Seller performance ───────────────────────────────────────────────────────

export interface SellerPerformance extends ScoredSeller {
  agencies: number;
  agencyIds: string[];
  visits: number;
  calls: number;
  customers: number;
  units: number;
  salesValue: number;
  avgScore: number;
  grades: Record<Grade, number>;
  /** Their agencies with no contact for RISK_RULES.quietDays or more (or never). */
  quiet: number;
}

export const SELLER_BASIS =
  'A seller\'s figures are the sums of the agencies they look after now (current agency assignments), over the same period. '
  + 'An agency looked after by two sellers counts for both. Who made each visit or call is on the records behind every number.';

/**
 * Each seller's agencies, added up (owner, 2026-12-10: "seller performance across categories").
 * Sorted by units sold, then customers brought, then visits.
 */
export function sellerPerformance(rows: readonly ScoredAgency[]): SellerPerformance[] {
  const by = new Map<string, SellerPerformance & { scoreSum: number }>();
  for (const a of rows) {
    for (const s of a.sellers) {
      const p = by.get(s.employeeId) ?? {
        ...s, agencies: 0, agencyIds: [], visits: 0, calls: 0, customers: 0, units: 0, salesValue: 0,
        avgScore: 0, grades: { A: 0, B: 0, C: 0, D: 0 }, quiet: 0, scoreSum: 0,
      };
      p.agencies++;
      p.agencyIds.push(a.id);
      p.visits += a.current.visits;
      p.calls += a.current.calls;
      p.customers += a.current.customers;
      p.units += a.current.units;
      p.salesValue += a.current.salesValue;
      p.scoreSum += a.score.total;
      p.grades[a.score.grade]++;
      if (a.daysSinceContact === null || a.daysSinceContact >= RISK_RULES.quietDays) p.quiet++;
      by.set(s.employeeId, p);
    }
  }
  return [...by.values()]
    .map(({ scoreSum, ...p }) => ({ ...p, avgScore: p.agencies ? Math.round(scoreSum / p.agencies) : 0 }))
    .sort((x, y) => y.units - x.units || y.customers - x.customers || y.visits - x.visits || x.name.localeCompare(y.name));
}
