/**
 * The deals behind one number of the Lead Status Quantitative Report (B2, owner 2026-12-09, 64.jpg:
 * "clicking a number opens the list"). Pure: deals.service `report` hands over its own rows, so the
 * list is cut from exactly the deals the number counted.
 *
 *   row  a row's `key` (Sales team | Closer team), or '' for every row (the Total line)
 *   col  a column key (open, followUp1 … cancelled), or `customers` for every deal of the row
 *
 * Newest stage move first. At most LIST_LIMIT deals; `total` says how many there were.
 */
import type { ReportBucket } from '../common/report-status-stage';

export const REPORT_CELL_COLUMNS: readonly ReportBucket[] = [
  'open', 'followUp1', 'followUp2', 'followUp3', 'holding', 'followUp4', 'reservation', 'missed', 'closedDeals', 'cancelled',
];
export const LIST_LIMIT = 500;

export interface CellDeal {
  id: string;
  leadId?: string | null;
  customerName?: string | null;
  projectName?: string | null;
  bookingNo?: string | null;
  stageChangedAt?: Date | null;
  updatedAt?: Date | null;
  createdAt?: Date | null;
}
export interface CellRow<D extends CellDeal> {
  key: string;
  salesName: string;
  closerName: string;
  cells: { deal: D; col: ReportBucket }[];
}

export interface CellListItem {
  id: string;
  leadId: string | null;
  customerName: string;
  projectName: string | null;
  dealNo: string | null;
  column: ReportBucket;
  salesName: string;
  closerName: string;
  /** When the deal reached its current stage, else when it last changed. */
  since: Date | null;
}
export interface CellList {
  row: string;
  col: string;
  total: number;
  /** Customers behind the list: a customer with two deals is one. */
  customers: number;
  deals: CellListItem[];
}

export function isCellColumn(col: string): col is ReportBucket | 'customers' {
  return col === 'customers' || (REPORT_CELL_COLUMNS as readonly string[]).includes(col);
}

export function reportCellList<D extends CellDeal>(rows: CellRow<D>[], row: string, col: string): CellList {
  if (!isCellColumn(col)) return { row, col, total: 0, customers: 0, deals: [] };
  const picked = rows
    .filter((r) => !row || r.key === row)
    .flatMap((r) => r.cells.filter((c) => col === 'customers' || c.col === col).map((c) => ({ r, c })));
  const at = (d: D) => d.stageChangedAt ?? d.updatedAt ?? d.createdAt ?? null;
  picked.sort((a, b) => (at(b.c.deal)?.getTime() ?? 0) - (at(a.c.deal)?.getTime() ?? 0) || a.c.deal.id.localeCompare(b.c.deal.id));
  const customers = new Set(picked.map(({ c }) => c.deal.leadId || c.deal.customerName || c.deal.id)).size;
  return {
    row, col, total: picked.length, customers,
    deals: picked.slice(0, LIST_LIMIT).map(({ r, c }) => ({
      id: c.deal.id,
      leadId: c.deal.leadId ?? null,
      customerName: c.deal.customerName?.trim() || '—',
      projectName: c.deal.projectName ?? null,
      dealNo: c.deal.bookingNo ?? null,
      column: c.col,
      salesName: r.salesName,
      closerName: r.closerName,
      since: at(c.deal),
    })),
  };
}
