import { useCallback, useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Stack, TextField, MenuItem, Button, Chip,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, CircularProgress, Alert,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import { api, errMsg } from '../api/client';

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

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' }) : '—');
const todayStr = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }); };

const RESULTS = ['success', 'follow_up', 'no_interest', 'cannot_contact', 'need_manager', 'agency_closed', 'customer_not_available', 'cancelled_by_agency'];

export default function VisitSummaryReportPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [kpi, setKpi] = useState<Kpi | null>(null);
  const [emps, setEmps] = useState<EmpOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(todayStr());
  const [employeeId, setEmployeeId] = useState('');
  const [result, setResult] = useState('');
  const [q, setQ] = useState('');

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

  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="h5" fontWeight={700} sx={{ mb: 2 }}>Visit Summary Report</Typography>

      {/* KPI widgets */}
      {kpi && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', md: 'repeat(6,1fr)' }, gap: 1, mb: 2 }}>
          <Kpi label="Today's Plan" value={kpi.todayPlan} />
          <Kpi label="Completed" value={kpi.completed} color="success.main" />
          <Kpi label="Pending Reports" value={kpi.pendingReports} color={kpi.pendingReports ? 'error.main' : 'text.primary'} />
          <Kpi label="No Plan Today" value={kpi.noPlanToday} color={kpi.noPlanToday ? 'warning.main' : 'text.primary'} />
          <Kpi label="Plans w/o Report" value={kpi.plansWithoutReport} color={kpi.plansWithoutReport ? 'warning.main' : 'text.primary'} />
          <Kpi label="Report Completion" value={`${kpi.reportCompletionPct}%`} color="primary.main" />
        </Box>
      )}

      {/* Filters */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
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
        <Box sx={{ flex: 1 }} />
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
      </Stack>

      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
      {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>}

      {!loading && (
        <>
          <Typography fontSize={13} color="text.secondary" sx={{ mb: 1 }}>{rows.length} visits</Typography>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  {['Date', 'Agency', 'Sales', 'Purpose', 'Conversation Summary', 'Result', 'Next Action', 'Follow-up'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.planId} hover>
                    <TableCell>{fmtDate(r.visitDate)}</TableCell>
                    <TableCell><Typography fontSize={12.5} fontWeight={600} noWrap>{r.agency}</Typography>{r.contact && <Typography fontSize={11} color="text.secondary">{r.contact}</Typography>}</TableCell>
                    <TableCell>{r.sales}</TableCell>
                    <TableCell><Typography fontSize={12} noWrap sx={{ maxWidth: 140 }}>{r.purpose ?? '—'}</Typography></TableCell>
                    <TableCell><Typography fontSize={12} sx={{ maxWidth: 260 }}>{r.conversationSummary ?? '—'}</Typography></TableCell>
                    <TableCell>{r.result ? <Chip size="small" label={r.result} color={r.result === 'success' ? 'success' : r.result === 'follow_up' ? 'warning' : 'default'} sx={{ height: 20, fontSize: 11 }} /> : '—'}</TableCell>
                    <TableCell><Typography fontSize={12}>{r.nextAction ?? '—'}</Typography></TableCell>
                    <TableCell><Typography fontSize={12} color={r.followUpDate ? 'text.primary' : 'text.disabled'}>{fmtDate(r.followUpDate)}</Typography></TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && <TableRow><TableCell colSpan={8}><Typography fontSize={13} color="text.disabled" sx={{ textAlign: 'center', py: 3 }}>No data matches the filters</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </Box>
  );
}

function Kpi({ label, value, color }: { label: string; value: number | string; color?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.25 }}>
      <Typography fontSize={11} color="text.secondary" noWrap>{label}</Typography>
      <Typography fontSize={22} fontWeight={700} sx={{ color: color ?? 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
    </Paper>
  );
}
