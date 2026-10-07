/**
 * Two numbers per agency, without reading every commission row (2026-10-07).
 *
 * Found by measuring, not by reading: `/api/agencies` had a 95th-percentile latency of **0.73s**
 * while every other endpoint measured sat at 0.07s or below — ten times slower, on the page Sales
 * opens first.
 *
 * The list included this for every agency it returned:
 *
 *     commissions: { select: { type: true, amount: true } }
 *
 * …and then summed the rows in JavaScript. Every commission row ever recorded, for every agency on
 * the page, carried across the wire so the server could add up two figures. The cost grows with the
 * business: nothing caps it, and the query has no `take` of its own unless the caller passes a
 * limit, so a quiet month and a busy year look the same to the code and very different to the
 * person waiting.
 *
 * The database can add. One grouped query returns a row per (agency, type) instead of a row per
 * commission, and these helpers keep the shaping honest and testable.
 */

/** What Prisma's groupBy gives back; `_sum.amount` is a Decimal, or null for an empty group. */
export interface CommissionGroup {
  agencyId: string;
  type: string;
  _sum: { amount: unknown };
}

export interface AgencyTotals {
  totalCommission: number;
  totalBonus: number;
}

export const NO_TOTALS: AgencyTotals = { totalCommission: 0, totalBonus: 0 };

/**
 * Index the grouped rows by agency.
 *
 * `Number()` on a Prisma Decimal is the same conversion the old code did per row; doing it once per
 * group rather than once per row is the only change. A null sum — which is what an empty group
 * yields — becomes 0 rather than NaN, and a type nobody recognises is ignored instead of being
 * quietly added to one of the two buckets.
 */
export function totalsByAgency(groups: readonly CommissionGroup[]): Map<string, AgencyTotals> {
  const out = new Map<string, AgencyTotals>();
  for (const g of groups) {
    const n = Number(g._sum?.amount ?? 0);
    const amount = Number.isFinite(n) ? n : 0;
    const row = out.get(g.agencyId) ?? { ...NO_TOTALS };
    if (g.type === 'commission') row.totalCommission += amount;
    else if (g.type === 'bonus') row.totalBonus += amount;
    out.set(g.agencyId, row);
  }
  return out;
}

/** An agency with no commissions at all has no group, and must still report zeros. */
export function totalsFor(map: Map<string, AgencyTotals>, agencyId: string): AgencyTotals {
  return map.get(agencyId) ?? NO_TOTALS;
}
