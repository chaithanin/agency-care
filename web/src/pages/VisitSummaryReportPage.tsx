import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import {
  Box, Typography, Paper, Stack, TextField, MenuItem, Button, Chip,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Dialog, DialogTitle, DialogContent, DialogActions,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import { api, errMsg } from '../api/client';
import { exportTableToPdf } from '../utils/exportPdf';
import { statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import { TableSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import StaffName from '../components/StaffName';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { useAuth } from '../auth/AuthContext';
// The permanent role, never `can()` — see the note in auth/visitScope.ts. Both the rows AND the
// KPI widgets on this page come from endpoints that scope on it (summaryReport, complianceKpi).
import { seesOnlyOwnVisits } from '../auth/visitScope';
import ScopeNotice from '../components/ScopeNotice';
import DrillDown from '../components/DrillDown';
import { usePageState } from '../hooks/usePageState';
import { useNavigate } from 'react-router-dom';
import { ExportOnly } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

type Row = {
  planId: string; visitDate: string; agency: string; agencyCode: string; sales: string;
  contact: string | null; purpose: string | null; conversationSummary: string | null;
  result: string | null; nextAction: string | null; followUpDate: string | null;
  interestLevel: string | null; newLeads: number;
};
type Kpi = {
  date: string; todayPlan: number; completed: number; pendingReports: number;
  noPlanToday: number; plansWithoutReport: number; reportCompletionPct: number;
};
type EmpOpt = { id: string; name: string };

// CSV / PDF export format (on-screen uses the shared formatDate, same Bangkok day)
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' }) : '—');
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }); };

const RESULTS = ['success', 'follow_up', 'no_interest', 'cannot_contact', 'need_manager', 'agency_closed', 'customer_not_available', 'cancelled_by_agency'];

