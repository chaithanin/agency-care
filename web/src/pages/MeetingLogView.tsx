import { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Stack, Typography, TextField, Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, InputAdornment, TableContainer,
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
import { useRealtime } from '../realtime/realtime';
import DateRangeFilter, { presetRange, type DateRange } from '../components/DateRangeFilter';

interface MeetingLog {
  id: string; appointmentId: string; date: string; type: string; apptNo: string;
  agencyName: string | null; saleName: string | null;
  purpose: string | null; attendees: string | null; result: string | null; nextAction: string | null;
  interestScore: number | null; nextApptDate: string | null; remarks: string | null;
}

const typeLabel: Record<string, string> = {
  project_presentation: 'Project Presentation', training: 'Training', contract: 'Contract',
  marketing: 'Marketing', campaign: 'Campaign', follow_up: 'Follow-up', complaint: 'Complaint',
};
// CSV export only (on-screen dates use formatDate)
const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
const ddmmyy = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())}${p(d.getMonth() + 1)}${String(d.getFullYear()).slice(2)}`; };

export default function MeetingLogView() {
  const [rows, setRows] = useState<MeetingLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<DateRange>(presetRange('this_month'));
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pg = usePagination(rows, 'meeting-log');

  const load = () => {
    setLoading(true); setError(null);
    const params: Record<string, string> = { from: range.from, to: range.to };
    if (search.trim()) params.search = search.trim();
    api.get<MeetingLog[]>('/appointments/meeting-logs', { params })
      .then((r) => setRows(r.data ?? []))
      .catch((e) => { setRows([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [range.from, range.to, search]);
  // real-time: refetch when a meeting report is saved/edited from another device
  useRealtime(['appointments'], load);

  const exportCsv = () => {
    const head = ['Date', 'Type', 'Agency', 'Sale', 'Attendees', 'Purpose', 'Result', 'Next Action', 'Interest', 'Next Appt'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [
      fmtDate(r.date), typeLabel[r.type] ?? r.type, r.agencyName, r.saleName, r.attendees,
      r.purpose, r.result, r.nextAction, r.interestScore ?? '', fmtDate(r.nextApptDate),
    ].map(esc).join(','));
    const csv = '﻿' + [head.join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url; a.download = `MeetingLog-${ddmmyy()}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const summary = useMemo(() => ({
    total: rows.length,
    withNext: rows.filter((r) => r.nextAction && r.nextAction.trim()).length,
  }), [rows]);

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1} mb={1.5}>
        <Box>
          <Typography variant="h6" fontWeight={800} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <DescriptionIcon color="primary" /> Meeting Log
          </Typography>
          <Typography variant="caption" color="text.secondary">
            All meeting records — {summary.total} items · With Next Action {summary.withNext}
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
            size="small" placeholder="Search Agency…" value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 200 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
        </Stack>
      </Paper>

      <TableContainer component={Paper} sx={{ overflowX: 'auto' }}>
        <Table size="small" stickyHeader sx={{ minWidth: 900 }}>
          <TableHead>
            <TableRow>
              {['Date', 'Type', 'Agency', 'Sale', 'Attendees', 'Purpose', 'Result', 'Next Action', 'Interest'].map((h) => (
                <TableCell key={h} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && <TableSkeleton cols={9} />}
            {!loading && error && (
              <TableRow><TableCell colSpan={9}><LoadError what="meeting records" error={error} onRetry={load} /></TableCell></TableRow>
            )}
            {!loading && !error && rows.length === 0 && (
              <TableRow><TableCell colSpan={9}>
                {search.trim()
                  ? <EmptyState title="No matching meeting records" message="Try clearing the search or widening the date range." />
                  : <EmptyState title="No meeting records in this period" message="Meeting reports saved on appointments will appear here. Try a wider date range." />}
              </TableCell></TableRow>
            )}
            {!loading && !error && pg.pageRows.map((r) => (
              <TableRow key={r.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.date)}</TableCell>
                <TableCell><Chip size="small" label={typeLabel[r.type] ?? r.type} /></TableCell>
                <TableCell sx={{ maxWidth: 160 }}><span className="notranslate" translate="no">{r.agencyName ?? '—'}</span></TableCell>
                {/* The meeting-log payload carries the sale's name only, no id. */}
                <TableCell><Box className="notranslate" translate="no"><StaffName name={r.saleName} /></Box></TableCell>
                <TableCell sx={{ maxWidth: 140 }}>{r.attendees ?? '—'}</TableCell>
                <TableCell sx={{ maxWidth: 200 }}>{r.purpose ?? '—'}</TableCell>
                <TableCell sx={{ maxWidth: 220 }}>{r.result ?? '—'}</TableCell>
                <TableCell sx={{ maxWidth: 200 }}>{r.nextAction ? <Chip size="small" color="warning" variant="outlined" label={r.nextAction} sx={{ maxWidth: 200 }} /> : '—'}</TableCell>
                <TableCell align="center">{r.interestScore != null ? `${r.interestScore}/5` : '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <TablePager {...pg.pager} />
      </TableContainer>
    </Box>
  );
}
