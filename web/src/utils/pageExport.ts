// Export the current page's data as a PDF report (real text — not a screenshot)
// Each page should register its data via useRegisterExport(), then the button calls openDataReport()
// If a page hasn't registered, it falls back to grabbing the main DOM table (exportPageTableToReport)

import { ddmmyy } from './exportName';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Build an A4 landscape report window from prepared headers + rows
function openReportWindow(title: string, headers: string[], rows: string[][]): { ok: boolean; reason?: string } {
  if (rows.length === 0) return { ok: false, reason: 'empty' };
  const colCount = headers.length || Math.max(...rows.map((r) => r.length));
  const cols = headers.length ? headers : Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`);

  const col = 'padding:5px 8px;border:1px solid #cbd5e1;font-size:11px;vertical-align:top;';
  const hStyle = `${col}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;`;
  const thead = `<tr>${cols.map((h) => `<th style="${hStyle}">${esc(h)}</th>`).join('')}</tr>`;
  const tbody = rows
    .map((r, i) => `<tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">${
      Array.from({ length: colCount }, (_, c) => `<td style="${col}">${esc(r[c] ?? '')}</td>`).join('')
    }</tr>`)
    .join('');

  const today = new Date().toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const html = `<!DOCTYPE html><html><head>
    <meta charset="utf-8"/>
    <title>${esc(title)}</title>
    <style>
      * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
      body { margin: 0; padding: 16px 20px; color: #0f172a; }
      @media print { @page { size: A4 landscape; margin: 8mm; } body { padding: 0; } .no-print { display: none; } }
    </style>
  </head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:12px;border-bottom:3px solid #1d4ed8;padding-bottom:8px">
      <div>
        <div style="font-size:20px;font-weight:800;color:#1d4ed8">Agency Care</div>
        <div style="font-size:14px;color:#475569;margin-top:2px">${esc(title)}</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#94a3b8">Exported: ${today}<br/>Total ${rows.length} rows</div>
    </div>
    <table style="width:100%;border-collapse:collapse">${thead}${tbody}</table>
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button>
    </div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
  </body></html>`;

  const w = window.open('', '_blank', 'width=1150,height=800');
  if (!w) return { ok: false, reason: 'popup' };
  w.document.open();
  w.document.write(html);
  w.document.close();
  return { ok: true };
}

// Export the data the page registered (accurate — the page's real data)
export function openDataReport(
  title: string,
  columns: string[],
  rows: (string | number | null | undefined)[][],
): { ok: boolean; reason?: string } {
  const cellText = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  return openReportWindow(
    title,
    columns.map(cellText),
    rows.map((r) => r.map(cellText)),
  );
}

// ── Export CSV (download a .csv file) ──
function downloadCsv(title: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, '""')}"`;
  const lines = [headers.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))];
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${title.replace(/[^\w-]+/g, '_')}-${ddmmyy()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Export CSV from the data the page registered
export function exportDataCsv(title: string, columns: string[], rows: (string | number | null | undefined)[][]): { ok: boolean; reason?: string } {
  if (!rows.length) return { ok: false, reason: 'empty' };
  downloadCsv(title, columns, rows);
  return { ok: true };
}

// Export CSV by grabbing the main DOM table (fallback for pages that haven't registered)
export function exportPageTableToCsv(title: string): { ok: boolean; reason?: string } {
  const table = pickMainTable();
  if (!table) return { ok: false, reason: 'no-table' };
  const headRow = table.querySelector('thead tr');
  const headers = headRow ? Array.from(headRow.children).map((c) => cellText(c)) : [];
  const rows = Array.from(table.querySelectorAll('tbody tr'))
    .map((tr) => Array.from(tr.children).map((td) => cellText(td)))
    .filter((r) => r.some((c) => c.length > 0));
  if (!rows.length) return { ok: false, reason: 'empty' };
  downloadCsv(title, headers.length ? headers : rows[0].map((_, i) => `Col ${i + 1}`), rows);
  return { ok: true };
}

// ── Fallback: grab the main DOM table when a page hasn't registered its data ──
/**
 * The text of one cell, as a reader sees it.
 *
 * `.pdf-only` spans are NOT what a reader sees: they are duplicates of a Chip's label, hidden on
 * screen, that exist for the html2canvas exporter (which cannot paint a Chip). Scraping the DOM
 * picks up both, which is why the Office Visits export printed "✓ Completed✓ Completed" and
 * "● Pending● Pending" in its Status column. Taking the visible copy and dropping the duplicate
 * fixes every page that uses the pattern, not just that one.
 */
// Avatars go too (2026-11-18): staff names now carry a face, and a face with no photo shows the
// person's initials - so a scraped cell read "JD John Doe". The name beside the face is the text.
export const EXPORT_SKIP = '.pdf-only, .MuiAvatar-root';

function cellText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(EXPORT_SKIP).forEach((n) => n.remove());
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

// Pick the main data table = the "visible" table with the most tbody rows
// Skip: tables inside floating dialogs/menus and tables in hidden tabs (hidden / display:none)
function pickMainTable(): HTMLTableElement | null {
  const tables = (Array.from(document.querySelectorAll('table')) as HTMLTableElement[]).filter((t) => {
    if (t.closest('[role="dialog"],[role="menu"],[role="presentation"]')) return false;
    // Hidden tables (inactive tabs) have no client rect
    if (t.getClientRects().length === 0) return false;
    return true;
  });
  if (!tables.length) return null;
  return tables
    .map((t) => ({ t, rows: t.querySelectorAll('tbody tr').length }))
    .sort((a, b) => b.rows - a.rows)[0].t;
}

export function exportPageTableToReport(title: string): { ok: boolean; reason?: string } {
  const table = pickMainTable();
  if (!table) return { ok: false, reason: 'no-table' };

  let headers: string[] = [];
  const headRow = table.querySelector('thead tr');
  if (headRow) headers = Array.from(headRow.children).map((c) => cellText(c));

  const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
  const rows = bodyRows
    .map((tr) => Array.from(tr.children).map((td) => cellText(td)))
    .filter((r) => r.some((c) => c.length > 0));

  return openReportWindow(title, headers, rows);
}
