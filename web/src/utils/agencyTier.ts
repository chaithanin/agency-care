/**
 * An agency's Tier — platinum, gold, silver, bronze or new (`agencies.tier`, the visit frequency the
 * agency form sets). The Dashboard's "Total Active Agencies" list filters by it (owner, 2026-12-15:
 * "category" means Tier).
 */

/** The Tiers in the order the agency form offers them (visits a month, most first). */
export const TIER_ORDER = ['platinum', 'gold', 'silver', 'bronze', 'new'] as const;

/** The filter's value for "no Tier": '' already means every Tier. */
export const NO_TIER = '-';

/** "gold" -> "Gold"; a Tier the form does not offer shows as stored; none is "No tier". */
export function tierLabel(t: string | null | undefined): string {
  const v = (t ?? '').trim();
  if (!v || v === NO_TIER) return 'No tier';
  return v.charAt(0).toUpperCase() + v.slice(1);
}

/** The filter key of a row: its Tier in lower case, or NO_TIER. */
export const tierKeyOf = (tier: string | null | undefined): string => (tier ?? '').trim().toLowerCase() || NO_TIER;

/**
 * The Tier filter's choices, each with how many of `rows` have it. The known Tiers come first in
 * their order, then any other value, then the agencies with none. A Tier no row has is left out, so
 * no choice opens an empty list.
 */
export function tierCounts(rows: { tier?: string | null }[]): { key: string; label: string; count: number }[] {
  const n = new Map<string, number>();
  for (const r of rows) {
    const k = tierKeyOf(r.tier);
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  const known = TIER_ORDER as readonly string[];
  const rank = (k: string) => (k === NO_TIER ? known.length + 1 : known.includes(k) ? known.indexOf(k) : known.length);
  return [...n.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, count]) => ({ key, label: tierLabel(key), count }));
}

/** The rows of one Tier; '' keeps every row. */
export function byTier<T extends { tier?: string | null }>(rows: T[], key: string): T[] {
  return key ? rows.filter((r) => tierKeyOf(r.tier) === key) : rows;
}