export default function VisitSummaryReportPage() {
  const { user } = useAuth();
  /**
   * The server will return only this person's own visits — and their KPI tiles count the same rows.
   *
   * Guarded on `user`: AuthContext starts at `null`, so without it the first paint would show this
   * notice to everybody, managers included, until `/auth/me` came back.
   */
  const ownVisitsOnly = !!user && seesOnlyOwnVisits(user.role);
  const [rows, setRows] = useState<Row[]>([]);
  const [kpi, setKpi] = useState<Kpi | null>(null);
  const navigate = useNavigate();
  // The rows behind "Pending Reports" — same function the figure is counted from.
  // Each list is a step of the history: a row opens its activity with the list left open on its step,
  // so Back from the activity comes back to the list, and Back with it open closes it.
  const [pendingOpen, setPendingOpen] = usePageState('visitSummary.pending', false, { step: true });
  const [noPlanOpen, setNoPlanOpen] = usePageState('visitSummary.noPlan', false, { step: true });
  const [noReportOpen, setNoReportOpen] = usePageState('visitSummary.noReport', false, { step: true });
  const [todayPlanOpen, setTodayPlanOpen] = usePageState('visitSummary.todayPlan', false, { step: true });
  const [completedOpen, setCompletedOpen] = usePageState('visitSummary.completed', false, { step: true });
  const [emps, setEmps] = useState<EmpOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [from, setFrom] = usePageState('visitSummary.from', daysAgo(30));
  const [to, setTo] = usePageState('visitSummary.to', todayStr());
  const [employeeId, setEmployeeId] = usePageState('visitSummary.employee', '', { url: 'employee' });
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
    seller: { people: emps, current: employeeId || null, set: (id) => setEmployeeId(id ?? '') },
  });
  const [result, setResult] = usePageState('visitSummary.result', '', { url: 'result' });
  const [q, setQ] = usePageState('visitSummary.q', '', { url: 'q' });
  const pg = usePagination(rows, 'visit-summary');
  const screenDate = (iso: string | null) => formatDate(iso, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok' });

  useEffect(() => {
    api.get('/employees').then((r) => setEmps(Array.isArray(r.data) ? r.data : [])).catch(() => {});
    api.get<Kpi>('/visits/compliance-kpi').then((r) => setKpi(r.data)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const params: Record<string, string> = { from, to };
      if (employeeId) params.employeeId = employeeId;
      if (result) params.result = result;
      if (q.trim()) params.q = q.trim();
      const { data } = await api.get<{ rows: Row[] }>('/visits/summary-report', { params });
      setRows(data.rows);
    } catch (e) { setErr(errMsg(e)); }
    finally { setLoading(false); }
  }, [from, to, employeeId, result, q]);

  useEffect(() => { const t = setTimeout(load, q ? 350 : 0); return () => clearTimeout(t); }, [load, q]);

  const exportCsv = () => {
    const headers = ['Visit Date', 'Agency Code', 'Agency', 'Sales', 'Contact', 'Purpose', 'Conversation Summary', 'Result', 'Next Action', 'Follow-up', 'Interest', 'New Leads'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.join(',')].concat(
      rows.map((r) => [fmtDate(r.visitDate), r.agencyCode, r.agency, r.sales, r.contact, r.purpose, r.conversationSummary, r.result, r.nextAction, fmtDate(r.followUpDate), r.interestLevel, r.newLeads].map(esc).join(',')),
    );
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `visit-summary-${from}_${to}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => exportTableToPdf('visit-summary-print', `visit-summary-${from}_${to}`, `Visit Summary Report · ${from} → ${to}`);

  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 2 }}>Visit Summary Report</Typography>

      {/* Before the KPI tiles, which are counted from the same scoped rows — a reader who misses
          this reads "Completed: 0" as a company figure rather than as their own. */}
      {ownVisitsOnly && <ScopeNotice what="visits" />}

      {/* KPI widgets */}
      {kpi && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(6,1fr)' }, gap: 1, mb: 2 }}>
          {/* Both of these open the SAME array their figure was counted from — `todayPlan` is
              `plans.length` and `completed` is `visited.length - incomplete.length`, which is
              exactly the `complete` array `/completed-visits/visible` returns. See
              todayVisitBreakdown() in visit.service.ts. */}
          <Kpi label="Today's Plan" value={kpi.todayPlan} onClick={() => setTodayPlanOpen(true)} />
          <Kpi label="Completed" value={kpi.completed} color="success.main"
            onClick={() => setCompletedOpen(true)} />
          <Kpi label="Pending Reports" value={kpi.pendingReports} color={kpi.pendingReports ? 'error.main' : 'text.primary'}
            onClick={() => setPendingOpen(true)} />
          <Kpi label="No Plan Today" value={kpi.noPlanToday} color={kpi.noPlanToday ? "warning.main" : "text.primary"}
            onClick={() => setNoPlanOpen(true)} />
          <Kpi label="Plans w/o Report" value={kpi.plansWithoutReport} color={kpi.plansWithoutReport ? "warning.main" : "text.primary"} onClick={() => setNoReportOpen(true)} />
          <Kpi label="Report Completion" value={`${kpi.reportCompletionPct}%`} color="primary.main" />
        </Box>
      )}

      {/* Filters */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
        <ResponsiveFilters
          activeCount={[employeeId, result, q.trim()].filter(Boolean).length}
          onClear={() => { setEmployeeId(''); setResult(''); setQ(''); }}
        >
        <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" select label="Sales" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All</MenuItem>
          {emps.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
        </TextField>
        <TextField size="small" select label="Result" value={result} onChange={(e) => setResult(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">All</MenuItem>
          {RESULTS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
        </TextField>
        <TextField size="small" placeholder="Search agency / sales / summary" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
        </ResponsiveFilters>
        <Box sx={{ flex: 1 }} />
        <ExportOnly>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
        <Button variant="contained" color="error" startIcon={<PictureAsPdfIcon />} onClick={exportPdf} disabled={!rows.length}>Export PDF</Button>
        </ExportOnly>
      </Stack>

      {err && !loading && <LoadError what="the visit summary" error={err} onRetry={load} />}

      {!err && (
        <>
          {!loading && <Typography fontSize={13} color="text.secondary" sx={{ mb: 1 }}>{rows.length} visits</Typography>}
          <TableContainer component={Paper} variant="outlined">
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  {['Date', 'Agency', 'Sales', 'Purpose', 'Conversation Summary', 'Result', 'Next Action', 'Follow-up'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {loading && <TableSkeleton cols={8} />}
                {!loading && pg.pageRows.map((r) => (
                  <TableRow key={r.planId} hover>
                    <TableCell>{screenDate(r.visitDate)}</TableCell>
                    <TableCell><Typography fontSize={12.5} fontWeight={600} noWrap>{r.agency}</Typography>{r.contact && <Typography fontSize={11} color="text.secondary">{r.contact}</Typography>}</TableCell>
                    <TableCell><StaffName name={r.sales} /></TableCell>
                    <TableCell><Typography fontSize={12} noWrap sx={{ maxWidth: 140 }}>{r.purpose ?? '—'}</Typography></TableCell>
                    <TableCell><Typography fontSize={12} sx={{ maxWidth: 260 }}>{r.conversationSummary ?? '—'}</Typography></TableCell>
                    <TableCell>{r.result ? <Chip size="small" label={statusLabel(r.result)} color={r.result === 'success' ? 'success' : r.result === 'follow_up' ? 'warning' : 'default'} sx={{ height: 20, fontSize: 11 }} /> : '—'}</TableCell>
                    <TableCell><Typography fontSize={12}>{r.nextAction ?? '—'}</Typography></TableCell>
                    <TableCell><Typography fontSize={12} color={r.followUpDate ? 'text.primary' : 'text.disabled'}>{screenDate(r.followUpDate)}</Typography></TableCell>
                  </TableRow>
                ))}
                {!loading && rows.length === 0 && (
                  <TableRow><TableCell colSpan={8}>
                    {ownVisitsOnly
                      ? <EmptyState
                          title="No visits of your own"
                          message="This report shows only your own visits (and your team's, if you are set as its leader), so widening the dates will not add any. Managers see everyone's, and the leader set on a team sees that team's — if you lead a team, ask an admin to set you as its leader on the Team page, which is a separate field from your Position."
                        />
                      : <EmptyState title="No matching visits" message="Try widening the date range or clearing the Sales, Result or search filters." />}
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
            <TablePager {...pg.pager} />
          </TableContainer>
        </>
      )}

      {/* The rows behind each figure. Each is counted from the endpoint it opens, so the number
          in the dialog title always equals the number on the card that opened it. */}
      <FigureRowsDialog<PendingRow>
        open={pendingOpen}
        onClose={() => setPendingOpen(false)}
        title="Pending reports"
        what="the pending reports"
        endpoint="/visits/pending-reports/visible"
        empty={{ title: 'Nothing pending', message: 'Every visit that has been checked into has its report filled in.' }}
        head={<><TableCell>Date</TableCell><TableCell>Salesperson</TableCell><TableCell>Agency</TableCell><TableCell>Still missing</TableCell></>}
        cols={4}
        row={(r) => (
          <TableRow key={r.planId} hover sx={{ cursor: 'pointer' }}
            onClick={() => navigate(`/visits/${r.planId}`)}>
            <TableCell>{formatDate(r.planDate)}</TableCell>
            <TableCell><StaffName name={r.employeeName} employeeId={r.employeeId} /></TableCell>
            <TableCell>{r.agency}</TableCell>
            <TableCell>{r.missing.join(', ')}</TableCell>
          </TableRow>
        )}
      />

      <FigureRowsDialog<NoPlanRow>
        open={noPlanOpen}
        onClose={() => setNoPlanOpen(false)}
        title="No plan today"
        what="the people with no plan"
        endpoint="/visits/no-plan-today/visible"
        empty={{ title: 'Everybody has a plan', message: 'Every active field visitor has at least one plan for today.' }}
        head={<><TableCell>Salesperson</TableCell></>}
        cols={1}
        row={(r) => (
          <TableRow key={r.employeeId} hover>
            <TableCell><StaffName name={r.employeeName} employeeId={r.employeeId} /></TableCell>
          </TableRow>
        )}
      />

      <FigureRowsDialog<PlanRow>
        open={todayPlanOpen}
        onClose={() => setTodayPlanOpen(false)}
        title="Today's plans"
        what="today's plans"
        endpoint="/visits/today-plans/visible"
        empty={{ title: 'No plans today', message: 'Nothing is planned for today yet.' }}
        head={<><TableCell>Salesperson</TableCell><TableCell>Agency</TableCell><TableCell>Visited</TableCell></>}
        cols={3}
        row={(r) => (
          <TableRow key={r.planId} hover sx={{ cursor: 'pointer' }}
            onClick={() => navigate(`/visits/${r.planId}`)}>
            <TableCell><StaffName name={r.employeeName} /></TableCell>
            <TableCell>{r.agency}</TableCell>
            <TableCell>{r.checkedIn ? 'Checked in' : 'Not yet'}</TableCell>
          </TableRow>
        )}
      />

      <FigureRowsDialog<PlanRow>
        open={completedOpen}
        onClose={() => setCompletedOpen(false)}
        title="Completed today"
        what="today's completed visits"
        endpoint="/visits/completed-visits/visible"
        empty={{ title: 'Nothing completed yet', message: 'No visit today has both been checked into and had its report finished.' }}
        head={<><TableCell>Salesperson</TableCell><TableCell>Agency</TableCell></>}
        cols={2}
        row={(r) => (
          <TableRow key={r.planId} hover sx={{ cursor: 'pointer' }}
            onClick={() => navigate(`/visits/${r.planId}`)}>
            <TableCell><StaffName name={r.employeeName} /></TableCell>
            <TableCell>{r.agency}</TableCell>
          </TableRow>
        )}
      />

      <FigureRowsDialog<NoReportRow>
        open={noReportOpen}
        onClose={() => setNoReportOpen(false)}
        title="Plans without a report"
        what="today's unfinished reports"
        endpoint="/visits/plans-without-report/visible"
        empty={{ title: 'All reported', message: "Every visit checked into today has its report finished." }}
        head={<><TableCell>Salesperson</TableCell><TableCell>Agency</TableCell><TableCell>Still missing</TableCell></>}
        cols={3}
        row={(r) => (
          <TableRow key={r.planId} hover sx={{ cursor: 'pointer' }}
            onClick={() => navigate(`/visits/${r.planId}`)}>
            <TableCell><StaffName name={r.employeeName} /></TableCell>
            <TableCell>{r.agency}</TableCell>
            <TableCell>{r.missing.join(', ')}</TableCell>
          </TableRow>
        )}
      />

      {/* Off-screen full-column table used only for PDF export — every field, full wrapped text */}
      <Box sx={{ position: 'absolute', left: -99999, top: 0, width: 1600, bgcolor: '#fff' }} aria-hidden>
        <Box id="visit-summary-print" sx={{ p: 2, bgcolor: '#fff' }}>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 2 }}>Visit Summary Report</div>
          <div style={{ fontSize: 12, color: '#555', marginBottom: 10 }}>
            {from} → {to}
            {employeeId && ` · Sales: ${emps.find((e) => e.id === employeeId)?.name ?? employeeId}`}
            {result && ` · Result: ${result}`}
            {q.trim() && ` · Search: "${q.trim()}"`}
            {` · ${rows.length} visits`}
          </div>
          {kpi && (
            <div style={{ fontSize: 11, color: '#333', marginBottom: 10 }}>
              Today's Plan {kpi.todayPlan} · Completed {kpi.completed} · Pending Reports {kpi.pendingReports}
              {' '}· No Plan Today {kpi.noPlanToday} · Plans w/o Report {kpi.plansWithoutReport} · Report Completion {kpi.reportCompletionPct}%
            </div>
          )}
          <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'Arial, sans-serif', tableLayout: 'fixed' }}>
            <colgroup>
              {[70, 62, 150, 110, 100, 130, 320, 90, 180, 78, 80, 50].map((w, i) => <col key={i} style={{ width: w }} />)}
            </colgroup>
            <thead>
              <tr style={{ background: '#1976d2', color: '#fff' }}>
                {['Date', 'Code', 'Agency', 'Contact', 'Sales', 'Purpose', 'Conversation Summary', 'Result', 'Next Action', 'Follow-up', 'Interest', 'Leads'].map((h) => (
                  <th key={h} style={{ border: '1px solid #90caf9', padding: '5px 6px', fontSize: 11, textAlign: 'left', verticalAlign: 'top', wordBreak: 'break-word' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const td: CSSProperties = { border: '1px solid #ddd', padding: '4px 6px', fontSize: 10.5, textAlign: 'left', verticalAlign: 'top', wordBreak: 'break-word', whiteSpace: 'pre-wrap' };
                return (
                  <tr key={r.planId} style={{ background: i % 2 ? '#f6f9ff' : '#fff' }}>
                    <td style={td}>{fmtDate(r.visitDate)}</td>
                    <td style={td}>{r.agencyCode || '—'}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{r.agency}</td>
                    <td style={td}>{r.contact || '—'}</td>
                    <td style={td}>{r.sales}</td>
                    <td style={td}>{r.purpose || '—'}</td>
                    <td style={td}>{r.conversationSummary || '—'}</td>
                    <td style={td}>{r.result || '—'}</td>
                    <td style={td}>{r.nextAction || '—'}</td>
                    <td style={td}>{fmtDate(r.followUpDate)}</td>
                    <td style={td}>{r.interestLevel || '—'}</td>
                    <td style={{ ...td, textAlign: 'center' }}>{r.newLeads}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Box>
      </Box>
    </Box>
  );
}

/** `onClick` only where the rows behind the figure can be shown — see components/DrillDown.tsx. */
function Kpi({ label, value, color, onClick }: {
  label: string; value: number | string; color?: string; onClick?: () => void;
}) {
  return (
    <DrillDown onClick={onClick} label={onClick ? `Open ${label}` : undefined}>
      <Paper variant="outlined" sx={{ p: 1.25 }}>
        <Typography fontSize={11} color="text.secondary" noWrap>{label}</Typography>
        <Typography fontSize={22} fontWeight={700} sx={{ color: color ?? 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
      </Paper>
    </DrillDown>
  );
}

interface PendingRow {
  employeeId: string; employeeName: string; planId: string;
  agency: string; planDate: string; missing: string[];
}

/**
 * The rows behind "Pending Reports".
 *
 * Fetched from `/visits/pending-reports/visible`, which the FIGURE is also counted from — one
 * function, so the dialog cannot show a different number from the card that opened it. Before
 * this, the figure was a loop that summed the rows and threw them away, so any list would have
 * been a second query and the two could drift apart with nobody able to say which was right.
 */
interface NoPlanRow { employeeId: string; employeeName: string }
interface NoReportRow { planId: string; agency: string; employeeName: string; missing: string[] }
interface PlanRow { planId: string; agency: string; employeeName: string; checkedIn: boolean }

/**
 * The rows behind one figure on this card.
 *
 * ONE dialog for both figures rather than one each. Two near-identical components is how this
 * codebase ended up with eight stat cards and no way to state a rule about any of them, so the
 * second use is where the sharing has to happen, not the fifth.
 *
 * `endpoint` is the same call the figure is counted from, so the number in the title always
 * equals the number on the card that opened it — the whole reason these figures could be made
 * clickable at all.
 */
function FigureRowsDialog<T>({ open, title, what, endpoint, empty, head, cols, row, onClose }: {
  open: boolean; title: string; what: string; endpoint: string;
  empty: { title: string; message: string };
  head: React.ReactNode;
  /** How many cells `head` renders, so the loading skeleton lines up with the real columns. */
  cols: number;
  row: (r: T) => React.ReactNode;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    setRows(null); setErr(null);
    api.get<T[]>(endpoint)
      .then((r) => setRows(r.data))
      .catch((e) => setErr(errMsg(e)));
  }, [open, endpoint, reload]);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{title}{rows ? ` (${rows.length})` : ''}</DialogTitle>
      <DialogContent dividers>
        {err ? <LoadError what={what} error={err} onRetry={() => setReload((n) => n + 1)} />
          : rows?.length === 0 ? <EmptyState title={empty.title} message={empty.message} />
          : (
            /* The skeleton goes INSIDE the table, under the real header — `TableSkeleton` emits
               bare <TableRow>s and says so on itself ("Render inside <TableBody>"). Rendered
               loose in the DialogContent they were <tr> elements with no table around them, which
               React warns about and the browser drops: every one of these dialogs flashed an
               empty box instead of a skeleton while it loaded. */
            <Table size="small">
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>{head}</TableRow></TableHead>
              <TableBody>{rows ? rows.map(row) : <TableSkeleton rows={5} cols={cols} />}</TableBody>
            </Table>
          )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}
