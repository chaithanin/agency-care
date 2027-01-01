import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const W = 297; // A4 landscape, mm
const H = 210;
const MARGIN = 8;

/**
 * Every `[data-seo-page]` of the print sheet onto its own A4-landscape page, fitted to the page,
 * then saved. Throws on failure, so the page can say so (the shared exporter only logs).
 */
export async function saveSheetPdf(root: HTMLElement, filename: string): Promise<void> {
  const pages = Array.from(root.querySelectorAll<HTMLElement>('[data-seo-page]'));
  if (!pages.length) throw new Error('Nothing to put in the PDF');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  for (let i = 0; i < pages.length; i++) {
    // eslint-disable-next-line no-await-in-loop
    const canvas = await html2canvas(pages[i], { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
    if (i > 0) pdf.addPage();
    let w = W - 2 * MARGIN;
    let h = (canvas.height * w) / canvas.width;
    if (h > H - 2 * MARGIN) { h = H - 2 * MARGIN; w = (canvas.width * h) / canvas.height; }
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (W - w) / 2, MARGIN, w, h);
  }
  pdf.save(`${filename}.pdf`);
}
