/**
 * A tiny, dependency-free PDF writer for training certificates (module 7).
 *
 * The repo has no server-side PDF library, and a certificate is a single page of
 * text, so this builds a minimal valid PDF by hand rather than pulling in a heavy
 * dependency. One page, Helvetica, a handful of centred lines. Not a general PDF
 * engine — just enough for a certificate.
 */

export interface CertificateData {
  employeeName: string;
  courseTitle: string;
  version: number;
  score: number;
  date: string; // formatted
  certificateId: string;
}

const PAGE_W = 842; // A4 landscape points
const PAGE_H = 595;

function esc(s: string): string {
  // keep to single-byte (latin1) characters so byte offsets stay 1:1, then escape
  // for a PDF string literal. Non-latin1 (e.g. Thai) can't render in Helvetica anyway.
  const ascii = s.replace(/[^\x20-\x7E]/g, '?');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** A centred text-showing operator at (approx) x for a given font size. */
function centredText(text: string, y: number, size: number): string {
  const width = text.length * size * 0.5; // rough Helvetica average advance
  const x = Math.max(40, (PAGE_W - width) / 2);
  return `BT /F1 ${size} Tf ${x.toFixed(1)} ${y} Td (${esc(text)}) Tj ET\n`;
}

export function buildCertificatePdf(data: CertificateData): Buffer {
  const content =
    centredText('CERTIFICATE OF COMPLETION', PAGE_H - 130, 30) +
    centredText('This certifies that', PAGE_H - 200, 16) +
    centredText(data.employeeName, PAGE_H - 245, 26) +
    centredText('has passed', PAGE_H - 305, 16) +
    centredText(`${data.courseTitle} (v${data.version})`, PAGE_H - 345, 20) +
    centredText(`Score ${data.score}%      ${data.date}`, PAGE_H - 405, 15) +
    centredText(`Certificate ${data.certificateId}`, 70, 10);

  // rectangle border
  const border = `1 w 30 30 ${PAGE_W - 60} ${PAGE_H - 60} re S\n`;
  const stream = border + content;

  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`);
  objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Assemble in latin1 throughout so the byte offsets in the xref match the final
  // buffer exactly (a UTF-8 length here would drift the moment any byte differs).
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((off) => { pdf += `${String(off).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return Buffer.from(pdf, 'latin1');
}
