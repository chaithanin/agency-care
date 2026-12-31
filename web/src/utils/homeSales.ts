import type { IntelFilters, OverviewAnswer } from '../api/intelligence';

/**
 * Sold units and reservations on the Home page (owner, 2026-12-28: "show here the category of sold
 * units meaning all our units we made reservations sold"). The owner chose a Sold tile, a Reservation
 * tile and a Sold column in Seller Performance, with the Management Dashboard's numbers. So nothing is
 * counted here: the figures are the dashboard's own (GET /intelligence/overview), for the Home page's
 * dates, team and salesperson.
 *
 *   - Sold: every unit sold in the dates, each once - Mango's rooms plus the won deals Mango does not
 *     have (api/src/intelligence/intelligence.sold.ts).
 *   - Reservation: deals on the Reservation side of the Holding / Reservation stage now; the dates do
 *     not hide them. The Home page's Holding tile counts the holding side, so the two never overlap.
 *   - Sold per salesperson: the Salesperson scorecard's units sold. A sale counts for its salesperson
 *     and its closer, so the column can add up to more than the tile.
 *   - Holding per salesperson (owner, 2026-12-30, a phone screenshot of Seller Performance with its
 *     column line boxed: "Please add ... holding. And also fix the data it is not correct because today
 *     we sold units"; today's units were on the deal board's Holding / Reservation stage, which Sold
 *     never counts; asked, "Holding only"): the scorecard's holdings - deals on the Holding side of
 *     that stage now, as the Management Dashboard counts them. Like the Reservation tile, the dates do
 *     not hide them.
 */
export interface HomeSales {
  /** Units sold in the dates. */
  sold: number;
  /** Of them, Mango's rooms and the won deals Mango does not have. */
  mango: number;
  deals: number;
  /** Sales value of the units sold, in baht. */
  amount: number;
  /** Deals on the Reservation stage now, and their value. */
  reservations: number;
  reservationAmount: number;
  /** Units sold by salesperson (employee id). */
  bySeller: Record<string, number>;
  /** Deals on the Holding side now, by salesperson (employee id). */
  holdingBySeller: Record<string, number>;
}

export function homeSalesFrom(a: Pick<OverviewAnswer, 'headline' | 'sellers'>): HomeSales {
  const s = a.headline.sales;
  const r = a.headline.reservations;
  const bySeller: Record<string, number> = {};
  const holdingBySeller: Record<string, number> = {};
  for (const row of a.sellers?.rows ?? []) { bySeller[row.sellerId] = row.sales ?? 0; holdingBySeller[row.sellerId] = row.holdings ?? 0; }
  return {
    sold: s.value ?? 0, mango: s.mangoUnits ?? 0, deals: s.dealUnits ?? 0, amount: s.amount ?? 0,
    reservations: r.value ?? 0, reservationAmount: r.amount ?? 0, bySeller, holdingBySeller,
  };
}

/** The Home page's filters as the Management Dashboard reads them: the same ids, from and to included. */
export function homeSalesFilters(p: { from: string; to: string; team?: string; seller?: string }): IntelFilters {
  return { from: p.from, to: p.to, ...(p.team ? { teamId: p.team } : {}), ...(p.seller ? { sellerId: p.seller } : {}) };
}

/**
 * A refusal means this account may not open the Management Dashboard (management and the sales team
 * only): the tiles and the column are left out rather than shown as an error.
 */
export const isNotForThisAccount = (e: unknown): boolean => {
  const status = (e as { response?: { status?: number } } | null)?.response?.status;
  return status === 403 || status === 401;
};
