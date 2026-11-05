// Activity Calendar report as a PDF-style document
// Opens an HTML report window and prints/saves as PDF (not a screenshot)

import { businessToday } from './today';

export interface ActivityReportRow {
  date: string;
  startTime?: string;
  endTime?: string;
  sourceType: 'appointment' | 'site_visit' | string;
  agencyName: string;
  saleId?: string;
  saleName?: string;
  apptType?: string;
  meetingType?: string;
  status: string;
  title?: string;
}

interface Opts {
  subtitle: string;
  autoPrint?: boolean;
}

const statusTH: Record<string, string> = {
  pending: 'Pending', confirmed: 'Confirmed', done: 'Completed', completed: 'Completed',
  cancelled: 'Cancelled', rescheduled: 'Rescheduled', no_show: 'No show',
  on_route: 'On route', waiting_confirmation: 'Awaiting confirmation',
};

const sourceTH: Record<string, string> = {
  appointment: 'Showroom', site_visit: 'Field visit',
};

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const fmtDate = (d: string) => {
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return esc(d);
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear() + 543}`;
};

const col = 'padding:6px 8px;border:1px solid #cbd5e1;font-size:11px;';
const hStyle = `${col}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;`;

export function openActivityReport(rows: ActivityReportRow[], opts: Opts): boolean {
  const { subtitle, autoPrint = true } = opts;
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.startTime ?? '').localeCompare(b.startTime ?? '')));

  const body = sorted.map((r, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="${col}white-space:nowrap">${fmtDate(r.date)}</td>
      <td style="${col}white-space:nowrap">${esc(r.startTime ?? '')}${r.endTime ? '–' + esc(r.endTime) : ''}</td>
      <td style="${col}text-align:center">${esc(sourceTH[r.sourceType] ?? r.sourceType)}</td>
      <td style="${col}">${esc(r.agencyName)}</td>
      <td style="${col}">${esc(r.saleName ?? '—')}</td>
      <td style="${col}">${esc(r.meetingType || r.apptType || r.title || '—')}</td>
      <td style="${col}text-align:center">${esc(statusTH[r.status] ?? r.status)}</td>
    </tr>`).join('');

  const todayFmt = fmtDate(businessToday());
  const html = `<!DOCTYPE html><html><head>
    <meta charset="utf-8"/>
    <title>Agency Care Activity Report</title>
    <style>
      * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
      body { margin: 0; padding: 16px 20px; color: #0f172a; }
      @media print { @page { size: A4 landscape; margin: 10mm 8mm; } body { padding: 0; } .no-print { display: none; } }
    </style>
  </head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:12px;border-bottom:3px solid #1d4ed8;padding-bottom:8px">
      <div>
        <div style="font-size:20px;font-weight:800;color:#1d4ed8">Agency Care Activity Report</div>
        <div style="font-size:14px;color:#475569;margin-top:2px">${subtitle}</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#94a3b8">Printed: ${todayFmt}<br/>Total ${sorted.length} activities</div>
    </div>
    <table style="width:100%;border-collapse:collapse">
      <tr>
        <th style="${hStyle}">Date</th>
        <th style="${hStyle}">Time</th>
        <th style="${hStyle}">Type</th>
        <th style="${hStyle}">Agency</th>
        <th style="${hStyle}">Sale</th>
        <th style="${hStyle}">Activity</th>
        <th style="${hStyle}">Status</th>
      </tr>
      ${body || `<tr><td colspan="7" style="${col}text-align:center;color:#94a3b8">No activity</td></tr>`}
    </table>
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button>
    </div>
    ${autoPrint ? `<script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>` : ''}
  </body></html>`;

  const w = window.open('', '_blank', 'width=1100,height=800');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
