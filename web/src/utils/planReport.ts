// Builds a Visit Plan report as a PDF-style document
// Opens an HTML report window (A4 landscape) and prints/saves as PDF
// Text is selectable/searchable (not a screenshot)

import { businessToday } from './today';

export interface PlanReportRow {
  planDate: string;
  status: string;
  actionType?: string | null;
  requestDetails?: string | null;
  priority?: string;
  callConfirmResult?: string | null;
  agency: { code: string; name: string; phone?: string | null };
  employee: { id: string; name: string };
  checkin?: { distanceMeters: number } | null;
  report?: { id: string } | null;
}

interface ReportOptions {
  subtitle: string;         // Info line under the title, e.g. date range / sales
  groupByEmployee: boolean; // Group by sales rep (true when viewing everyone)
  autoPrint?: boolean;      // Auto-print (default true)
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const statusTH: Record<string, string> = {
  pending: 'Pending', confirmed: 'Confirmed', done: 'Completed',
  rescheduled: 'Rescheduled', cancelled: 'Cancelled', postponed: 'Rescheduled',
  on_route: 'On route', waiting_confirmation: 'Awaiting confirmation',
};

const actionTH: Record<string, string> = {
  visit: 'Visit', call: 'Call', invite: 'Invite', orientation: 'ORT',
  customer: 'Customer', followup_hold: 'F/U Hold', followup_customer: 'F/U',
  delivery: 'Delivery', event: 'Event', launch: 'Launch', rental: 'Rental',
};

const fmtDate = (d: string) => {
  const dt = new Date(d);
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
};

export function thaiMonthLabel(year: number, month1: number): string {
  return `${EN_MONTHS[month1 - 1]} ${year}`;
}

const colStyle = 'padding:6px 8px;border:1px solid #cbd5e1;font-size:11px;';
const hStyle = `${colStyle}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;`;

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const buildHeader = () => `
  <tr>
    <th style="${hStyle}">Date</th>
    <th style="${hStyle}">Code</th>
    <th style="${hStyle}">Agency</th>
    <th style="${hStyle}">Phone</th>
    <th style="${hStyle}">Type</th>
    <th style="${hStyle}">Priority</th>
    <th style="${hStyle}">Details</th>
    <th style="${hStyle}">Status</th>
    <th style="${hStyle}">Call Confirm</th>
    <th style="${hStyle}">Check-in</th>
    <th style="${hStyle}">Report</th>
  </tr>`;

const buildRows = (list: PlanReportRow[]) =>
  list.map((p, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="${colStyle}white-space:nowrap">${fmtDate(p.planDate)}</td>
      <td style="${colStyle}white-space:nowrap">${esc(p.agency.code)}</td>
      <td style="${colStyle}">${esc(p.agency.name)}</td>
      <td style="${colStyle}white-space:nowrap">${esc(p.agency.phone ?? '—')}</td>
      <td style="${colStyle}text-align:center">${esc(actionTH[p.actionType ?? ''] ?? p.actionType ?? '—')}</td>
      <td style="${colStyle}text-align:center">${
        p.priority === 'high' ? '🔴 High' : p.priority === 'medium' ? '🟡 Medium' : '⚪ Low'
      }</td>
      <td style="${colStyle}">${esc(p.requestDetails ?? '—')}</td>
      <td style="${colStyle}text-align:center">${esc(statusTH[p.status] ?? p.status)}</td>
      <td style="${colStyle}text-align:center">${
        p.callConfirmResult === 'confirmed' ? '✅' : p.callConfirmResult === 'cancelled' ? '❌' : esc(p.callConfirmResult ?? '—')
      }</td>
      <td style="${colStyle}text-align:center">${p.checkin ? `${p.checkin.distanceMeters}m` : '—'}</td>
      <td style="${colStyle}text-align:center">${p.report ? '✓' : '—'}</td>
    </tr>`).join('');

/** Opens the PDF report window (print/save as PDF from the browser dialog) */
export function openPlanReport(rows: PlanReportRow[], opts: ReportOptions): boolean {
  const { subtitle, groupByEmployee, autoPrint = true } = opts;

  let tableBody: string;
  if (groupByEmployee) {
    const grouped: Record<string, { name: string; plans: PlanReportRow[] }> = {};
    for (const p of rows) {
      const key = p.employee.id;
      if (!grouped[key]) grouped[key] = { name: p.employee.name, plans: [] };
      grouped[key].plans.push(p);
    }
    tableBody = Object.values(grouped).map(({ name, plans }) => `
      <div style="margin-bottom:24px;page-break-inside:avoid">
        <div style="background:#3b82f6;color:#fff;padding:6px 12px;font-weight:700;font-size:13px;border-radius:4px 4px 0 0">
          👤 ${esc(name)} &nbsp;(${plans.length} items)
        </div>
        <table style="width:100%;border-collapse:collapse">
          ${buildHeader()}
          ${buildRows(plans)}
        </table>
      </div>`).join('');
  } else {
    tableBody = `
      <table style="width:100%;border-collapse:collapse;margin-top:8px">
        ${buildHeader()}
        ${buildRows(rows)}
      </table>`;
  }

  const todayFmt = fmtDate(businessToday());
  const html = `<!DOCTYPE html><html><head>
    <meta charset="utf-8"/>
    <title>Agency Care Visit Plan</title>
    <style>
      * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
      body { margin: 0; padding: 16px 20px; color: #0f172a; }
      @media print {
        @page { size: A4 landscape; margin: 10mm 8mm; }
        body { padding: 0; }
        .no-print { display: none; }
      }
    </style>
  </head><body>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:12px;border-bottom:3px solid #1d4ed8;padding-bottom:8px">
      <div>
        <div style="font-size:20px;font-weight:800;color:#1d4ed8">Agency Care Visit Plan</div>
        <div style="font-size:14px;color:#475569;margin-top:2px">${subtitle}</div>
      </div>
      <div style="text-align:right;font-size:11px;color:#94a3b8">
        Printed: ${todayFmt}<br/>Total ${rows.length} items
      </div>
    </div>
    ${tableBody}
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button>
    </div>
    ${autoPrint ? `<script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>` : ''}
  </body></html>`;

  const w = window.open('', '_blank', 'width=1100,height=800');
  if (!w) return false; // popup blocked
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
