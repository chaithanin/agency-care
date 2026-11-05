// Site Visit Report as a PDF-style document (not a screenshot)

import { businessToday } from './today';

export interface SiteVisitReportRow {
  planDate: string;
  status: string;
  agency: { code: string; name: string; province?: string; zone?: string };
  employee: { name: string };
  closer?: { name: string } | null;
  // check-in จาก Appointments ไม่มีพิกัด → distance เป็น null
  checkin?: {
    checkinAt?: string; durationMinutes?: number | null; distanceMeters?: number | null;
    photos?: { id: string }[];
  } | null;
  report?: { newLeads?: number; interestLevel?: string; summary?: string } | null;
  workPhotos?: { id: string }[];
  // #reporting-R1 — the ACTUAL VisitPlan.workflowTemplate value (already in the /visits/report payload).
  workflowTemplate?: string | null;
  // เนื้อหางานจริง — report ละเอียดสุด ถ้าไม่มีก็ note ที่ sale พิมพ์ไว้
  note?: string | null;
  callNote?: string | null;
  requestDetails?: string | null;
}

// #note-summary-redesign — treat the exact legacy `[matrix]` placeholder as empty for display only
// (the PDF mirrors the on-screen Note/Summary column). Stored data is never modified.
const cleanNote = (v?: string | null) => (v === '[matrix]' ? '' : (v ?? ''));

/** เนื้อหางานจริงสำหรับคอลัมน์ Note / Summary — เรียงตามความละเอียด */
const rowSummary = (r: SiteVisitReportRow) =>
  r.report?.summary || cleanNote(r.note) || r.callNote || r.requestDetails || '';

// #reporting-R1 — Manager-facing names for the two currently redesigned guided workflows (mirrors
// SiteVisitReportPage). Keys on the ACTUAL workflowTemplate value; legacy/other/appointment rows
// (no workflowTemplate) render blank — never inferred from actionType.
const TEMPLATE_LABEL: Record<string, string> = {
  routine_visit: 'Visit Agency',
  call_appointment: 'Call / Text',
};
const templateLabel = (tpl?: string | null) => (tpl ? (TEMPLATE_LABEL[tpl] ?? '') : '');

const statusTH: Record<string, string> = {
  pending: 'Pending', waiting_confirmation: 'Awaiting confirmation', confirmed: 'Confirmed',
  rescheduled: 'Rescheduled', on_route: 'On route', done: 'Visited',
  postponed: 'Rescheduled', cancelled: 'Cancelled',
};
const interestTH: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fmtDate = (d?: string) => {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return esc(d);
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${(dt.getFullYear() + 543) % 100}`;
};
const fmtTime = (d?: string) => {
  if (!d) return '—';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? '—' : dt.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
};

const col = 'padding:5px 7px;border:1px solid #cbd5e1;font-size:11px;';
const hStyle = `${col}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;`;

export function openSiteVisitReport(rows: SiteVisitReportRow[], subtitle: string): boolean {
  const sorted = [...rows].sort((a, b) => (a.planDate < b.planDate ? -1 : a.planDate > b.planDate ? 1 : 0));

  const body = sorted.map((r, i) => {
    const photos = (r.checkin?.photos?.length ?? 0) + (r.workPhotos?.length ?? 0);
    return `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="${col}white-space:nowrap">${fmtDate(r.planDate)}</td>
      <td style="${col}white-space:nowrap">${esc(r.agency.code)}</td>
      <td style="${col}">${esc(r.agency.name)}</td>
      <td style="${col}">${esc(r.employee.name)}</td>
      <td style="${col}">${esc(r.closer?.name ?? '—')}</td>
      <td style="${col}">${esc(templateLabel(r.workflowTemplate) || '—')}</td>
      <td style="${col}text-align:center">${esc(statusTH[r.status] ?? r.status)}</td>
      <td style="${col}text-align:center">${fmtTime(r.checkin?.checkinAt)}</td>
      <td style="${col}text-align:center">${r.checkin?.durationMinutes != null ? r.checkin.durationMinutes + ' min' : '—'}</td>
      <td style="${col}text-align:center">${r.checkin?.distanceMeters != null ? r.checkin.distanceMeters + ' m' : '—'}</td>
      <td style="${col}text-align:center">${photos || '—'}</td>
      <td style="${col}text-align:center">${r.report?.newLeads ?? '—'}</td>
      <td style="${col}text-align:center">${r.report?.interestLevel ? (interestTH[r.report.interestLevel] ?? r.report.interestLevel) : '—'}</td>
      <td style="${col}min-width:220px;white-space:pre-wrap;word-break:break-word">${esc(rowSummary(r)) || '—'}</td>
    </tr>`;
  }).join('');

  const todayFmt = fmtDate(businessToday());
  const doneCount = sorted.filter((r) => r.status === 'done').length;
  const html = `<!DOCTYPE html><html><head>
    <meta charset="utf-8"/>
    <title>Agency Care Site Visit Report</title>
    <style>
      * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
      body { margin: 0; padding: 16px 20px; color: #0f172a; }
      @media print { @page { size: A4 landscape; margin: 8mm; } body { padding: 0; } .no-print { display: none; } }
    </style>
  </head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:12px;border-bottom:3px solid #1d4ed8;padding-bottom:8px">
      <div>
        <div style="font-size:20px;font-weight:800;color:#1d4ed8">Site Visit Report</div>
        <div style="font-size:14px;color:#475569;margin-top:2px">${subtitle}</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#94a3b8">Printed: ${todayFmt}<br/>Total ${sorted.length} · Visited ${doneCount}</div>
    </div>
    <table style="width:100%;border-collapse:collapse">
      <tr>
        <th style="${hStyle}">Date</th>
        <th style="${hStyle}">Code</th>
        <th style="${hStyle}">Agency</th>
        <th style="${hStyle}">Sales</th>
        <th style="${hStyle}">Closer</th>
        <th style="${hStyle}">Template</th>
        <th style="${hStyle}">Status</th>
        <th style="${hStyle}">Check-in</th>
        <th style="${hStyle}">Duration</th>
        <th style="${hStyle}">Distance</th>
        <th style="${hStyle}">Photos</th>
        <th style="${hStyle}">Lead</th>
        <th style="${hStyle}">Interest</th>
        <th style="${hStyle}">Note / Summary</th>
      </tr>
      ${body || `<tr><td colspan="14" style="${col}text-align:center;color:#94a3b8">No data</td></tr>`}
    </table>
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button>
    </div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
  </body></html>`;

  const w = window.open('', '_blank', 'width=1150,height=800');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
