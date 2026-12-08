import { SellerGroup, SaleStatusRow } from './saleStatusGroups';

/**
 * Sale Status export rows (owner, 2026-10-27): "export excel and pdf".
 *
 * The rows are built here, with no jsPDF and no Blob, for two reasons. It makes the arithmetic
 * testable with the rest of the suite (api specs can import `web/src/utils`), and it means the
 * spreadsheet and the PDF are the SAME rows formatted two ways rather than two lists that drift —
 * the mistake already waiting in this codebase, where the Office Visits PDF keeps its column order
 * in two separate arrays.
 *
 * ## What a row is
 *
 * The export mirrors the screen: one row per salesperson carrying their totals, then one row per
 * agency underneath. The first column says which, so a spreadsheet can filter to `Agency` and
 * pivot, or to `Salesperson` and read the totals, out of one file. A flat agency-only export would
 * lose the seller totals; a seller-only export would lose the detail.
 *
 * ## Numbers stay numbers
 *
 * Counts and money are emitted as numbers, not as "฿1.2M". A spreadsheet column of formatted
 * strings cannot be summed, which is most of why somebody exports to Excel at all. The PDF wrapper
 * formats them on the way out, so the readable form exists in exactly one place.
 */

export const SALE_STATUS_HEADERS = [
  'Row', 'Salesperson', 'Agency', 'Code', 'Status',
  'CTN rooms', 'Booked', 'Deals', 'Won', 'Deal value', 'Mango', 'Mango value',
  'Latest', 'Agreement',
] as const;

/** Column indices holding money, for the PDF's number formatting and right alignment. */
export const MONEY_COLS = [9, 11] as const;
/** Column indices holding plain counts. */
export const COUNT_COLS = [5, 6, 7, 8, 10] as const;

export type ExportCell = string | number;

export interface SaleStatusExportRow {
  /** 'seller' rows carry the group totals; 'agency' rows are the detail underneath. */
  level: 'seller' | 'agency';
  cells: ExportCell[];
}

/** The row a salesperson gets: their own totals, and the status breakdown as one readable cell. */
function sellerRow<T extends SaleStatusRow>(g: SellerGroup<T>): SaleStatusExportRow {
  return {
    level: 'seller',
    cells: [
      'Salesperson',
      g.saleName,
      `${g.agencies} ${g.agencies === 1 ? 'agency' : 'agencies'}`,
      '',
      g.statuses.map((s) => `${s.status} ${s.count}`).join(' · '),
      g.ctnRooms,
      g.ctnBooked,
      g.deals,
      g.dealsWon,
      g.dealValue,
      g.mangoSales,
      g.mangoValue,
      '',
      g.disagreements === 0 ? 'all agree' : `${g.disagreements} of ${g.agencies} disagree`,
    ],
  };
}

/** The shape an agency row needs. The page's row type is wider and the extra fields are ignored. */
export interface ExportableAgencyRow {
  agencyName: string;
  agencyCode: string;
  agencyStatus: string;
  ctn: { rooms: number; booked: number; latestStatus: string | null; latestAt: string | null };
  deal: { total: number; won: number; value: number; latestStage: string | null; latestAt: string | null };
  mango: { sales: number; value: number };
  disagreement: string[];
}

/**
 * The newest thing anybody recorded, phrased the way the screen phrases it: the room's own status
 * if there is one, otherwise the deal's stage. A blank means nothing was recorded, which is itself
 * the answer — so it is left blank rather than filled with a dash that sorts like data.
 */
function latestOf(r: ExportableAgencyRow, fmtDate: (iso: string) => string): string {
  if (r.ctn.latestAt) return `${r.ctn.latestStatus ?? ''} ${fmtDate(r.ctn.latestAt)}`.trim();
  if (r.deal.latestAt) return `${r.deal.latestStage ?? ''} ${fmtDate(r.deal.latestAt)}`.trim();
  return '';
}

function agencyRow(r: ExportableAgencyRow, seller: string, fmtDate: (iso: string) => string): SaleStatusExportRow {
  return {
    level: 'agency',
    cells: [
      'Agency',
      seller,                      // repeated, so a filtered-to-Agency sheet still knows whose it is
      r.agencyName,
      r.agencyCode,
      r.agencyStatus,
      r.ctn.rooms,
      r.ctn.booked,
      r.deal.total,
      r.deal.won,
      r.deal.value,
      r.mango.sales,
      r.mango.value,
      latestOf(r, fmtDate),
      // every disagreement, not just the first — the screen truncates to "+2" because a cell is
      // narrow, but an export has no excuse for dropping findings
      r.disagreement.length === 0 ? 'agree' : r.disagreement.join(' · '),
    ],
  };
}

export function buildSaleStatusRows<T extends SaleStatusRow & ExportableAgencyRow>(
  groups: SellerGroup<T>[],
  fmtDate: (iso: string) => string,
): SaleStatusExportRow[] {
  const out: SaleStatusExportRow[] = [];
  for (const g of groups) {
    out.push(sellerRow(g));
    for (const r of g.rows) out.push(agencyRow(r, g.saleName, fmtDate));
  }
  return out;
}

export interface SaleStatusExportMeta {
  /** True when any filter is on, which changes what the seller totals mean. */
  filtered: boolean;
  sellers: number;
  agencyRows: number;
  /** The server's own counting rules, printed rather than restated. */
  basis: string[];
  /** The period of the figures, as the page shows it. */
  dates?: string;
}

/**
 * The lines printed under the table and appended to the spreadsheet.
 *
 * The filter caveat is first and is not optional. A seller row in a filtered export is the total of
 * their MATCHING agencies, and an exported file outlives the screen that explained it — somebody
 * opens it next week with no memory of which filter was on. Leaving that out is how a number gets
 * quoted in a meeting as a seller's whole book.
 */
export function saleStatusNotes(meta: SaleStatusExportMeta): string[] {
  const scope = meta.filtered
    ? `FILTERED EXPORT — ${meta.sellers} salespeople, ${meta.agencyRows} matching agencies. `
      + 'Each salesperson row totals only their agencies in this file, NOT their whole book.'
    : `${meta.sellers} salespeople, ${meta.agencyRows} agency rows — no filter applied.`;
  return [scope, ...(meta.dates ? [`Period: ${meta.dates}`] : []), ...meta.basis];
}
