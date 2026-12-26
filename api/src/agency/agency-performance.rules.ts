/**
 * Agency Performance — the table each agency's figures are laid out in, by year.
 *
 * ── Since 2026-12-26 a cell counts CUSTOMERS, not deals ─────────────────────
 *
 * The owner found the numbers per year wrong: a cell counted every deal, cancelled ones too, in a
 * list called "brought customers". A cell is now the customers the agency brought, each once, in the
 * year it first brought them, and sold means a deal at Booking or later - the rules and the dates are
 * in `performance-customers.rules.ts`, which feeds this table (`PerformanceRow.deals` carries that
 * count). Decisions 1 and 2 below are replaced by it; 3 still holds, and so does the discipline of
 * counting out loud what has no year.
 *
 * Asked for on 2026-11-09 against a spreadsheet the owner already keeps: agency down the side,
 * 2023-2026 across the top, a Grand Total column and a Grand Total row.
 *
 * ── The three decisions this encodes (owner, 2026-11-09) ─────────────────────
 *
 * Each had a defensible alternative, and each changes every number on the page, so they are
 * written here rather than left implicit in a query:
 *
 *  1. A cell counts **every deal the agency introduced**, won or not. The module already holds a
 *     narrower rule — `SOLD_UNITS_DEFINITION` counts only deals that reached a won stage — and
 *     this is deliberately NOT that. Both are legitimate; they answer different questions, and
 *     the figures will differ, so each states which it is. Reusing the won-only rule here would
 *     have quietly turned "who brings us business" into "who closes".
 *  2. The year comes from **`bookingDate`**, the day the deal was made — not `createdAt`, which
 *     for an imported deal is the day of the IMPORT and would pile several years onto whichever
 *     year the migration ran.
 *  3. Legacy (Venio-imported) deals are **included**. The Deals board filters `dataScope: legacy`
 *     out on purpose, so this report deliberately disagrees with the board. Without them 2023 and
 *     2024 are nearly empty — most of the history this report exists to show.
 *
 * ── What must never be dropped ───────────────────────────────────────────────
 *
 * A deal with no agency, and a deal with no `bookingDate`, both have nowhere obvious to go. The
 * tempting thing is to leave them out of the query, and then the Grand Total is quietly not the
 * total of anything. Instead: a deal with no agency gets its own row, and deals with no date are
 * counted and reported as `undated` so the reader can see the report is not claiming to cover
 * them. Same discipline as the row caps `TruncatedNotice` announces on the list screens.
 */

/** One row of the aggregate: an agency, a year and its count (customers since 2026-12-26). */
export interface PerformanceRow {
  agencyId: string | null;
  agencyName: string | null;
  year: number;
  deals: number;
}

export interface PerformanceAgency {
  agencyId: string | null;
  name: string;
  /** Deals per year. A year with none is absent, not zero — the view renders the blank. */
  byYear: Record<number, number>;
  total: number;
}

export interface PerformanceTable {
  /** The year columns actually shown — the selection, or every year when nothing was selected. */
  years: number[];
  /**
   * Every year present in the data, selected or not, so the picker can still offer a year the
   * current view has filtered out. Computed before the filter for exactly that reason.
   */
  availableYears: number[];
  agencies: PerformanceAgency[];
  grandTotal: { byYear: Record<number, number>; total: number };
  /** Deals with no date of any kind, so they sit in no year column. */
  undated: number;
  /**
   * Deals placed in a year by the Venio mirror's EXPECTED CLOSE DATE rather than a real deal date.
   *
   * Said out loud because it is a proxy, not a fact. The Venio import writes a booking without
   * `bookingDate` — it records the stage, the value and the seller and simply drops the day the
   * deal was made (`deals.service.ts`, the `toCreate.push` in the venio branch). The excel import
   * does set it, from the sheet's "Deal Date" column, which is why some years look complete and
   * others are empty.
   *
   * So for a Venio-imported deal there is no deal date anywhere in this database, and the only
   * date left is the expected close date on `venio_deals`. Using it puts the deal in roughly the
   * right year; presenting that silently as its deal date would not be honest, hence this count
   * and the note the page prints beside it.
   */
  byProxyDate: number;
  /**
   * Deals whose only date is in the FUTURE, so they are in no year column.
   *
   * A performance report covers work that has happened. A future year column is either a typo in a
   * booking date or — more often — the expected close date of a deal that is still open, which says
   * when somebody hopes it will close and nothing at all about when it was introduced. Either way
   * it invents a year: the owner saw a 2027 column holding one deal on 2026-11-09.
   *
   * Counted and reported rather than dropped, like {@link PerformanceTable.undated}.
   */
  future: number;
  definition: string;
}

