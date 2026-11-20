/**
 * Reads the Mango "sales by agent" report, exactly as Mango exports it (owner, 2026-11-20).
 *
 * The file is named .xls but it is not a spreadsheet: it is an HTML page holding one <table>
 * (UTF-8, with a byte-order mark). Excel opens it, which is why it looks like one. So it is read as
 * HTML here, and a real .xlsx is refused with a message saying which file to upload instead.
 *
 * The table, as exported on 2026-11-19 for Love It Wongamat and Harmonia City Garden:
 *
 *   header row 1  No. | Sale Code (Agent) | Sale (Agent) | Customer Name | <customer type> |
 *                 <unit status> | Project / plot / room recommended (3 columns wide) | Book Date |
 *                 Contract Date(by Receipt) | Transfer Date(by Receipt) | Price by contract |
 *                 Sale (Old) | <amount paid> | Cancel Status | Unit/Room (Original)
 *   header row 2  Project | Area / Building | Unit/Room        (the 3 columns above)
 *   group row     <project name>
 *   data rows     17 cells each
 *   Total, Grand Total
 *
 * Columns are found BY NAME, not by position, so a column Mango adds or moves later is either
 * still found or reported by name - never silently read from the wrong place.
 *
 * The Grand Total is the sum of "Price by contract". It is checked against the rows read: a file
 * cut short (a partial download, a page of a paged export) has rows missing and a total that no
 * longer agrees, and that is refused instead of being stored as the whole history.
 *
 * Not to the satang, though. Mango prints each price rounded to 2 places but sums the unrounded
 * values: the Harmonia export of 2026-11-19 has rows adding to 1,131,748,368.50 against a Grand
 * Total of 1,131,748,368.48. Rounding moves each row by at most half a satang, so the check allows
 * that much per row (`totalTolerance`) - a missing row, worth a unit's price, is far beyond it.
 */

export const PROJECT_GROUP_HEADER = 'Project / plot / room recommended';

/** The columns this report must have, by the name Mango prints. */
export const COLUMNS = {
  no: 'No.',
  agentCode: 'Sale Code (Agent)',
  agentName: 'Sale (Agent)',
  customerName: 'Customer Name',
  customerType: 'สัดส่วนลูกค้า(โควตา)',
  unitStatus: 'สถานะห้อง',
  project: 'Project',
  building: 'Area / Building',
  unit: 'Unit/Room',
  bookDate: 'Book Date',
  contractDate: 'Contract Date(by Receipt)',
  transferDate: 'Transfer Date(by Receipt)',
  price: 'Price by contract',
  saleStaff: 'Sale (Old)',
  paidAmount: 'จำนวนเงินทั้งหมด (จอง สัญญา ดาวน์ โอน)',
  cancelStatus: 'Cancel Status',
  originalUnit: 'Unit/Room (Original)',
} as const;

type Key = keyof typeof COLUMNS;

/** Without these the row is not a sale we can place: no unit, no date, no project. */
const REQUIRED: Key[] = ['no', 'agentCode', 'agentName', 'project', 'unit', 'bookDate', 'price'];

export type MangoSaleRow = {
  rowNo: number;
  agentCode: string | null;
  /** As Mango prints it, e.g. "At Home Real Estate Co., Ltd. (Agency)". */
  agentName: string | null;
  customerName: string | null;
  customerType: string | null;
  unitStatus: string | null;
  project: string;
  building: string | null;
  unit: string;
  /** Rooms on this booking: "408-409" is two. See `unitCount`. */
  units: number;
  /** yyyy-mm-dd */
  bookDate: string;
  contractDate: string | null;
  transferDate: string | null;
  /** In satang, so a sum is exact. */
  priceSatang: number;
  saleStaff: string | null;
  paidSatang: number | null;
  cancelStatus: string | null;
  originalUnit: string | null;
};

