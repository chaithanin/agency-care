import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ddmmyy } from './exportName';

// Data-driven Agency List PDF (jspdf-autotable) — crisp selectable text + fixed proportionate
// columns, instead of an html2canvas screenshot (which can't render MUI Chip labels and captured
// the selection/History columns). Used by both the manager and sales agency lists.
export interface AgencyPdfRow {
  code: string;
  name: string;
  status: string; // 'Active' | 'Inactive'
  language: string;
  grade: string;
  province: string;
  phone: string;
  email: string;
  contact: string;
  office: string;
  seller?: string; // manager view only
}

export function exportAgencyListPdf(
  rows: AgencyPdfRow[],
  filename: string,
  title: string,
  opts: { showSeller?: boolean } = {},
) {
  const showSeller = opts.showSeller ?? false;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  doc.setFontSize(14);
  doc.text(title, 10, 12);
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text(`${rows.length} agencies · ${new Date().toLocaleDateString('en-GB')}`, 10, 17.5);
  doc.setTextColor(0, 0, 0);

  // Column headers + widths in mm — each set sums to ~277 (A4 landscape usable = 297 − 2×10 margin).
  const cols = showSeller
    ? [
        { h: 'Code', w: 20 }, { h: 'Name', w: 40 }, { h: 'Status', w: 16 }, { h: 'Language', w: 16 },
        { h: 'Grade', w: 20 }, { h: 'Province', w: 22 }, { h: 'Phone', w: 24 }, { h: 'Email', w: 45 },
        { h: 'Contact Person', w: 32 }, { h: 'Office', w: 16 }, { h: 'Assigned Seller', w: 26 },
      ]
    : [
        { h: 'Code', w: 20 }, { h: 'Name', w: 46 }, { h: 'Status', w: 16 }, { h: 'Language', w: 16 },
        { h: 'Grade', w: 20 }, { h: 'Province', w: 24 }, { h: 'Phone', w: 26 }, { h: 'Email', w: 50 },
        { h: 'Contact Person', w: 43 }, { h: 'Office', w: 16 },
      ];

  const STATUS_IDX = 2;
  const body = rows.map((r) => {
    const base = [r.code, r.name, r.status, r.language, r.grade, r.province, r.phone, r.email, r.contact, r.office];
    return showSeller ? [...base, r.seller ?? ''] : base;
  });

  const columnStyles: Record<number, { cellWidth: number }> = {};
  cols.forEach((c, i) => { columnStyles[i] = { cellWidth: c.w }; });

  autoTable(doc, {
    startY: 21,
    head: [cols.map((c) => c.h)],
    body,
    margin: { left: 10, right: 10 },
    styles: { fontSize: 7, cellPadding: 1.4, overflow: 'linebreak', valign: 'middle', lineColor: [225, 228, 232], lineWidth: 0.1 },
    headStyles: { fillColor: [30, 58, 95], textColor: 255, fontStyle: 'bold', fontSize: 7 },
    alternateRowStyles: { fillColor: [247, 249, 251] },
    columnStyles,
    // Status kept colour-coded (green = active, grey = inactive) as agreed.
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === STATUS_IDX) {
        const v = String(data.cell.raw ?? '');
        data.cell.styles.textColor = v === 'Inactive' ? [107, 114, 128] : [21, 128, 61];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  doc.save(`${filename}-${ddmmyy()}.pdf`);
}