/** Said on the page, because a figure nobody can define is a figure nobody can check. */
export const AGENCY_PERFORMANCE_DEFINITION =
  'Customers each agency brought us, each customer once, in the year the agency first brought them - counted as the '
  + 'agency\'s Customers Brought tab counts them: customers registered to the agency, office visits where it brought a '
  + 'customer, attended appointments, and deals, joined by lead and phone number. Imports from Venio and Excel included. '
  + 'Sold units: units on those customers\' deals at Booking or a later stage (Booking, Deposit, Contract, Transfer, Completed).';

/** The label for deals whose agency field is empty. Never dropped — see the note above. */
export const NO_AGENCY_LABEL = 'No agency recorded';

/**
 * Shape the aggregate into the table.
 *
 * Years come from the data rather than from a parameter: a report that hard-codes 2023-2026 is
 * wrong on 1 January, and silently — the new year's deals would simply not appear.
 */
export function buildPerformanceTable(
  rows: readonly PerformanceRow[],
  undated = 0,
  selectedYears?: readonly number[] | null,
  byProxyDate = 0,
  future = 0,
): PerformanceTable {
  const byAgency = new Map<string, PerformanceAgency>();
  const grandByYear: Record<number, number> = {};
  const years = new Set<number>();

  /**
   * Taken from ALL rows, before any filtering — the picker must keep offering a year the current
   * view has hidden, or choosing 2025 alone would make every other year unreachable.
   */
  const availableYears = [...new Set(rows.filter((r) => Number(r.deals) > 0).map((r) => r.year))]
    .sort((a, b) => a - b);

  /**
   * An empty selection means "all", not "none".
   *
   * A request for years that hold no deals is honoured literally and yields an empty table, which
   * is the truthful answer. Falling back to "all" there would answer a different question from the
   * one asked and the reader would have no way to tell.
   */
  const wanted = selectedYears && selectedYears.length ? new Set(selectedYears) : null;

  for (const r of rows) {
    const deals = Number(r.deals) || 0;
    if (deals <= 0) continue;
    if (wanted && !wanted.has(r.year)) continue;
    const key = r.agencyId ?? '\u0000none';
    let agency = byAgency.get(key);
    if (!agency) {
      agency = {
        agencyId: r.agencyId,
        name: r.agencyName?.trim() || NO_AGENCY_LABEL,
        byYear: {},
        total: 0,
      };
      byAgency.set(key, agency);
    }
    agency.byYear[r.year] = (agency.byYear[r.year] ?? 0) + deals;
    agency.total += deals;
    grandByYear[r.year] = (grandByYear[r.year] ?? 0) + deals;
    years.add(r.year);
  }

  const agencies = [...byAgency.values()].sort(
    // Biggest first, as the owner's sheet is sorted. Name breaks ties so the order is stable
    // between requests — an unstable sort makes two screenshots of the same data disagree.
    (a, b) => b.total - a.total || a.name.localeCompare(b.name),
  );

  return {
    // Only years that actually carry deals in the selection become columns: a chosen year with
    // nothing in it would draw an empty column that reads as a data fault rather than a quiet year.
    years: [...years].sort((a, b) => a - b),
    availableYears,
    agencies,
    grandTotal: {
      byYear: grandByYear,
      total: agencies.reduce((s, a) => s + a.total, 0),
    },
    undated,
    byProxyDate,
    future,
    definition: AGENCY_PERFORMANCE_DEFINITION,
  };
}

