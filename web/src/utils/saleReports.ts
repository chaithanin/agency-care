// Venio-style report — "Sale Activity Report Of [date]" (detailed activity log)
// Data from /reports/activity-detail

export interface ActivityDetailRow {
  createdAt: string;
  activityDate: string;
  employeeName: string;
  keyActivity: string;
  subject: string;
  customer: string;
  contactName: string;
  phone: string;
  note: string;
  activityReport: string;
  status: string;
  tags?: string[];
}

// Follow-up flags carried from the Agency Matrix
const TAG_LABEL: Record<string, string> = {
  need_answer: 'NEED ANS', need_contract: 'NEED CONTRACT', report: 'REPORT',
};
const flagsLabel = (tags?: string[]) => (tags ?? []).map((t) => TAG_LABEL[t] ?? t).join(', ');

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const KEY_ACTIVITY: Record<string, string> = {
  visit: 'Visit Agency Office', call: 'Call', invite: 'Invite',
  orientation: 'Orientation', customer: 'Meet Customer',
  followup_hold: 'Follow-up (Holding)', followup_customer: 'Follow-up Customer',
  delivery: 'Delivery', event: 'Event', launch: 'Launch', rental: 'Rental',
  project_presentation: 'Project Presentation', meet_management: 'Meet Management',
  internal_training: 'Internal Training', showroom: 'Showroom Visit', site_visit: 'Field Visit',
  walk_in: 'Walk-in (Office)', booking: 'Booking', deposit: 'Deposit',
};