export type MangoSalesReport = {
  rows: MangoSaleRow[];
  /** Projects in the file, in the order they appear. */
  projects: string[];
  /** The file's own Grand Total, in satang. */
  grandTotalSatang: number | null;
};

export class MangoReportError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Text of one cell: tags dropped, entities decoded, whitespace collapsed. */
export function cellText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
      if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
      return ENTITIES[k] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

type Cell = { text: string; colspan: number };

/** Every <tr> as its cells. Comments are removed first: Mango's export is full of Angular ones. */
export function tableRows(html: string): Cell[][] {
  const body = html.replace(/<!--[\s\S]*?-->/g, '');
  const rows: Cell[][] = [];
  for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: Cell[] = [];
    for (const td of tr[1].matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)<\/t\1>/gi)) {
      const span = /colspan\s*=\s*["']?(\d+)/i.exec(td[2]);
      cells.push({ text: cellText(td[3]), colspan: span ? Math.max(1, parseInt(span[1], 10)) : 1 });
    }
    rows.push(cells);
  }
  return rows;
}

/** dd/mm/yyyy -> yyyy-mm-dd, or null for a blank. A malformed or impossible date throws. */
export function mangoDate(value: string, label: string, rowNo: number): string | null {
  const v = value.trim();
  if (!v) return null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) throw new MangoReportError(`Row ${rowNo}: ${label} "${v}" is not a dd/mm/yyyy date.`);
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new MangoReportError(`Row ${rowNo}: ${label} "${v}" is not a real date.`);
  }
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "4,100,000.00" -> 410000000 satang. Blank -> null. Anything else throws. */
export function satang(value: string, label: string, rowNo: number): number | null {
  const v = value.replace(/,/g, '').trim();
  if (!v) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(v)) throw new MangoReportError(`Row ${rowNo}: ${label} "${value}" is not an amount.`);
  const [whole, frac = ''] = v.replace('-', '').split('.');
  const n = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return v.startsWith('-') ? -n : n;
}

/**
 * Rooms on one booking.
 *
 * Mango writes a booking of two adjoining rooms as one row, "408-409". That is two units sold, and
 * counting it as one would put this agency a unit short. Only a short ascending run of room
 * numbers on the same floor is read as a range (at most 10 rooms); anything else is one unit, so a
 * unit name that merely contains a dash is never inflated.
 */
export function unitCount(unit: string): number {
  const m = /^\s*(\d{2,5})\s*-\s*(\d{2,5})\s*$/.exec(unit ?? '');
  if (!m) return 1;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (b <= a || b - a > 9 || m[1].length !== m[2].length) return 1;
  return b - a + 1;
}

/** Satang the rows may differ from the Grand Total by: half a satang of rounding per row. */
export function totalTolerance(rows: number): number {
  return Math.max(1, Math.ceil(rows / 2));
}

