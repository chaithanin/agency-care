import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ddmmyy } from './exportName';

// Data-driven Office Visit report PDF (jspdf-autotable). Replaces the html2canvas screenshot export,
// which froze the browser on long date ranges (it rasterised the whole table DOM on the main thread).
// This builds the PDF from the row data — O(rows), no giant canvas — so any range exports quickly.
export interface OfficeVisitPdfRow {
  date: string;
  customer: string;
  type: string;
  discussion: string;
  result: string;
  problemHelp: string;
  nextPlan: string;
  nextPlanDate: string;
  nextPlanStatus: string;
  agency: string;
  agencyStaff: string;
  sales: string;
  closer: string;
  /** The deal this activity belongs to, as words — "BK-0012 · A402" or why there is no link. */
  deal: string;
  photos: string;
  status: string; // 'Completed' | 'Pending' | 'Deleted'
}

export function exportOfficeVisitsPdf(rows: OfficeVisitPdfRow[], filename: string, title: string) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFontSize(14);
  doc.text(title, 10, 12);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text(`${rows.length} record${rows.length === 1 ? '' : 's'} · ${new Date().toLocaleDateString('en-GB')}`, 10, 17.5);
  doc.setTextColor(0, 0, 0);

  // Deal was added 29 Oct, so the status column moved right again - this index colours it
  const STATUS_IDX = 15;
  autoTable(doc, {
    startY: 21,
    // Sales sits beside Customer (owner, 2026-10-27), same order as the table on screen — one
    // order for one report, so the printout and the page cannot be read against each other.
    head: [['Date/Time', 'Customer', 'Sales', 'Type', 'Discussion Topics', 'Result',
      'Problem / Help', 'Next Plan', 'Next Plan Date', 'Next Plan Status',
      'Agency', 'Agency Staff', 'Closer', 'Deal', 'Photos', 'Status']],
    body: rows.map((r) => [r.date, r.customer, r.sales, r.type, r.discussion, r.result,
      r.problemHelp, r.nextPlan, r.nextPlanDate, r.nextPlanStatus,
      r.agency, r.agencyStaff, r.closer, r.deal, r.photos, r.status]),
    margin: { left: 10, right: 10 },
    // widths still sum to 277 (A4 landscape usable = 297 − 2×10 margin). Discussion, Result,
    // Problem and Next Plan each gave up 2–3mm for the Deal column rather than letting the table
    // run off the page: the free-text columns wrap, a deal number does not.
    columnStyles: {
      0: { cellWidth: 17 },  // Date/Time
      1: { cellWidth: 20 },  // Customer
      2: { cellWidth: 16 },  // Sales — moved here with its own width, not left on the old index
      3: { cellWidth: 22 },  // Type
      4: { cellWidth: 21 },  // Discussion Topics
      5: { cellWidth: 19 },  // Result
      6: { cellWidth: 18 },  // Problem / Help
      7: { cellWidth: 19 },  // Next Plan
      8: { cellWidth: 15 },  // Next Plan Date
      9: { cellWidth: 15 },  // Next Plan Status
      10: { cellWidth: 20 }, // Agency
      11: { cellWidth: 18 }, // Agency Staff
      12: { cellWidth: 16 }, // Closer
      13: { cellWidth: 17 }, // Deal
      14: { cellWidth: 9, halign: 'center' }, // Photos
      15: { cellWidth: 15 }, // Status — STATUS_IDX moved with it, see above
    },
    styles: { fontSize: 6, cellPadding: 1.4, overflow: 'linebreak', valign: 'top', lineColor: [225, 228, 232], lineWidth: 0.1 },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold', fontSize: 6 },
    alternateRowStyles: { fillColor: [247, 249, 251] },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === STATUS_IDX) {
        const v = String(data.cell.raw ?? '');
        data.cell.styles.textColor = v === 'Completed' ? [21, 128, 61] : v === 'Deleted' ? [107, 114, 128] : [180, 83, 9];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  doc.save(`${filename}-${ddmmyy()}.pdf`);
}