// Status codes → English label (covers English codes + any legacy Thai values)
const STATUS_EN: Record<string, string> = {
  pending: 'Pending', confirmed: 'Confirmed', done: 'Completed', completed: 'Completed',
  cancelled: 'Cancelled', canceled: 'Cancelled', rescheduled: 'Rescheduled',
  no_show: 'No show', checked_in: 'Checked in', planned: 'Planned', in_progress: 'In progress',
  'รอ': 'Pending', 'รอดำเนินการ': 'Pending', 'เสร็จ': 'Completed', 'เสร็จสิ้น': 'Completed',
  'สำเร็จ': 'Completed', 'ยกเลิก': 'Cancelled', 'เลื่อน': 'Rescheduled', 'ยืนยัน': 'Confirmed',
};
const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// Gregorian dates to match the standard weekly reports (e.g. 09/07/2026 15:01:24)
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return esc(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${mi}:${ss}`;
};
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return esc(iso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const keyLabel = (k: string) => KEY_ACTIVITY[k] ?? titleCase(k);
// Strip internal system tags from note (e.g. [matrix], [AssignmentPlan:xxx], AI auto-plan)
const cleanNote = (n: string) => {
  const s = (n || '').replace(/\[matrix\]/gi, '').replace(/\[AssignmentPlan:[^\]]*\]/gi, '').replace(/AI auto-plan/gi, '').trim();
  return s;
};
// Always render status in English; keep any trailing "(HH:MM)" suffix
const statusLabel = (s: string) => {
  if (!s) return '';
  const m = s.match(/^([^(]+?)\s*(\(.*\))?\s*$/);
  const base = (m ? m[1] : s).trim();
  const extra = m && m[2] ? ` ${m[2]}` : '';
  const key = base.toLowerCase();
  return (STATUS_EN[key] ?? STATUS_EN[base] ?? titleCase(base)) + extra;
};

const col = 'padding:5px 7px;border:1px solid #cbd5e1;font-size:10.5px;vertical-align:top;';
const hStyle = `${col}background:#1e293b;color:#fff;font-weight:700;white-space:nowrap;text-align:center;`;

export function openSaleActivityReport(
  rows: ActivityDetailRow[],
  opts: { subtitle?: string; groupByEmployee?: boolean } = {},
): boolean {
  const rowHtml = (r: ActivityDetailRow, i: number) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="${col}white-space:nowrap">${fmtDateTime(r.createdAt)}</td>
      <td style="${col}white-space:nowrap">${fmtDate(r.activityDate)}</td>
      <td style="${col}white-space:nowrap">${esc(r.employeeName)}</td>
      <td style="${col}">${esc(keyLabel(r.keyActivity))}</td>
      <td style="${col}">${esc(r.subject)}</td>
      <td style="${col}">${esc(r.customer)}</td>
      <td style="${col}">${esc(r.contactName || '-')}</td>
      <td style="${col}white-space:nowrap">${esc(r.phone || '-')}</td>
      <td style="${col}">${esc(cleanNote(r.note) || '-')}</td>
      <td style="${col};max-width:280px">${esc(r.activityReport || '-')}</td>
      <td style="${col}text-align:center;white-space:nowrap">${esc(statusLabel(r.status))}</td>
      <td style="${col}text-align:center;white-space:nowrap;color:#b91c1c;font-weight:700">${esc(flagsLabel(r.tags) || '-')}</td>
    </tr>`;

  const headerRow = `<tr>
        <th style="${hStyle}">Date Created</th>
        <th style="${hStyle}">Activity Date</th>
        <th style="${hStyle}">Employee</th>
        <th style="${hStyle}">Key Activity</th>
        <th style="${hStyle}">Subject</th>
        <th style="${hStyle}">Customer</th>
        <th style="${hStyle}">Contact</th>
        <th style="${hStyle}">Phone</th>
        <th style="${hStyle}">Note</th>
        <th style="${hStyle}">Activity Report</th>
        <th style="${hStyle}">Status</th>
        <th style="${hStyle}">Flags</th>
      </tr>`;
  const tableFor = (rs: ActivityDetailRow[]) =>
    `<table style="width:100%;border-collapse:collapse">${headerRow}${
      rs.map(rowHtml).join('') || `<tr><td colspan="12" style="${col}text-align:center;color:#94a3b8">No activity</td></tr>`
    }</table>`;

  let content: string;
  if (opts.groupByEmployee && rows.length) {
    // One page per person: group by employee, then start a new page per person
    const groups = new Map<string, ActivityDetailRow[]>();
    for (const r of rows) {
      const k = r.employeeName || '—';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    const names = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'th'));
    content = names.map((name, gi) => `
      <div style="${gi > 0 ? 'page-break-before:always;' : ''}">
        <div style="font-size:14px;font-weight:800;color:#1d4ed8;margin:${gi > 0 ? '4px' : '0'} 0 6px;padding-top:${gi > 0 ? '4px' : '0'}">
          ${esc(name)} <span style="color:#94a3b8;font-weight:400;font-size:12px">(${groups.get(name)!.length} activities)</span>
        </div>
        ${tableFor(groups.get(name)!)}
      </div>`).join('');
  } else {
    content = tableFor(rows);
  }

  const today = fmtDate(new Date().toISOString());
  const html = `<!DOCTYPE html><html><head>
    <meta charset="utf-8"/>
    <title>Sale Activity Report</title>
    <style>
      * { font-family: 'Sarabun', Arial, sans-serif; box-sizing: border-box; }
      body { margin: 0; padding: 14px 18px; color: #0f172a; }
      @media print { @page { size: A4 landscape; margin: 8mm; } body { padding: 0; } .no-print { display: none; } }
    </style>
  </head><body>
    <div style="text-align:center;margin-bottom:6px">
      <div style="font-size:18px;font-weight:800;color:#1d4ed8">Sale Activity Report</div>
      <div style="font-size:12px;color:#475569">${opts.subtitle ? esc(opts.subtitle) : ''}</div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:10px;color:#94a3b8;border-bottom:2px solid #1d4ed8;padding-bottom:4px;margin-bottom:8px">
      <span>Agency Care · Powered by CRM</span><span>Printed: ${today} · Total ${rows.length} activities</span>
    </div>
    ${content}
    <div class="no-print" style="margin-top:20px;text-align:center">
      <button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button>
    </div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
  </body></html>`;

  const w = window.open('', '_blank', 'width=1200,height=800');
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

// ── Sale Activity Summary (matrix) — Venio "Sale Activity Summary Report" ──────
export interface SummaryMatrixRow {
  name: string; code: string;
  visit_agency: number; agency_brings_client: number; training: number; other: number;
  call: number; orientation: number; customer: number; holding: number; followupCustomer: number;
  total: number; completed: number; withReport: number; leads: number;
}
const MATRIX_COLS: { key: keyof SummaryMatrixRow; label: string; group: string }[] = [
  { key: 'agency_brings_client', label: 'AG Bring Customer', group: 'Meet Customer' },
  { key: 'customer', label: 'Meet Customer', group: 'Meet Customer' },
  { key: 'followupCustomer', label: 'Follow-up Customer', group: 'Meet Customer' },
  { key: 'holding', label: 'Holding', group: 'Meet Customer' },
  { key: 'orientation', label: 'Orientation', group: 'Meet Agency' },
  { key: 'call', label: 'Call', group: 'Meet Agency' },
  { key: 'training', label: 'Old Customer', group: 'Meet Agency' },
  { key: 'visit_agency', label: 'Visit Agency Office', group: 'Visit' },
  { key: 'other', label: 'Other', group: 'Visit' },
];

export function openSaleActivitySummary(
  data: { rows: SummaryMatrixRow[]; grand?: Partial<SummaryMatrixRow>; from?: string; to?: string },
): boolean {
  const { rows, grand } = data;
  const num = (n: number | undefined) => (n && n > 0 ? String(n) : '-');
  const header = `
    <tr>
      <th style="${hStyle}" rowspan="2">Staff Name</th>
      <th style="${hStyle}" colspan="4">Meet Customer</th>
      <th style="${hStyle}" colspan="3">Meet Agency</th>
      <th style="${hStyle}" colspan="2">Visit / Other</th>
      <th style="${hStyle}" rowspan="2">Total</th>
      <th style="${hStyle}" rowspan="2">Done</th>
      <th style="${hStyle}" rowspan="2">Reports</th>
      <th style="${hStyle}" rowspan="2">Leads</th>
    </tr>
    <tr>${MATRIX_COLS.map(c => `<th style="${hStyle}">${esc(c.label)}</th>`).join('')}</tr>`;

  const bodyRow = (r: SummaryMatrixRow, bold = false) => `
    <tr style="${bold ? 'background:#e8f0fe;font-weight:800' : ''}">
      <td style="${col}white-space:nowrap;font-weight:600">${esc(r.name)}${r.code ? ` <span style="color:#94a3b8">(${esc(r.code)})</span>` : ''}</td>
      ${MATRIX_COLS.map(c => `<td style="${col}text-align:center">${num(r[c.key] as number)}</td>`).join('')}
      <td style="${col}text-align:center;font-weight:700">${num(r.total)}</td>
      <td style="${col}text-align:center">${num(r.completed)}</td>
      <td style="${col}text-align:center">${num(r.withReport)}</td>
      <td style="${col}text-align:center">${num(r.leads)}</td>
    </tr>`;

  const body = rows.map(r => bodyRow(r)).join('');
  const grandRow = grand ? bodyRow({ name: 'Grand Total', code: '', ...MATRIX_COLS.reduce((a, c) => ({ ...a, [c.key]: (grand as any)[c.key] ?? 0 }), {}), total: grand.total ?? 0, completed: grand.completed ?? 0, withReport: grand.withReport ?? 0, leads: grand.leads ?? 0 } as SummaryMatrixRow, true) : '';

  const period = data.from && data.to ? `From: ${fmtDate(data.from)} — Until: ${fmtDate(data.to)}` : '';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Sale Activity Summary Report</title>
    <style>*{font-family:'Sarabun',Arial,sans-serif;box-sizing:border-box}body{margin:0;padding:14px 18px;color:#0f172a}
    @media print{@page{size:A4 landscape;margin:8mm}body{padding:0}.no-print{display:none}}</style></head><body>
    <div style="text-align:center;margin-bottom:6px"><div style="font-size:18px;font-weight:800;color:#1d4ed8">Sale Activity Summary Report</div>
    <div style="font-size:12px;color:#475569">${esc(period)}</div></div>
    <div style="display:flex;justify-content:flex-end;font-size:10px;color:#94a3b8;border-bottom:2px solid #1d4ed8;padding-bottom:4px;margin-bottom:8px">Total ${rows.length} staff</div>
    <table style="width:100%;border-collapse:collapse">${header}${body || `<tr><td colspan="15" style="${col}text-align:center;color:#94a3b8">No data</td></tr>`}${grandRow}</table>
    <div class="no-print" style="margin-top:20px;text-align:center"><button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button></div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
    </body></html>`;
  const w = window.open('', '_blank', 'width=1200,height=800');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

// ── Deal Summary Report — Venio "Deal Summary Report" ─────────────────────────
export interface DealSummaryRow {
  no: string; name: string; value: number; customerName: string;
  stage: string; expectedCloseDate: string | null; probability: number;
  interest?: string | null; unit?: string | null; // โครงการที่สนใจ + เลขห้อง
}
export function openDealSummaryReport(rows: DealSummaryRow[], opts: { subtitle?: string } = {}): boolean {
  const money = (n: number) => `THB ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  const total = rows.reduce((s, r) => s + (r.value || 0), 0);
  const body = rows.map((r, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="${col}white-space:nowrap;color:#1d4ed8;font-weight:600">${esc(r.no)}</td>
      <td style="${col}">${esc(r.customerName || '-')}</td>
      <td style="${col}">${esc(r.name || '-')}</td>
      <td style="${col}">${esc(r.interest || '-')}</td>
      <td style="${col}text-align:center">${esc(r.unit || '-')}</td>
      <td style="${col}text-align:center">${esc(r.stage || '-')}</td>
      <td style="${col}white-space:nowrap">${r.expectedCloseDate ? fmtDate(r.expectedCloseDate) : '-'}</td>
      <td style="${col}text-align:center">${Math.round(r.probability || 0)}%</td>
      <td style="${col}text-align:right;white-space:nowrap;font-weight:700">${money(r.value)}</td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Deal Summary Report</title>
    <style>*{font-family:'Sarabun',Arial,sans-serif;box-sizing:border-box}body{margin:0;padding:14px 18px;color:#0f172a}
    @media print{@page{size:A4 landscape;margin:8mm}body{padding:0}.no-print{display:none}}</style></head><body>
    <div style="text-align:center;margin-bottom:6px"><div style="font-size:18px;font-weight:800;color:#1d4ed8">Deal Summary Report</div>
    <div style="font-size:12px;color:#475569">${opts.subtitle ? esc(opts.subtitle) : ''}</div></div>
    <div style="display:flex;justify-content:space-between;font-size:10px;color:#94a3b8;border-bottom:2px solid #1d4ed8;padding-bottom:4px;margin-bottom:8px">
    <span>Agency Care · Powered by Venio</span><span>Total ${rows.length} deals · Value ${money(total)}</span></div>
    <table style="width:100%;border-collapse:collapse">
      <tr><th style="${hStyle}">Deal No.</th><th style="${hStyle}">Agency / Customer</th><th style="${hStyle}">Deal Name</th>
      <th style="${hStyle}">Interested</th><th style="${hStyle}">Unit</th>
      <th style="${hStyle}">Stage</th><th style="${hStyle}">Expected Close</th><th style="${hStyle}">Interest</th><th style="${hStyle}">Deal Value</th></tr>
      ${body || `<tr><td colspan="9" style="${col}text-align:center;color:#94a3b8">No deals</td></tr>`}
    </table>
    <div class="no-print" style="margin-top:20px;text-align:center"><button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button></div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
    </body></html>`;
  const w = window.open('', '_blank', 'width=1150,height=800');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

// ── Generic styled report (Venio look) — Monthly Log / Agency Performance / Agency Activity ──
// `nowrap` is for short fixed-width cells (a clock time, a date) that are unreadable split across
// two lines — the wide free-text columns beside them still wrap as before.
export interface RptCol { label: string; align?: 'left' | 'center' | 'right'; nowrap?: boolean; get: (r: any, i: number) => string | number }
const pctStr = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) + '%' : '-');
const dash = (v: unknown) => (v === 0 || v == null || v === '' ? '-' : String(v));

export function openStyledReport(opts: {
  title: string; subtitle?: string; note?: string; columns: RptCol[]; rows: any[]; grand?: (string | number)[];
}): boolean {
  const { title, subtitle, note, columns, rows, grand } = opts;
  const al = (c?: RptCol) => `${c?.align ? `text-align:${c.align};` : ''}${c?.nowrap ? 'white-space:nowrap;' : ''}`;
  const th = columns.map((c) => `<th style="${hStyle}">${esc(c.label)}</th>`).join('');
  const body = rows.map((r, i) =>
    `<tr style="background:${i % 2 ? '#f8fafc' : '#fff'}">${columns.map((c) => `<td style="${col}${al(c)}">${esc(c.get(r, i))}</td>`).join('')}</tr>`).join('');
  const grandRow = grand
    ? `<tr style="background:#e8f0fe;font-weight:800">${grand.map((v, i) => `<td style="${col}${al(columns[i])}">${esc(v)}</td>`).join('')}</tr>` : '';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${esc(title)}</title>
    <style>*{font-family:'Sarabun',Arial,sans-serif;box-sizing:border-box}body{margin:0;padding:14px 18px;color:#0f172a}
    @media print{@page{size:A4 landscape;margin:8mm}body{padding:0}.no-print{display:none}}</style></head><body>
    <div style="text-align:center;margin-bottom:6px"><div style="font-size:18px;font-weight:800;color:#1d4ed8">${esc(title)}</div>
    <div style="font-size:12px;color:#475569">${esc(subtitle ?? '')}</div></div>
    <div style="display:flex;justify-content:flex-end;font-size:10px;color:#94a3b8;border-bottom:2px solid #1d4ed8;padding-bottom:4px;margin-bottom:8px">${esc(note ?? `Total ${rows.length}`)}</div>
    <table style="width:100%;border-collapse:collapse"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${columns.length}" style="${col}text-align:center;color:#94a3b8">No data</td></tr>`}${grandRow}</tbody></table>
    <div class="no-print" style="margin-top:20px;text-align:center"><button onclick="window.print()" style="padding:10px 32px;background:#1d4ed8;color:#fff;border:none;border-radius:6px;font-size:14px;cursor:pointer">🖨️ Save as PDF / Print</button></div>
    <script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},500);});</script>
    </body></html>`;
  const w = window.open('', '_blank', 'width=1200,height=800');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

// ── Management Activity Report (Visit Agency & Call / Text) ──
// The exact 11-column set the All Appointments page used to export. Now shared by the Activity Plan
// "Routine Visits, Calls & Text" tab so its PDF and CSV are byte-for-byte the same report.
const RV_NEXT_ACTION_LABELS: Record<string, string> = {
  call_again: 'Call Again', visit_again: 'Visit Again', send_promotion: 'Send Promotion', send_price: 'Send Price',
  prepare_contract: 'Prepare Contract', bring_customer: 'Bring Customer', training: 'Training', other: 'Other',
};
const RV_VISIT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending', waiting_confirmation: 'Waiting Confirmation', confirmed: 'Confirmed', rescheduled: 'Rescheduled',
  on_route: 'On Route', done: 'Done', postponed: 'Postponed', cancelled: 'Cancelled',
};
const rvDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB') : '—');
const rvCat = (w?: string | null) => (w === 'routine_visit' ? 'Visit Agency' : w === 'call_appointment' ? 'Call / Text' : '—');

// #activity-report-time (owner, 2026-10-30: "+ ADD Time") — clock time, 24h, local.
const rvClock = (v?: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};
/**
 * The real clock: "14:05 – 15:20" for a visit that was checked in and out of, "14:05" for one still
 * open or for a call/text (which has a single stamp, not a window), "—" when nothing was recorded.
 *
 * A row from before this shipped has no stamp at all, and prints "—". That is deliberate: the only
 * other timestamps on the record are the report's created_at and the row's updated_at, and printing
 * either one under "Actual" would put a time on a management report that nobody actually observed.
 */
const rvActual = (from?: string | null, to?: string | null) => {
  const a = rvClock(from);
  if (!a) return '—';
  const b = rvClock(to);
  return b && b !== a ? `${a} – ${b}` : a;
};
export const ACTIVITY_REPORT_TITLE = 'Management Activity Report — Visit Agency & Call / Text';
export function activityReportColumns(): RptCol[] {
  return [
    { label: 'Date', get: (x) => rvDate(x.date) },
    // Scheduled time, then the time it really happened — see rvActual() for why the second one is
    // allowed to be empty.
    { label: 'Time', align: 'center', nowrap: true, get: (x) => x.planTime || '—' },
    { label: 'Actual', align: 'center', nowrap: true, get: (x) => rvActual(x.actualFrom, x.actualTo) },
    { label: 'Salesperson', get: (x) => x.salesperson ?? '—' },
    { label: 'Agency', get: (x) => (x.agency ? `${x.agency.name}${x.agency.code ? ` (${x.agency.code})` : ''}` : '—') },
    { label: 'Category', get: (x) => rvCat(x.workflowTemplate) },
    { label: 'Customer Type', get: (x) => x.customerType ?? '—' },
    { label: 'Plan Note', get: (x) => x.planNote ?? '—' },
    { label: 'Discussion', get: (x) => x.discussion ?? '—' },
    { label: 'Result / Next Action', get: (x) => x.resultNextAction ?? '—' },
    { label: 'Issue', get: (x) => x.issue ?? '—' },
    { label: 'Next Action', get: (x) => (x.nextAction ? (RV_NEXT_ACTION_LABELS[x.nextAction] ?? x.nextAction) : '—') },
    { label: 'Due', get: (x) => rvDate(x.due) },
    { label: 'Status', get: (x) => (RV_VISIT_STATUS_LABELS[x.status] ?? x.status ?? '—') },
  ];
}

export function openMonthlyLogReport(data: { rows: any[]; subtitle?: string }): boolean {
  const rows = data.rows ?? [];
  const sum = (k: string) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  return openStyledReport({
    title: 'Monthly Report Submission', subtitle: data.subtitle, note: `Total ${rows.length} staff`,
    columns: [
      { label: 'Staff Name', get: (r) => `${r.name}${r.code ? ` (${r.code})` : ''}` },
      { label: 'Planned', align: 'center', get: (r) => dash(r.planned) },
      { label: 'Completed', align: 'center', get: (r) => dash(r.completed) },
      { label: '% Done', align: 'center', get: (r) => pctStr(r.completed, r.planned) },
      { label: 'Submitted', align: 'center', get: (r) => dash(r.withReport) },
      { label: '% Submit', align: 'center', get: (r) => `${r.submissionRate ?? 0}%` },
      { label: 'Leads', align: 'center', get: (r) => dash(r.leads) },
    ],
    rows,
    grand: ['Grand Total', sum('planned'), sum('completed'), pctStr(sum('completed'), sum('planned')), sum('withReport'), '', sum('leads')],
  });
}

export function openAgencyPerformanceReport(data: { rows: any[]; from?: string; to?: string }): boolean {
  const rows = data.rows ?? [];
  return openStyledReport({
    title: 'Agency Performance Report',
    subtitle: data.from && data.to ? `${fmtDate(data.from)} — ${fmtDate(data.to)}` : '',
    note: `Total ${rows.length} agencies`,
    columns: [
      { label: '#', align: 'center', get: (_r, i) => i + 1 },
      { label: 'Agency', get: (r) => `${r.code} — ${r.name}` },
      { label: 'Zone', get: (r) => dash(r.zone) },
      { label: 'Tier', align: 'center', get: (r) => dash(r.tier) },
      { label: 'Visits', align: 'center', get: (r) => dash(r.visits) },
      { label: 'Done', align: 'center', get: (r) => dash(r.completed) },
      { label: '% Done', align: 'center', get: (r) => pctStr(r.completed, r.visits) },
      { label: 'Reports', align: 'center', get: (r) => dash(r.withReport) },
      { label: 'Leads', align: 'center', get: (r) => dash(r.leads) },
      { label: 'Interest', align: 'center', get: (r) => dash(r.avgInterest) },
      { label: 'Last Visit', align: 'center', get: (r) => (r.lastVisit ? fmtDate(r.lastVisit) : '-') },
      { label: 'Score', align: 'center', get: (r) => dash(r.score) },
    ],
    rows,
  });
}

export function openKpiReport(data: { rows: any[]; subtitle?: string }): boolean {
  const rows = data.rows ?? [];
  const salesN = (v: unknown) => { const n = Number(v); return isNaN(n) ? '0' : n.toLocaleString(); };
  return openStyledReport({
    title: 'KPI Report', subtitle: data.subtitle, note: `Total ${rows.length} staff`,
    columns: [
      { label: 'Seller', get: (r) => `${r.employee?.name ?? '-'}${r.employee?.code ? ` (${r.employee.code})` : ''}` },
      { label: 'Visited (Target)', align: 'center', get: (r) => `${r.visitActual ?? 0}/${r.visitTarget ?? 0} (${r.visitRate ?? 0}%)` },
      { label: 'New Agency (Target)', align: 'center', get: (r) => `${r.newAgencyActual ?? 0}/${r.newAgencyTarget ?? 0} (${r.newAgencyRate ?? 0}%)` },
      { label: 'Call', align: 'center', get: (r) => dash(r.callCount) },
      { label: 'Orientation', align: 'center', get: (r) => dash(r.orientationCount) },
      { label: 'Customer', align: 'center', get: (r) => dash(r.customerCount) },
      { label: 'Holding', align: 'center', get: (r) => dash(r.holdingCount) },
      { label: 'Follow-up', align: 'center', get: (r) => dash(r.followupActual ?? r.followupCustomerCount) },
      { label: 'Sales', align: 'right', get: (r) => salesN(r.salesActual) },
      { label: 'Overall', align: 'center', get: (r) => `${r.overallRate ?? 0}%` },
    ],
    rows,
  });
}

export function openAgencyActivityReport(data: { rows: any[]; from?: string; to?: string }): boolean {
  const rows = data.rows ?? [];
  return openStyledReport({
    title: 'Agency Activity Report',
    subtitle: data.from && data.to ? `${fmtDate(data.from)} — ${fmtDate(data.to)}` : '',
    note: `Total ${rows.length} agencies`,
    columns: [
      { label: '#', align: 'center', get: (_r, i) => i + 1 },
      { label: 'Agency', get: (r) => `${r.code} — ${r.name}` },
      { label: 'Grade', align: 'center', get: (r) => dash(r.grade) },
      { label: 'Zone', get: (r) => dash(r.zone) },
      { label: 'Responsible', get: (r) => dash(r.assignedTo) },
      { label: 'Contact', get: (r) => dash(r.contactPerson) },
      { label: 'Visits (Done)', align: 'center', get: (r) => `${r.totalVisits ?? 0} (${r.completedVisits ?? 0})` },
      { label: 'Last Visit', align: 'center', get: (r) => (r.lastVisitDate ? fmtDate(r.lastVisitDate) : '-') },
      { label: 'Last Report', align: 'center', get: (r) => (r.lastReportDate ? fmtDate(r.lastReportDate) : '-') },
      { label: 'Leads', align: 'center', get: (r) => dash(r.leads) },
      { label: 'Bring Cust.', align: 'center', get: (r) => dash(r.bringCustomers) },
    ],
    rows,
  });
}
