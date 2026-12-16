/**
 * A sheet of QR labels to print and stick on marketing materials (#34, owner 2026-12-15: "a QR
 * code per item"). Each label carries the QR picture the server drew (a data: url, so nothing is
 * fetched again), the code or asset tag in large type, and the item's name and place.
 *
 * Pure: `qrLabelsHtml` builds the page, `printQrLabels` opens it. The text is escaped, because an
 * item name is typed by people and goes into HTML.
 */

export interface LabelIn { title: string; sub?: string | null; dataUrl: string | null; target?: string }

const esc = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Only a picture the server drew: never an http(s) url or a script a field could smuggle in. */
const safeImage = (u: string | null | undefined) => (typeof u === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '');

export function qrLabelsHtml(labels: LabelIn[], heading = 'QR labels'): string {
  const cells = labels.map((l) => {
    const img = safeImage(l.dataUrl);
    return `<div class="label">${img ? `<img src="${img}" alt="QR ${esc(l.title)}"/>` : '<div class="noqr">No QR</div>'}`
      + `<div class="t">${esc(l.title)}</div>${l.sub ? `<div class="s">${esc(l.sub)}</div>` : ''}</div>`;
  }).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${esc(heading)}</title>
<style>*{box-sizing:border-box;font-family:'Sarabun',Arial,sans-serif}body{margin:0;padding:10mm;color:#0f172a}
.sheet{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm}
.label{border:1px dashed #94a3b8;border-radius:2mm;padding:3mm;text-align:center;break-inside:avoid;page-break-inside:avoid}
.label img{width:32mm;height:32mm;display:block;margin:0 auto}.noqr{height:32mm;line-height:32mm;color:#94a3b8}
.t{font-size:13px;font-weight:800;margin-top:1.5mm;word-break:break-all}.s{font-size:10px;color:#475569;margin-top:.5mm}
@media print{@page{size:A4;margin:8mm}body{padding:0}.no-print{display:none}}</style></head><body>
<div class="no-print" style="margin-bottom:6mm;display:flex;justify-content:space-between;align-items:center">
<div><b>${esc(heading)}</b> &middot; ${labels.length} label${labels.length === 1 ? '' : 's'}</div>
<button onclick="window.print()" style="padding:8px 24px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;cursor:pointer">Print</button></div>
<div class="sheet">${cells || '<div>No labels</div>'}</div></body></html>`;
}

/** Open the sheet in a new window. False when the browser blocked the window. */
export function printQrLabels(labels: LabelIn[], heading?: string): boolean {
  const w = window.open('', '_blank', 'width=1000,height=800');
  if (!w) return false;
  w.document.open(); w.document.write(qrLabelsHtml(labels, heading)); w.document.close();
  return true;
}