/**
 * `?sold=none` - the agencies that brought customers and have not sold (requested 2026-12-03, from
 * the Performance tab: "agency bring customer and not sold for us ... the agency list who bring us
 * the customer but they did not sold for us").
 *
 * ── What it means, exactly ───────────────────────────────────────────────────
 *
 * A row of this report is an agency that INTRODUCED at least one deal in the selection (the years
 * shown, the project, the search). "Not sold" is the same selection with no deal in a won stage -
 * i.e. the rows whose Sold units cell is blank. So choosing 2026 and this filter answers "who
 * brought us customers in 2026 and closed nothing in 2026"; All years answers "never".
 *
 * ── The one case where a blank cell is not "has not sold" ────────────────────
 *
 * A won deal with no date, or dated after today, is in no year column - the report says so in its
 * notes - and so it is not in the Sold units cell either. An agency whose only won deal is like
 * that has a blank cell and HAS sold. Listing it here would send a manager to ask an agency why it
 * never sells when it did, so those agencies are left out of the list and counted (`leftOut`), and
 * the page says how many. Erring that way round is deliberate: this list is acted on.
 *
 * The row for deals with no agency is never in the list: it is not an agency anybody can call.
 */
export type PerformanceSoldFilter = 'none';

export function performanceSoldFilter(v?: string | null): PerformanceSoldFilter | null {
  return String(v ?? '').trim().toLowerCase() === 'none' ? 'none' : null;
}

export function agenciesWithoutSales(
  table: PerformanceTable,
  /** Agencies with a won deal among the deals the table counted. */
  soldCounted: ReadonlySet<string>,
  /** Agencies with a won deal the table could not place in a year (no date, or a future one). */
  soldUncounted: ReadonlySet<string> = new Set(),
): { table: PerformanceTable; leftOut: number } {
  let leftOut = 0;
  const agencies = table.agencies.filter((a) => {
    if (!a.agencyId || soldCounted.has(a.agencyId)) return false;
    if (soldUncounted.has(a.agencyId)) { leftOut += 1; return false; }
    return true;
  });
  // The totals are the totals of the rows that remain - never the unfiltered ones left above a
  // shorter list - and a year none of them has a deal in is not a column.
  const byYear: Record<number, number> = {};
  for (const a of agencies) {
    for (const [y, n] of Object.entries(a.byYear)) byYear[Number(y)] = (byYear[Number(y)] ?? 0) + n;
  }
  return {
    table: {
      ...table,
      years: Object.keys(byYear).map(Number).sort((a, b) => a - b),
      agencies,
      grandTotal: { byYear, total: agencies.reduce((s, a) => s + a.total, 0) },
    },
    leftOut,
  };
}

/**
 * The words of a search on the performance report (owner, 2026-11-30: "search by agency name or
 * key words name or unit number").
 *
 * The same rule as every other search box here (`SearchField` / `useTextFilter`): split on
 * spaces, and EVERY word must match somewhere. "anna 1203" finds the deal on unit 1203 at an
 * agency Anna looks after, whichever field each word lands in.
 *
 * Capped, because each word becomes a group of ILIKE tests in the query: eight words is more than
 * anyone types into a search box, and a pasted paragraph should not become a hundred-clause scan.
 */
export const PERFORMANCE_SEARCH_MAX_WORDS = 8;
export const PERFORMANCE_SEARCH_MAX_WORD_LENGTH = 100;

export function performanceSearchWords(q?: string | null): string[] {
  return [...new Set(
    String(q ?? '')
      .trim()
      .split(/\s+/)
      .map((w) => w.slice(0, PERFORMANCE_SEARCH_MAX_WORD_LENGTH))
      .filter(Boolean),
  )].slice(0, PERFORMANCE_SEARCH_MAX_WORDS);
}
