/**
 * Sale Status, grouped by salesperson (owner, 2026-10-27).
 *
 * The page was one flat row per salesperson x agency, thirteen columns wide, twenty-five rows to a
 * page. A seller looking after nine agencies was nine rows, so the question the owner actually asks
 * -- "what is in this seller's book, and what state is it in?" -- took scrolling and mental
 * arithmetic, and a busy seller could straddle a page boundary.
 *
 * So: one row per salesperson, expandable to the agencies underneath. The per-agency detail is not
 * summarised away -- it moved inside the expansion unchanged.
 *
 * ## The one rule that matters here
 *
 * A group's figures are computed from THE ROWS IT IS GIVEN, which are the rows left after the
 * page's filters. With "Booked only" on, a seller's line therefore describes their booked agencies
 * and not their whole book -- and the page says so on screen while a filter is active.
 *
 * The alternative -- parent totals from everything, children from the filtered set -- is the bug
 * this codebase keeps meeting: two rules deciding one number, so a row and its own children
 * disagree and neither is wrong on its own terms.
 *
 * ## Why a seller's agency count can exceed the agency total above
 *
 * `AgencyAssignment` is many-to-many, so an agency with three sellers is counted in three groups.
 * That is the server's rule, written down in `api/src/report/sale-agency-status.rules.ts`, and this
 * file keeps it rather than picking one seller per agency -- every rule for picking is wrong for
 * somebody. Inside one group there is exactly one row per agency, which is why the per-agency
 * counts below need no de-duplication while the page's summary cards do.
 */

/** The fields grouping needs. The page's own row type is wider and passes through untouched. */
export interface SaleStatusRow {
  saleId: string;
  saleName: string;
  agencyId: string;
  agencyStatus: string;
  ctn: { rooms: number; booked: number };
  deal: { total: number; open: number; won: number; value: number };
  mango: { sales: number; value: number };
  disagreement: string[];
}

/** One agency status and how many of this seller's agencies are in it. */
export interface StatusCount {
  status: string;
  count: number;
}

/** An agency any of the three sources has a sale for: the server's `hasSale` (sale-agency-status.rules.ts). */
export const hasSale = (r: Pick<SaleStatusRow, 'ctn' | 'deal' | 'mango'>) => r.ctn.booked > 0 || r.deal.won > 0 || r.mango.sales > 0;

/**
 * The choices of the Sale filter. Each card above the table sets the one that yields its own rows, so the
 * card, the filter and the list cannot mean different things.
 */
export const SALE_FILTERS: Record<string, { label: string; test: (r: SaleStatusRow) => boolean }> = {
  with: { label: 'With a sale', test: hasSale },
  without: { label: 'Without a sale', test: (r) => !hasSale(r) },
  booked: { label: 'Room booked in Booking', test: (r) => r.ctn.booked > 0 },
  held: { label: 'Room on hold or reserved', test: (r) => r.ctn.rooms > r.ctn.booked },
  mango: { label: 'Sold in Mango', test: (r) => r.mango.sales > 0 },
  disagree: { label: 'Sources disagree', test: (r) => r.disagreement.length > 0 },
};

export interface SellerGroup<T extends SaleStatusRow = SaleStatusRow> {
  saleId: string;
  saleName: string;
  /** Agencies in this group. One row per agency, so this is both. */
  agencies: number;
  /** "which statuses, and how many of each" -- the breakdown shown on the collapsed row. */
  statuses: StatusCount[];
  ctnRooms: number;
  ctnBooked: number;
  /** Agencies with a sale in any of the three sources. */
  agenciesWithBooking: number;
  agenciesWithoutBooking: number;
  deals: number;
  dealsOpen: number;
  dealsWon: number;
  dealValue: number;
  mangoSales: number;
  mangoValue: number;
  /** Agencies where the three sources disagree -- the figure worth opening the group for. */
  disagreements: number;
  /** The rows themselves, in the order they arrived, for the expansion. */
  rows: T[];
}

/**
 * Group rows by salesperson, aggregating only what is passed in.
 *
 * Seller order is by name, matching the server's own ordering so the list does not reshuffle when
 * a filter changes. Status order is commonest first, then alphabetical, so the breakdown reads
 * usefully instead of in whatever order the data happened to arrive.
 */
export function groupBySeller<T extends SaleStatusRow>(rows: T[]): SellerGroup<T>[] {
  const byId = new Map<string, T[]>();
  for (const r of rows) {
    const list = byId.get(r.saleId);
    if (list) list.push(r);
    else byId.set(r.saleId, [r]);
  }

  const groups: SellerGroup<T>[] = [];
  for (const [saleId, list] of byId) {
    const statusCounts = new Map<string, number>();
    for (const r of list) statusCounts.set(r.agencyStatus, (statusCounts.get(r.agencyStatus) ?? 0) + 1);

    const withBooking = list.filter(hasSale).length;

    groups.push({
      saleId,
      saleName: list[0].saleName,
      agencies: list.length,
      statuses: [...statusCounts.entries()]
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
      ctnRooms: list.reduce((n, r) => n + r.ctn.rooms, 0),
      ctnBooked: list.reduce((n, r) => n + r.ctn.booked, 0),
      agenciesWithBooking: withBooking,
      agenciesWithoutBooking: list.length - withBooking,
      deals: list.reduce((n, r) => n + r.deal.total, 0),
      dealsOpen: list.reduce((n, r) => n + r.deal.open, 0),
      dealsWon: list.reduce((n, r) => n + r.deal.won, 0),
      dealValue: list.reduce((n, r) => n + r.deal.value, 0),
      mangoSales: list.reduce((n, r) => n + r.mango.sales, 0),
      mangoValue: list.reduce((n, r) => n + r.mango.value, 0),
      disagreements: list.filter((r) => r.disagreement.length > 0).length,
      rows: list,
    });
  }

  return groups.sort((a, b) => a.saleName.localeCompare(b.saleName));
}
