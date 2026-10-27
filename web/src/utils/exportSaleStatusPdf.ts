import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ddmmyy } from './exportName';
import {
  SALE_STATUS_HEADERS, MONEY_COLS, COUNT_COLS,
  SaleStatusExportRow, SaleStatusExportMeta, saleStatusNotes,
} from './saleStatusExport';

/**
 * Sale Status PDF (owner, 2026-10-27): "export excel and pdf".
 *
 * Data-driven (jspdf-autotable), like the Office Visits export and for the same reason — the
 * html2canvas screenshot it replaced there rasterised the whole table DOM on the main thread and
 * froze the browser on long ranges. This is O(rows).
 *
 * The rows come from `saleStatusExport.ts`, shared with the CSV, so the two files cannot disagree
 * about what the report says. This module only decides how a number LOOKS.
 */

const MONEY = new Set<number>(MONEY_COLS);
const COUNT = new Set<number>(COUNT_COLS);

/**
 * Money in full, with separators — not the screen's "฿1.2M".
 *
 * A printout is read and quoted, and 1.2M hides a 49,000 difference. The screen shortens because a
 * cell is narrow; a landscape A4 page has the room, so it spends it on being exact.
 */
const money = (n: number) => (n > 0 ? n.toLocaleString('en-GB', { maximumFractionDigits: 0 }) : '-');
const count = (n: number) => (n > 0 ? String(n) : '-');

function cell(value: string | number, col: number): string {
  if (typeof value !== 'number') return value;
  if (MONEY.has(col)) return money(value);
  if (COUNT.has(col)) return count(value);
  return String(value);
}

export function exportSaleStatusPdf(
  rows: SaleStatusExportRow[],
  meta: SaleStatusExportMeta,
  filename = 'sale-status',
  title = 'Sale Status',
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFontSize(14);
  doc.text(title, 10, 12);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text(
    `${meta.sellers} salespeople · ${meta.agencyRows} agencies${meta.filtered ? ' (filtered)' : ''}`
    + ` · ${new Date().toLocaleDateString('en-GB')}`,
    10, 17.5,
  );
  doc.setTextColor(0, 0, 0);

  // A salesperson's own row is a subtotal and must not read like one more agency, or the page can be
  // added up twice. Filled and bold, decided from the row's level rather than from its position.
  const isSeller = (i: number) => rows[i]?.level === 'seller';

  autoTable(doc, {
    startY: 21,
    head: [[...SALE_STATUS_HEADERS]],
    body: rows.map((r) => r.cells.map((v, i) => cell(v, i))),
    margin: { left: 10, right: 10 },
    // widths sum to 277 (A4 landscape usable = 297 − 2×10 margin)
    columnStyles: {
      0: { cellWidth: 16 },                      // Row
      1: { cellWidth: 24 },                      // Salesperson
      2: { cellWidth: 34 },                      // Agency
      3: { cellWidth: 14 },                      // Code
      4: { cellWidth: 30 },                      // Status
      5: { cellWidth: 14, halign: 'center' },    // CTN rooms
      6: { cellWidth: 13, halign: 'center' },    // Booked
      7: { cellWidth: 12, halign: 'center' },    // Deals
      8: { cellWidth: 11, halign: 'center' },    // Won
      9: { cellWidth: 20, halign: 'right' },     // Deal value
      10: { cellWidth: 13, halign: 'center' },   // Mango
      11: { cellWidth: 20, halign: 'right' },    // Mango value
      12: { cellWidth: 24 },                     // Latest
      13: { cellWidth: 32 },                     // Agreement
    },
    styles: { fontSize: 6, cellPadding: 1.4, overflow: 'linebreak', valign: 'top', lineColor: [225, 228, 232], lineWidth: 0.1 },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold', fontSize: 6 },
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      if (isSeller(data.row.index)) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [233, 238, 245];
      } else if (data.column.index === 13 && String(data.cell.raw ?? '') !== 'agree') {
        // a disagreement is the point of the report, so it is the one thing coloured
        data.cell.styles.textColor = [180, 83, 9];
      }
    },
  });

  // The notes go under the table, on the last page, and the filter caveat is the first of them.
  // An exported file outlives the screen that explained it.
  const after = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 21;
  let y = after + 6;
  doc.setFontSize(6.5);
  doc.setTextColor(107, 114, 128);
  for (const line of saleStatusNotes(meta)) {
    const wrapped = doc.splitTextToSize(line, 277) as string[];
    for (const w of wrapped) {
      if (y > 200) { doc.addPage('a4', 'landscape'); y = 15; }
      doc.text(w, 10, y);
      y += 3;
    }
    y += 1;
  }

  doc.save(`${filename}-${ddmmyy()}.pdf`);
}
