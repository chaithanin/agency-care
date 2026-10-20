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
  agency: string;
  sales: string;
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

  // two more columns since 20 Oct, so the status column moved right - this index colours it
  const STATUS_IDX = 10;
  autoTable(doc, {
    startY: 21,
    head: [['Date/Time', 'Customer', 'Type', 'Discussion Topics', 'Result',
      'Problem / Help', 'Next Plan', 'Agency', 'Sales', 'Photos', 'Status']],
    body: rows.map((r) => [r.date, r.customer, r.type, r.discussion, r.result,
      r.problemHelp, r.nextPlan, r.agency, r.sales, r.photos, r.status]),
    margin: { left: 10, right: 10 },
    // widths sum to 277 (A4 landscape usable = 297 − 2×10 margin). Discussion and Result gave up
    // room for the two new columns rather than letting the table run off the page.
    columnStyles: {
      0: { cellWidth: 20 }, 1: { cellWidth: 26 }, 2: { cellWidth: 30 }, 3: { cellWidth: 34 },
      4: { cellWidth: 32 }, 5: { cellWidth: 30 }, 6: { cellWidth: 30 }, 7: { cellWidth: 28 },
      8: { cellWidth: 22 }, 9: { cellWidth: 11, halign: 'center' }, 10: { cellWidth: 14 },
    },
    styles: { fontSize: 7, cellPadding: 1.4, overflow: 'linebreak', valign: 'top', lineColor: [225, 228, 232], lineWidth: 0.1 },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold', fontSize: 7 },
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
