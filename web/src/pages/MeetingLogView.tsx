import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, TextField, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, InputAdornment, TableContainer, MenuItem, Alert, Drawer, IconButton, Link, Tooltip,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import DownloadIcon from '@mui/icons-material/Download';
import DescriptionIcon from '@mui/icons-material/Description';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import HistoryIcon from '@mui/icons-material/History';
import AlarmAddIcon from '@mui/icons-material/AlarmAdd';
import CloseIcon from '@mui/icons-material/Close';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { formatDate } from '../utils/format';
import { TableSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import StaffName from '../components/StaffName';
import WrittenReport from '../components/WrittenReport';
import AddTaskDialog from '../components/AddTaskDialog';
import AgencyTimeline from '../components/AgencyTimeline';
import { toast } from '../components/toast';
import { useDebounced } from '../hooks/useDebounced';
import { usePageState } from '../hooks/usePageState';
import { useRealtime } from '../realtime/realtime';
import DateRangeFilter, { presetRange, type DateRange } from '../components/DateRangeFilter';
import { ExportOnly } from '../auth/exportAccess';

/**
 * Meeting Log — every recorded meeting or contact in the period, from every place the team records
 * one (2026-11-18): appointment meeting reports, completed site visits and calls / texts, office
 * visits, and real phone calls linked to an agency by phone number. The server (appointment/meeting-log.service.ts) maps each source from its own fields; a
 * column a source has nothing for arrives null and is shown as a dash.
 *
 * Each row leads on (owner, 2026-12-15, item 26), always to what already exists, so every rule stays
 * the record's own:
 *   - the agency opens its page; the activity opens on its own screen, where it is edited, reported
 *     on and its status changed: a visit plan's page, an office visit on the Office Visits page
 *     (`?open=`, as the Sale Plan opens one), an appointment in its dialog on this page (the
 *     `?appointment=` link the notifications use, read by AppointmentPage)
 *   - Reminder makes a task for the seller about the agency (the shared Add task dialog, POST /tasks:
 *     who may give whom a task is that route's rule), which rings at its time
 *   - History shows the agency's last activities and everything before them (AgencyTimeline, which
 *     the server scopes to what this person may see)
 * The dates, the type, the words and the next action filter live in the address, so Back from a
 * record returns to the same list.
 */
interface MeetingLogRow {
  id: string;
  source: 'appointment' | 'visit_plan' | 'office_visit' | 'call_history';
  sourceId: string;
  type: string;
  typeLabel: string;
  day: string; // Bangkok day, yyyy-mm-dd
  at: string | null;
  ref: string | null;
  agencyId: string | null;
  agencyName: string | null;
  customerName: string | null;
  // Exactly one id is set, and it is the kind the source holds (a visit plan has an EMPLOYEE id).
  sale: { name: string | null; userId: string | null; employeeId: string | null };
  attendees: string | null;
  purpose: string | null;
  discussion: string | null;
  result: string | null;
  nextAction: string | null;
  nextDate: string | null;
  interest: string | null;
}

interface MeetingLogResponse {
  rows: MeetingLogRow[];
  total: number;
  capped: boolean;
  cap: number;
  withNextAction: number | null;
  types: Record<string, string>;
}

// Shown before the first response arrives; the server's own list replaces it.
const DEFAULT_TYPES: Record<string, string> = {
  appointment: 'Appointment meeting',
  site_visit: 'Site visit',
  call_text: 'Call / Text',
  office_visit: 'Office visit',
  project_visit: 'Project visit',
  online_meeting: 'Online meeting',
  phone_call: 'Phone call',
};

const TYPE_COLOR: Record<string, 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'default'> = {
  appointment: 'primary', site_visit: 'success', call_text: 'secondary',
  office_visit: 'info', project_visit: 'warning', online_meeting: 'default', phone_call: 'secondary',
};

/** The Next action filter: any, none, or one next action by its words. */
const WITH_ACTION = '__with';
const NO_ACTION = '__none';
function byNextAction<R extends { nextAction: string | null }>(rows: R[], action: string): R[] {
  if (!action) return rows;
  if (action === WITH_ACTION) return rows.filter((r) => !!r.nextAction);
  if (action === NO_ACTION) return rows.filter((r) => !r.nextAction);
  const want = action.trim().toLowerCase();
  return rows.filter((r) => (r.nextAction ?? '').trim().toLowerCase() === want);
}

// The day is a calendar date already resolved to Bangkok on the server — read it as UTC so the
// browser's own zone cannot move it.
const showDay = (ymd: string, opts?: Intl.DateTimeFormatOptions) =>
  formatDate(`${ymd}T00:00:00.000Z`, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC', ...opts });
const showTime = (s?: string | null) =>
  s ? new Date(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : '';
const ddmmyy = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())}${p(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}`; };
const isDay = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** The words a reminder starts with: what the meeting was and what was agreed next. */
function reminderText(r: MeetingLogRow) {
  const who = r.agencyName ?? r.customerName ?? 'the meeting';
  return {
    title: r.nextAction ? `Follow up: ${who} - ${r.nextAction}` : `Follow up: ${who}`,
    details: [
      `${r.typeLabel} on ${showDay(r.day)}${r.ref ? ` (${r.ref})` : ''}`,
      r.purpose && `Purpose: ${r.purpose}`,
      r.result && `Result: ${r.result}`,
      r.nextAction && `Next action: ${r.nextAction}${r.nextDate ? `, ${formatDate(r.nextDate)}` : ''}`,
    ].filter(Boolean).join('\n'),
  };
}

export default function MeetingLogView() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const [data, setData] = useState<MeetingLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<DateRange>(() => (isDay(sp.get('mlFrom')) && isDay(sp.get('mlTo'))
    ? { from: sp.get('mlFrom')!, to: sp.get('mlTo')! } : presetRange('this_month')));
  const [search, setSearch] = useState(() => sp.get('mlQ') ?? '');
  const [type, setType] = useState(() => sp.get('mlType') ?? '');
  const [action, setAction] = useState(() => sp.get('mlAction') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [reminding, setReminding] = useState<MeetingLogRow | null>(null);
  // The agency's history drawer is a step of the history: Back from a page opened in it comes back to it.
  // Only the agency is kept, not the row.
  const [history, setHistory] = usePageState<Pick<MeetingLogRow, 'agencyId' | 'agencyName'> | null>('meetingLog.history', null, { step: true });
  const rows = data?.rows ?? [];
  const types = data?.types ?? DEFAULT_TYPES;
  // the next actions of the rows in the period, for the filter; the one chosen stays on offer
  const actions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rows) { const a = r.nextAction?.trim(); if (a && !seen.has(a.toLowerCase())) seen.set(a.toLowerCase(), a); }
    if (action && action !== WITH_ACTION && action !== NO_ACTION && !seen.has(action.toLowerCase())) seen.set(action.toLowerCase(), action);
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [rows, action]);
  const shown = useMemo(() => byNextAction(rows, action), [rows, action]);
  const pg = usePagination(shown, 'meeting-log');

  // Kept in the address, replaced and never pushed: Back from an agency or a plan comes to the same list.
  useEffect(() => {
    const keep: Record<string, string> = { mlFrom: range.from, mlTo: range.to, mlType: type, mlQ: search.trim(), mlAction: action };
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(keep)) { if (v) next.set(k, v); else next.delete(k); }
    if (next.toString() !== sp.toString()) setSp(next, { replace: true });
  }, [range.from, range.to, type, search, action, sp, setSp]);

  const asked = useDebounced(search);
  const latest = useRef(0);
  const load = () => {
    const ask = ++latest.current; // a slow answer to an earlier search must not replace this one
    setLoading(true); setError(null);
    const params: Record<string, string> = {};
    if (range.from) params.from = range.from;
    if (range.to) params.to = range.to;
    if (asked.trim()) params.search = asked.trim();
    if (type) params.type = type;
    api.get<MeetingLogResponse>('/appointments/meeting-logs', { params })
      .then((r) => { if (ask === latest.current) setData(r.data ?? null); })
      .catch((e) => { if (ask === latest.current) { setData(null); setError(errMsg(e)); } })
      .finally(() => { if (ask === latest.current) setLoading(false); });
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [range.from, range.to, asked, type]);
  // real-time: appointments + office visits announce on 'appointments', visit plans and their
  // reports on 'visits' / 'plans' — a meeting recorded on another device appears without a reload
  useRealtime(['appointments', 'visits', 'plans'], load);

  // What is listed is what is exported: with a next action chosen, only those rows.
  const exportCsv = () => {
    const head = ['Date', 'Time', 'Type', 'Ref', 'Agency', 'Customer', 'Sale', 'Attendees', 'Purpose', 'Discussion', 'Result', 'Next Action', 'Next Date', 'Interest'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [
      r.day, showTime(r.at), r.typeLabel, r.ref, r.agencyName, r.customerName, r.sale.name, r.attendees,
      r.purpose, r.discussion, r.result, r.nextAction, r.nextDate ? formatDate(r.nextDate) : '', r.interest,
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = `MeetingLog-${ddmmyy()}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const summary = useMemo(() => {
    if (!data) return '';
    const narrowed = action ? ` · ${shown.length} with this next action` : '';
    if (data.capped) {
      // A count taken from the rows on screen would be a share of a cut list, not a figure for the period.
      return `Showing the newest ${rows.length} of ${data.total} items${narrowed} — narrow the dates or the type to see the rest`;
    }
    return `${data.total} items · With Next Action ${data.withNextAction ?? 0}${narrowed}`;
  }, [data, rows.length, shown.length, action]);

  /** Where the activity itself is changed. A phone call is a line of the call log: nothing to open. */
  const opensOn = (r: MeetingLogRow) => {
    if (r.source === 'visit_plan') return () => navigate(`/visits/${r.sourceId}`);
    if (r.source === 'office_visit') return () => navigate(`/office-visits?open=${encodeURIComponent(r.sourceId)}`);
    if (r.source === 'appointment') return () => setSp((p) => { p.set('appointment', r.sourceId); return p; }, { replace: true });
    return null;
  };

  const filtered = !!search.trim() || !!type || !!action;
  const COLS = 9;

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1} mb={1.5}>
        <Box>
          <Typography variant="h6" fontWeight={800} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <DescriptionIcon color="primary" /> Meeting Log
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Every recorded meeting and contact — appointments, site visits, calls / texts, office visits and phone calls{summary ? ` — ${summary}` : ''}
          </Typography>
        </Box>
        <ExportOnly>
        <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!shown.length}>
          Export CSV
        </Button>
        </ExportOnly>
      </Stack>

      <Paper sx={{ p: 1.5, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} useFlexGap flexWrap="wrap">
          <DateRangeFilter value={range} onChange={setRange} />
          <TextField
            select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}
          >
            <MenuItem value="">All types</MenuItem>
            {Object.entries(types).map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
          </TextField>
          <TextField
            select size="small" label="Next action" value={action} onChange={(e) => setAction(e.target.value)} sx={{ minWidth: 200 }}
          >
            <MenuItem value="">Any next action</MenuItem>
            <MenuItem value={WITH_ACTION}>With a next action</MenuItem>
            <MenuItem value={NO_ACTION}>No next action</MenuItem>
            {actions.map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
          </TextField>
          <TextField
            size="small" placeholder="Search agency, customer, seller or report…" value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: { xs: 0, sm: 320 } }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
        </Stack>
      </Paper>

      {data?.capped && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          Only the newest {data.cap} of {data.total} records are listed and exported. Narrow the date range or pick a type to see the rest.
        </Alert>
      )}

      <TableContainer component={Paper} sx={{ overflowX: 'auto' }}>
        <Table size="small" stickyHeader sx={{ minWidth: 1100 }}>
          <TableHead>
            <TableRow>
              {['Date', 'Type', 'Agency', 'Sale', 'Attendees', 'Purpose', 'Result', 'Next Action', 'Actions'].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && <TableSkeleton cols={COLS} />}
            {!loading && error && (
              <TableRow><TableCell colSpan={COLS}><LoadError what="meeting records" error={error} onRetry={load} /></TableCell></TableRow>
            )}
            {!loading && !error && shown.length === 0 && (
              <TableRow><TableCell colSpan={COLS}>
                {filtered
                  ? <EmptyState title="No matching meeting records" message="Try clearing the search, the type or the next action, or widening the date range." />
                  : <EmptyState title="No meeting records in this period" message="Appointment meeting reports, completed site visits, calls / texts, office visits and phone calls linked to an agency appear here. Try a wider date range." />}
              </TableCell></TableRow>
            )}
            {!loading && !error && pg.pageRows.map((r) => {
              const open = opensOn(r);
              return (
                <TableRow key={r.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {showDay(r.day)}
                    {r.at && <Typography variant="caption" color="text.secondary" display="block">{showTime(r.at)}</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Chip size="small" color={TYPE_COLOR[r.type] ?? 'default'} variant="outlined" label={r.typeLabel} />
                    {r.ref && <Typography variant="caption" color="text.secondary" display="block">{r.ref}</Typography>}
                  </TableCell>
                  <TableCell sx={{ maxWidth: 180 }}>
                    {r.agencyId && r.agencyName
                      ? <Link component={RouterLink} to={`/agencies/${r.agencyId}`} underline="hover" fontWeight={600} className="notranslate" translate="no">{r.agencyName}</Link>
                      : <span className="notranslate" translate="no">{r.agencyName ?? (r.customerName ? '' : '—')}</span>}
                    {r.customerName && (
                      <Typography variant="caption" color="text.secondary" display="block" className="notranslate" translate="no">
                        {r.agencyName ? `Customer: ${r.customerName}` : r.customerName}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.sale.name
                      ? <Box className="notranslate" translate="no"><StaffName name={r.sale.name} userId={r.sale.userId} employeeId={r.sale.employeeId} /></Box>
                      : '—'}
                  </TableCell>
                  <TableCell sx={{ maxWidth: 160 }}>{r.attendees ?? '—'}</TableCell>
                  <TableCell sx={{ minWidth: 260, maxWidth: 340 }}>
                    {r.purpose ?? '—'}
                    {r.discussion && <WrittenReport text={r.discussion} query={search} />}
                  </TableCell>
                  <TableCell sx={{ minWidth: 200, maxWidth: 300 }}>
                    <WrittenReport text={r.result} query={search} empty="—" />
                    {r.interest && <Typography variant="caption" color="text.secondary" display="block">Interest: {r.interest}</Typography>}
                  </TableCell>
                  <TableCell sx={{ maxWidth: 200 }}>
                    {r.nextAction ? <Chip size="small" color="warning" variant="outlined" label={r.nextAction} sx={{ maxWidth: 200 }} /> : '—'}
                    {r.nextDate && <Typography variant="caption" color="text.secondary" display="block">{formatDate(r.nextDate)}</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {open && (
                      <Tooltip title="Open the activity: edit it, write its report, change its status">
                        <IconButton size="small" aria-label={`Open the activity of ${showDay(r.day)}`} onClick={open}><OpenInNewIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title="Reminder: a task for the seller, rung at its time">
                      <IconButton size="small" aria-label="Add a reminder" onClick={() => setReminding(r)}><AlarmAddIcon fontSize="small" /></IconButton>
                    </Tooltip>
                    {r.agencyId && (
                      <Tooltip title="The agency's last activities and history">
                        <IconButton size="small" aria-label={`History of ${r.agencyName ?? 'the agency'}`} onClick={() => setHistory({ agencyId: r.agencyId, agencyName: r.agencyName })}><HistoryIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </TableContainer>

      {reminding && (
        <AddTaskDialog
          open onClose={() => setReminding(null)} onCreated={() => toast.success('Reminder added.')}
          agencyId={reminding.agencyId ?? undefined}
          customerName={reminding.agencyId ? undefined : reminding.customerName ?? undefined}
          originLabel={reminding.agencyName ?? reminding.customerName ?? reminding.typeLabel}
          defaultTitle={reminderText(reminding).title} defaultDetails={reminderText(reminding).details}
          defaultAssignedToId={reminding.sale.employeeId ?? undefined}
        />
      )}

      <Drawer anchor="right" open={!!history} onClose={() => setHistory(null)} PaperProps={{ sx: { width: { xs: '100%', sm: 620 } } }}>
        {history?.agencyId && (
          <Box sx={{ p: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={800}>{history.agencyName ?? 'Agency'}</Typography>
                <Typography variant="caption" color="text.secondary">Last activities and history, newest first</Typography>
              </Box>
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Button size="small" component={RouterLink} to={`/agencies/${history.agencyId}`} endIcon={<OpenInNewIcon fontSize="small" />} sx={{ textTransform: 'none' }}>Open the agency</Button>
                <IconButton size="small" aria-label="Close" onClick={() => setHistory(null)}><CloseIcon /></IconButton>
              </Stack>
            </Stack>
            <AgencyTimeline agencyId={history.agencyId} />
          </Box>
        )}
      </Drawer>
    </Box>
  );
}
