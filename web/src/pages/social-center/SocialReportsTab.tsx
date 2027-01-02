import { useCallback, useEffect, useState } from 'react';
import { Box, Button, CircularProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { api, errMsg } from '../../api/client';
import LoadError from '../../components/LoadError';
import { exportCsv } from '../../utils/csvExport';
import { usePageState } from '../../hooks/usePageState';
import { ExportOnly } from '../../auth/exportAccess';
import type { Dash } from './SocialDashboardTab';

/**
 * Social Center → Reports (2026-11-27, phase 4): the same counts as the dashboard, filtered by date,
 * platform, campaign, account, staff and status, by platform, campaign and person, with CSV export.
 * "Confirmed" (a person's word, personal accounts) and "Published" (Meta's answer, connected
 * accounts) are separate columns and never added into one figure here.
 */
const STATUSES = [['', 'Any'], ['ready', 'Ready for manual publishing'], ['in_progress', 'In progress'], ['confirmed', 'User-confirmed published'], ['published', 'Published (verified by Meta)'], ['failed', 'Failed'], ['cancelled', 'Cancelled']];

export default function SocialReportsTab() {
  const [f, setF] = usePageState('socialReports.filters', { from: '', to: '', platform: '', campaignId: '', accountId: '', staffId: '', status: '' });
  const [d, setD] = useState<Dash | null>(null);
  const [error, setError] = useState('');
  const [opts, setOpts] = useState<{ campaigns: { id: string; name: string }[]; accounts: { id: string; name: string }[]; staff: { id: string; name: string }[] }>({ campaigns: [], accounts: [], staff: [] });
  const load = useCallback(() => {
    setError('');
    api.get<Dash>('/social-center/dashboard', { params: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }).then((r) => setD(r.data)).catch((e) => setError(errMsg(e)));
  }, [f]);
  useEffect(load, [load]);
  useEffect(() => {
    Promise.all([api.get('/social-center/campaigns'), api.get('/social-center/accounts', { params: { status: '' } }), api.get('/social-center/staff')])
      .then(([c, a, s]) => setOpts({ campaigns: c.data.campaigns, accounts: a.data.accounts, staff: s.data.staff })).catch(() => undefined);
  }, []);

  const row = (label: string, r: { total: number; completed: number; pending: number; needsAttention: number; byStatus?: Record<string, number> }) => [label, r.total, r.byStatus?.confirmed ?? '', r.byStatus?.published ?? '', r.pending, r.needsAttention];
  const csv = () => d && exportCsv(['Group', 'Name', 'Tasks', 'Confirmed by a person', 'Published (Meta)', 'Pending', 'Needs attention'], [
    ...d.byPlatform.map((p) => ['Platform', ...row(p.platform, p)]),
    ...d.byCampaign.map((c) => ['Campaign', ...row(c.name, c)]),
    ...d.byStaff.map((s) => ['Staff', ...row(s.name, s)]),
  ], 'social-report');

  const table = (title: string, rows: { key: string; name: string; total: number; completed: number; pending: number; needsAttention: number; overdue?: number; byStatus?: Record<string, number> }[]) => (
    <Paper variant="outlined" sx={{ overflowX: 'auto', mb: 2 }}>
      <Table size="small">
        <TableHead><TableRow><TableCell>{title}</TableCell><TableCell align="right">Tasks</TableCell><TableCell align="right">Confirmed by a person</TableCell><TableCell align="right">Published (Meta)</TableCell><TableCell align="right">Pending</TableCell><TableCell align="right">Needs attention</TableCell></TableRow></TableHead>
        <TableBody>
          {!rows.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary">Nothing in this range.</Typography></TableCell></TableRow>}
          {rows.map((r) => (
            <TableRow key={r.key}>
              <TableCell>{r.name}</TableCell><TableCell align="right">{r.total}</TableCell>
              <TableCell align="right">{r.byStatus?.confirmed ?? 0}</TableCell><TableCell align="right">{r.byStatus?.published ?? 0}</TableCell>
              <TableCell align="right">{r.pending}{r.overdue ? ` (${r.overdue} overdue)` : ''}</TableCell><TableCell align="right">{r.needsAttention}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1} mb={2} flexWrap="wrap">
        <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        <TextField size="small" select label="Platform" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })} sx={{ minWidth: 130 }}><MenuItem value="">All</MenuItem><MenuItem value="facebook">Facebook</MenuItem><MenuItem value="instagram">Instagram</MenuItem></TextField>
        <TextField size="small" select label="Campaign" value={f.campaignId} onChange={(e) => setF({ ...f, campaignId: e.target.value })} sx={{ minWidth: 150 }}><MenuItem value="">All</MenuItem>{opts.campaigns.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}</TextField>
        <TextField size="small" select label="Account" value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })} sx={{ minWidth: 150 }}><MenuItem value="">All</MenuItem>{opts.accounts.map((a) => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}</TextField>
        <TextField size="small" select label="Staff" value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.target.value })} sx={{ minWidth: 140 }}><MenuItem value="">All</MenuItem>{opts.staff.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}</TextField>
        <TextField size="small" select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} sx={{ minWidth: 180 }}>{STATUSES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField>
        <ExportOnly><Button onClick={csv} disabled={!d}>Export CSV</Button></ExportOnly>
      </Stack>
      {error && <LoadError what="the report" error={error} onRetry={load} />}
      {!d && !error && <CircularProgress size={24} />}
      {d && (
        <>
          <Typography variant="caption" color="text.secondary" display="block" mb={1}>{d.from} to {d.to} (Bangkok) · {d.tasks.total} tasks</Typography>
          {table('Platform', d.byPlatform.map((p) => ({ key: p.platform, name: p.platform === 'instagram' ? 'Instagram' : 'Facebook', ...p })))}
          {table('Campaign', d.byCampaign.map((c) => ({ key: c.id, ...c })))}
          {table('Marketing staff', d.byStaff.map((s) => ({ key: s.id, ...s })))}
        </>
      )}
    </Box>
  );
}
