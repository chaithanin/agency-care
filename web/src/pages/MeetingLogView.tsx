import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Paper, Stack, Typography, TextField, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, InputAdornment, TableContainer, MenuItem, Alert,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import DownloadIcon from '@mui/icons-material/Download';
import DescriptionIcon from '@mui/icons-material/Description';
import { api, errMsg } from '../api/client';
import { formatDate } from '../utils/format';
import { TableSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import StaffName from '../components/StaffName';
import WrittenReport from '../components/WrittenReport';
import { useDebounced } from '../hooks/useDebounced';
import { useRealtime } from '../realtime/realtime';
import DateRangeFilter, { presetRange, type DateRange } from '../components/DateRangeFilter';

/**
 * Meeting Log — every recorded meeting or contact in the period, from every place the team records
 * one (2026-11-18): appointment meeting reports, completed site visits and calls / texts, office
 * visits, and real phone calls linked to an agency by phone number. The server (appointment/meeting-log.service.ts) maps each source from its own fields; a
 * column a source has nothing for arrives null and is shown as a dash.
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

// The day is a calendar date already resolved to Bangkok on the server — read it as UTC so the
// browser's own zone cannot move it.
const showDay = (ymd: string, opts?: Intl.DateTimeFormatOptions) =>
  formatDate(`${ymd}T00:00:00.000Z`, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC', ...opts });
const showTime = (s?: string | null) =>
  s ? new Date(s).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : '';
const ddmmyy = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())}${p(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}`; };

export default function MeetingLogView() {
  const [data, setData] = useState<MeetingLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<DateRange>(presetRange('this_month'));
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rows = data?.rows ?? [];
  const types = data?.types ?? DEFAULT_TYPES;
  const pg = usePagination(rows, 'meeting-log');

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

  const exportCsv = () => {
    const head = ['Date', 'Time', 'Type', 'Ref', 'Agency', 'Customer', 'Sale', 'Attendees', 'Purpose', 'Discussion', 'Result', 'Next Action', 'Next Date', 'Interest'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [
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
    if (data.capped) {
      // A count taken from the rows on screen would be a share of a cut list, not a figure for the period.
      return `Showing the newest ${rows.length} of ${data.total} items — narrow the dates or the type to see the rest`;
    }
    return `${data.total} items · With Next Action ${data.withNextAction ?? 0}`;
  }, [data, rows.length]);

  const filtered = !!search.trim() || !!type;
  const COLS = 8;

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
        <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!rows.length}>
          Export CSV
        </Button>
      </Stack>

      <Paper sx={{ p: 1.5, mb: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <DateRangeFilter value={range} onChange={setRange} />
          <TextField
            select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 180 }}
          >
            <MenuItem value="">All types</MenuItem>
            {Object.entries(types).map(([k, label]) => <MenuItem key={k} value={k}>{label}</MenuItem>)}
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
        <Table size="small" stickyHeader sx={{ minWidth: 1000 }}>
          <TableHead>
            <TableRow>
              {['Date', 'Type', 'Agency', 'Sale', 'Attendees', 'Purpose', 'Result', 'Next Action'].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && <TableSkeleton cols={COLS} />}
            {!loading && error && (
              <TableRow><TableCell colSpan={COLS}><LoadError what="meeting records" error={error} onRetry={load} /></TableCell></TableRow>
            )}
            {!loading && !error && rows.length === 0 && (
              <TableRow><TableCell colSpan={COLS}>
                {filtered
                  ? <EmptyState title="No matching meeting records" message="Try clearing the search or the type, or widening the date range." />
                  : <EmptyState title="No meeting records in this period" message="Appointment meeting reports, completed site visits, calls / texts, office visits and phone calls linked to an agency appear here. Try a wider date range." />}
              </TableCell></TableRow>
            )}
            {!loading && !error && pg.pageRows.map((r) => (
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
                  <span className="notranslate" translate="no">{r.agencyName ?? (r.customerName ? '' : '—')}</span>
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
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </TableContainer>
    </Box>
  );
}