const blankToNull = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function parseMangoSalesReport(input: string | Buffer): MangoSalesReport {
  const buf = typeof input === 'string' ? null : input;
  if (buf && buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b) {
    throw new MangoReportError('This is an .xlsx workbook. Upload the file exactly as Mango exported it (the .xls), without opening and saving it in Excel.');
  }
  const html = (buf ? buf.toString('utf8') : (input as string)).replace(/^﻿/, '');
  if (!/<table\b/i.test(html)) {
    throw new MangoReportError('No table found. Upload the Mango sales report (.xls) exactly as exported.');
  }

  const rows = tableRows(html);
  const h1 = rows.findIndex((r) => r.some((c) => c.text === COLUMNS.agentCode) && r.some((c) => c.text === COLUMNS.bookDate));
  if (h1 < 0) {
    throw new MangoReportError(`This is not the Mango sales report: no "${COLUMNS.agentCode}" and "${COLUMNS.bookDate}" heading.`);
  }

  // Lay the two header rows out as one list of column names. The project heading is 3 columns
  // wide and its 3 names are in the second header row.
  const names: string[] = [];
  const sub = rows[h1 + 1] ?? [];
  for (const c of rows[h1]) {
    if (c.text === PROJECT_GROUP_HEADER) names.push(...sub.map((s) => s.text));
    else for (let i = 0; i < c.colspan; i++) names.push(c.text);
  }
  const at = {} as Record<Key, number>;
  for (const k of Object.keys(COLUMNS) as Key[]) at[k] = names.indexOf(COLUMNS[k]);
  const missing = REQUIRED.filter((k) => at[k] < 0).map((k) => `"${COLUMNS[k]}"`);
  if (missing.length) throw new MangoReportError(`The report has no ${missing.join(', ')} column.`);

  const out: MangoSaleRow[] = [];
  const projects: string[] = [];
  let grandTotalSatang: number | null = null;

  for (const r of rows.slice(h1 + 2)) {
    const first = r[0]?.text ?? '';
    if (first === 'Grand Total') {
      const amount = r.slice(1).map((c) => c.text).find((t) => /\d/.test(t));
      grandTotalSatang = amount ? satang(amount, 'Grand Total', 0) : null;
      continue;
    }
    if (!/^\d+$/.test(first)) continue; // project group row, Total row
    const rowNo = Number(first);
    if (r.length !== names.length) {
      throw new MangoReportError(`Row ${rowNo} has ${r.length} cells; the heading has ${names.length}. The file may have been edited.`);
    }
    const get = (k: Key) => (at[k] >= 0 ? r[at[k]].text : '');
    const project = get('project');
    const unit = get('unit');
    if (!project) throw new MangoReportError(`Row ${rowNo} has no project.`);
    if (!unit) throw new MangoReportError(`Row ${rowNo} has no unit.`);
    const bookDate = mangoDate(get('bookDate'), 'Book Date', rowNo);
    if (!bookDate) throw new MangoReportError(`Row ${rowNo} has no Book Date.`);
    const price = satang(get('price'), 'Price by contract', rowNo);
    if (price == null) throw new MangoReportError(`Row ${rowNo} has no Price by contract.`);
    if (!projects.includes(project)) projects.push(project);
    out.push({
      rowNo,
      agentCode: blankToNull(get('agentCode')),
      agentName: blankToNull(get('agentName')),
      customerName: blankToNull(get('customerName')),
      customerType: blankToNull(get('customerType')),
      unitStatus: blankToNull(get('unitStatus')),
      project,
      building: blankToNull(get('building')),
      unit,
      units: unitCount(unit),
      bookDate,
      contractDate: mangoDate(get('contractDate'), 'Contract Date', rowNo),
      transferDate: mangoDate(get('transferDate'), 'Transfer Date', rowNo),
      priceSatang: price,
      saleStaff: blankToNull(get('saleStaff')),
      paidSatang: satang(get('paidAmount'), 'Amount paid', rowNo),
      cancelStatus: blankToNull(get('cancelStatus')),
      originalUnit: blankToNull(get('originalUnit')),
    });
  }

  if (!out.length) throw new MangoReportError('The report has no sale rows.');
  if (grandTotalSatang == null) {
    throw new MangoReportError('The report has no Grand Total line, so there is no way to tell whether rows are missing. Export the whole report again.');
  }
  const sum = out.reduce((s, r) => s + r.priceSatang, 0);
  if (Math.abs(sum - grandTotalSatang) > totalTolerance(out.length)) {
    throw new MangoReportError(
      `The rows add up to ${(sum / 100).toFixed(2)} but the report's Grand Total is ${(grandTotalSatang / 100).toFixed(2)}. Rows are missing or were edited - export the whole report again.`,
    );
  }
  const seen = new Set<number>();
  for (const r of out) {
    if (seen.has(r.rowNo)) throw new MangoReportError(`Row number ${r.rowNo} appears twice.`);
    seen.add(r.rowNo);
  }
  return { rows: out, projects, grandTotalSatang };
}
