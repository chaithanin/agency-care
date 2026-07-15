import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { ddmmyy } from './exportName';

const A4L_W = 297; // A4 landscape width (mm)
const A4L_H = 210; // A4 landscape height (mm)
const MARGIN = 10;

const shot = (el: HTMLElement) =>
  html2canvas(el, { scale: 2, useCORS: true, logging: false, allowTaint: true, backgroundColor: '#ffffff' });

// Place one canvas onto the current PDF page, scaled to fit within the printable area (never overflows)
function fitCanvas(pdf: jsPDF, canvas: HTMLCanvasElement, topMm: number) {
  const printableW = A4L_W - 2 * MARGIN;
  const availH = A4L_H - topMm - MARGIN;
  let w = printableW;
  let h = (canvas.height * w) / canvas.width;
  if (h > availH) { h = availH; w = (canvas.width * h) / canvas.height; }
  const x = MARGIN + (printableW - w) / 2; // center horizontally
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', x, topMm, w, h);
}

export async function exportTableToPdf(
  elementId: string,
  filename: string,
  title?: string,
) {
  const element = document.getElementById(elementId);
  if (!element) {
    console.error(`Element with id "${elementId}" not found`);
    return;
  }

  try {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

    // If the report is divided into explicit sections, render exactly one section per page (fit-to-page).
    const pages = Array.from(element.querySelectorAll<HTMLElement>('[data-report-page]'));
    if (pages.length) {
      for (let i = 0; i < pages.length; i++) {
        if (i > 0) pdf.addPage();
        const withTitle = i === 0 && !!title;
        if (withTitle) { pdf.setFontSize(14); pdf.text(title as string, MARGIN, MARGIN + 1); }
        // eslint-disable-next-line no-await-in-loop
        const canvas = await shot(pages[i]);
        fitCanvas(pdf, canvas, withTitle ? MARGIN + 6 : MARGIN);
      }
      pdf.save(`${filename}-${ddmmyy()}.pdf`);
      return;
    }

    // Otherwise slice the tall canvas into page-height chunks so nothing overflows or gets cut
    const canvas = await shot(element);
    const printableW = A4L_W - 2 * MARGIN;
    const mmPerPx = printableW / canvas.width;
    let renderedPx = 0;
    let pageIndex = 0;
    while (renderedPx < canvas.height) {
      const topMm = pageIndex === 0 && title ? MARGIN + 6 : MARGIN;
      const availHmm = A4L_H - topMm - MARGIN;
      const sliceHpx = Math.min(canvas.height - renderedPx, Math.floor(availHmm / mmPerPx));
      if (sliceHpx <= 0) break;

      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = sliceHpx;
      const ctx = slice.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, renderedPx, canvas.width, sliceHpx, 0, 0, canvas.width, sliceHpx);
      }

      if (pageIndex > 0) pdf.addPage();
      if (pageIndex === 0 && title) { pdf.setFontSize(14); pdf.text(title, MARGIN, MARGIN + 1); }
      pdf.addImage(slice.toDataURL('image/png'), 'PNG', MARGIN, topMm, printableW, sliceHpx * mmPerPx);

      renderedPx += sliceHpx;
      pageIndex++;
    }

    pdf.save(`${filename}-${ddmmyy()}.pdf`);
  } catch (error) {
    console.error('Error exporting PDF:', error);
  }
}
