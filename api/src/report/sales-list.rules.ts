import { contractValueOf, dealTypeOf, splitContractValues } from '../deals/deal-kind';

/**
 * The sales list on One Report (owner, 2026-10-16): who sold which project, which room, for how
 * much, this period.
 *
 * ── Where the figures come from, and what they are NOT ──────────────────────
 *
 * One row per CLOSED-WON deal, from the same `Booking` rows and the same won stages that Closed
 * Deals reads, valued through the same `contractValueOf`. That is deliberate: the two screens are
 * answering the same question and had better not disagree, and the rule for what a deal is worth
 * (a sale's net price, a rental's total contract rent) already lives in one place.
 *
 * It is NOT the same figure as One Report's "Total Deals (Value)" card above it. That card counts
 * `AgencyCommission` rows — commission posted in the period — while this table counts deals CLOSED
 * in the period. A deal closed in September whose commission posts in October appears in the card
 * this month and in this table last month. Both are right; they answer different questions, and the
 * page says so under the table rather than leaving two numbers side by side for somebody to
 * reconcile at a meeting.
 *
 * A seller with no sale this period is absent, not a zero row: this is a list of sales, not a
 * league table of people.
 */

export interface SalesListBooking {
  id: string;
  bookingNo?: string | null;
  dealName?: string | null;
  status: string;
  stageChangedAt?: Date | string | null;
  createdAt?: Date | string | null;
  projectName?: string | null;
  unit?: string | null;
  roomType?: string | null;
  unitCount?: number | null;
  customerName?: string | null;
  saleId?: string | null;
  closerId?: string | null;
  agencyId?: string | null;
  /** The seller's name as an import received it — shown when nobody is attributed yet. */
  importedSellerName?: string | null;
  // valued through deal-kind, never re-implemented here
  dealType?: string | null;
  sellingPrice?: number | null;
  discount?: number | null;
  rentMonthly?: number | null;
  rentMonths?: number | null;
}

export interface SalesListRow {
  id: string;
  bookingNo: string | null;
  dealName: string | null;
  closedAt: Date | string | null;
  project: string | null;
  unit: string | null;
  roomType: string | null;
  units: number;
  customerName: string | null;
  sellerId: string | null;
  sellerName: string | null;
  /**
   * The name an import carried, when no account is attributed. It is shown instead of a dash so a
   * sale nobody is credited with says WHOSE name was on it — that is the row an administrator maps
   * in Settings, and an empty cell hides the work.
   */
  importedSellerName: string | null;
  closerId: string | null;
  closerName: string | null;
  agencyId: string | null;
  agencyName: string | null;
  dealType: 'sale' | 'rental';
  value: number;
}

export interface Names {
  user: Map<string, string>;
  agency: Map<string, string>;
}

/**
 * One row, with the names beside the ids rather than instead of them: a seller who has left the
 * company still sold this unit, and the row has to stay readable and findable.
 */
export function salesListRow(b: SalesListBooking, names: Names): SalesListRow {
  const name = (id?: string | null) => (id ? names.user.get(id) ?? null : null);
  return {
    id: b.id,
    bookingNo: b.bookingNo ?? null,
    dealName: b.dealName ?? null,
    closedAt: b.stageChangedAt ?? b.createdAt ?? null,
    project: b.projectName ?? null,
    unit: b.unit ?? null,
    roomType: b.roomType ?? null,
    units: Number(b.unitCount ?? 1) || 1,
    customerName: b.customerName ?? null,
    sellerId: b.saleId ?? null,
    sellerName: name(b.saleId),
    importedSellerName: b.saleId ? null : (b.importedSellerName ?? null),
    closerId: b.closerId ?? null,
    closerName: name(b.closerId),
    agencyId: b.agencyId ?? null,
    agencyName: b.agencyId ? names.agency.get(b.agencyId) ?? null : null,
    dealType: dealTypeOf(b),
    value: contractValueOf(b),
  };
}

/** Newest first, because the question is "what did we sell" and the answer starts with today. */
export function sortSalesList(rows: SalesListRow[]): SalesListRow[] {
  return [...rows].sort((a, b) => {
    const at = a.closedAt ? new Date(a.closedAt).getTime() : 0;
    const bt = b.closedAt ? new Date(b.closedAt).getTime() : 0;
    return bt - at;
  });
}

export interface SalesListTotals {
  deals: number;
  units: number;
  salesValue: number;
  rentalValue: number;
  rentalDeals: number;
  sellers: number;
  projects: number;
}

/**
 * Sales money and rental money are two totals, never one mixed number — the rule comes from
 * `splitContractValues`, which every other report already uses. `sellers` counts the people who
 * actually sold something, so it is a count of names on the list rather than of staff on the payroll.
 */
export function salesListTotals(rows: SalesListRow[]): SalesListTotals {
  const split = splitContractValues(rows);
  return {
    deals: rows.length,
    units: rows.reduce((n, r) => n + (r.units || 0), 0),
    salesValue: split.salesValue,
    rentalValue: split.rentalValue,
    rentalDeals: split.rentalDeals,
    sellers: new Set(rows.map((r) => r.sellerId ?? r.sellerName).filter(Boolean)).size,
    projects: new Set(rows.map((r) => r.project).filter(Boolean)).size,
  };
}

export interface SellerSubtotal {
  sellerId: string | null;
  sellerName: string;
  deals: number;
  units: number;
  salesValue: number;
  rentalValue: number;
}

/**
 * Per-seller subtotals, biggest sales value first.
 *
 * A deal with no seller recorded is kept under "Unassigned" rather than dropped: money that was
 * taken with nobody's name on it is the row a manager most needs to see.
 */
export function bySeller(rows: SalesListRow[]): SellerSubtotal[] {
  const map = new Map<string, SellerSubtotal>();
  for (const r of rows) {
    const key = r.sellerId ?? r.sellerName ?? r.importedSellerName ?? '__none__';
    const entry = map.get(key) ?? {
      sellerId: r.sellerId ?? null,
      // An imported name with nobody mapped to it reads as that name, marked, rather than as
      // "Unassigned" — the subtotal then tells an administrator which mapping is worth making.
      sellerName: r.sellerName
        ?? r.sellerId
        ?? (r.importedSellerName ? `${r.importedSellerName} (not mapped)` : 'Unassigned'),
      deals: 0, units: 0, salesValue: 0, rentalValue: 0,
    };
    entry.deals += 1;
    entry.units += r.units || 0;
    if (r.dealType === 'rental') entry.rentalValue += r.value;
    else entry.salesValue += r.value;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.salesValue - a.salesValue || b.deals - a.deals);
}

/** The line the page prints under the table, so nobody reconciles two different questions. */
export const SALES_LIST_BASIS =
  'Deals CLOSED in this period, from the same rows as Closed Deals. The "Total Deals (Value)" card '
  + 'above counts commission posted in the period, which is a different question — a deal closed in '
  + 'one month can post its commission in the next.';
