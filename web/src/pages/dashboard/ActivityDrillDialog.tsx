import { ReactNode, useEffect, useMemo, useState } from 'react';
import {
  Avatar, Box, Chip, Dialog, DialogContent, DialogTitle, IconButton, InputAdornment, LinearProgress, MenuItem, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import { Close, OpenInNew, Search } from '@mui/icons-material';
import { Link, useNavigate } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import { formatDate, formatDateTime } from '../../utils/format';

export type ActivityMetric = 'checkin' | 'call' | 'office' | 'plan_all' | 'plan_visited' | 'plan_unable' | 'plan_visit' | 'plan_call' | 'plan_today';
export interface ActivityRow {
  key: string; source: 'plan' | 'checkin' | 'call' | 'office'; id: string; link: string; typeLabel: string; when: string;
  seller: { id: string; name: string; photoUrl: string | null } | null; agency: { id: string | null; name: string; code: string } | null;
  customer: string; planText: string; reportText: string; status: string; completed: boolean;
  origin: { kind: 'self' | 'other' | 'auto' | 'unknown'; by: string };
}
export interface ActivityDrillConfig {
  title: string;
  metric: ActivityMetric;
  /** Restrict to one salesperson (Employee id). */
  employeeId?: string;
  /** Default date range (YYYY-MM-DD). Empty = the metric's own default (today / this week). */
  from?: string;
  to?: string;
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const OriginChip = ({ o }: { o: ActivityRow['origin'] }) => {
  if (o.kind === 'self') return <Chip size="small" variant="outlined" label="By seller" sx={{ height: 18, fontSize: 10 }} />;
  if (o.kind === 'auto') return <Chip size="small" color="info" variant="outlined" label="Automatic" sx={{ height: 18, fontSize: 10 }} />;
  if (o.kind === 'other') return <Tooltip title={o.by ? `Created by ${o.by}` : ''}><Chip size="small" color="warning" variant="outlined" label={`Assigned by ${o.by || 'someone else'}`} sx={{ height: 18, fontSize: 10 }} /></Tooltip>;
  return <Tooltip title="This plan was created through a path that does not record the creator"><Chip size="small" variant="outlined" label="Origin not recorded" sx={{ height: 18, fontSize: 10, color: 'text.disabled' }} /></Tooltip>;
};

/**
 * Shared Dashboard drill-down: one list of keyed-in activity/plan records behind any number, with seller avatar,
 * keyword search, from/to date range, seller filter and click-through to the record itself.
 */
export default function ActivityDrillDialog({ config, onClose, team, seller, sellers, titleExtra }: {
  config: ActivityDrillConfig | null; onClose: () => void; team?: string; seller?: string;
  sellers: { id: string; name: string }[]; titleExtra?: ReactNode;
}) {
  const nav = useNavigate();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [emp, setEmp] = useState('');
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (config) { setFrom(config.from ?? ''); setTo(config.to ?? ''); setQ(''); setEmp(config.employeeId ?? ''); } }, [config]);
  useEffect(() => {
    if (!config) return;
    let alive = true;
    setLoading(true);
    const p = new URLSearchParams({ metric: config.metric });
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (team) p.set('team', team);
    if (seller) p.set('seller', seller);
    if (emp) p.set('employeeId', emp);
    api.get<ActivityRow[]>(`/dashboard/activities?${p}`).then((r) => alive && setRows(r.data ?? []))
      .catch((e) => { if (alive) { setRows([]); toast.error(errMsg(e)); } }).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [config, from, to, emp, team, seller]);

  const shown = useMemo(() => {
    const w = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!w.length) return rows;
    return rows.filter((r) => { const h = [r.seller?.name, r.agency?.name, r.agency?.code, r.customer, r.typeLabel, r.planText, r.reportText, r.status, r.origin.by].join(' ').toLowerCase(); return w.every((x) => h.includes(x)); });
  }, [rows, q]);

  return (
    <Dialog open={!!config} onClose={onClose} maxWidth="xl" fullWidth>
      <DialogTitle>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography fontWeight={700}>{config?.title} ({shown.length}{shown.length !== rows.length ? ` / ${rows.length}` : ''}){titleExtra}</Typography>
          <Tooltip title="Close"><IconButton onClick={onClose} aria-label="Close"><Close /></IconButton></Tooltip>
        </Stack>
        <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
          <TextField size="small" select label="Seller" value={emp} onChange={(e) => setEmp(e.target.value)} sx={{ width: 190 }}>
            <MenuItem value=""><em>All sellers</em></MenuItem>
            {sellers.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>
          <TextField size="small" placeholder="Search seller, agency, customer, plan, report…" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 220 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
        </Stack>
        <Typography variant="caption" color="text.disabled">Leave the dates empty for this tile&apos;s own period (today, or this week for plan tiles). Click a row to open the record.</Typography>
      </DialogTitle>
      <DialogContent dividers sx={{ overflowX: 'auto' }}>
        {loading && <LinearProgress sx={{ mb: 1 }} />}
        <Table size="small" stickyHeader>
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
            <TableCell>Seller</TableCell><TableCell>Type</TableCell><TableCell>Agency</TableCell><TableCell>Customer</TableCell><TableCell>Date</TableCell>
            <TableCell>Status</TableCell><TableCell>Plan</TableCell><TableCell>Keyed report</TableCell><TableCell>Origin</TableCell><TableCell />
          </TableRow></TableHead>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.key} hover sx={{ cursor: 'pointer', verticalAlign: 'top' }} onClick={() => nav(r.link)}>
                <TableCell>
                  {r.seller ? (
                    <Box component={Link} to={`/employees/${r.seller.id}/file`} onClick={(e) => e.stopPropagation()} sx={{ color: 'inherit', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Avatar src={r.seller.photoUrl || undefined} sx={{ width: 26, height: 26, fontSize: 10, bgcolor: 'primary.main' }}>{initials(r.seller.name)}</Avatar>
                        <Typography variant="caption">{r.seller.name}</Typography>
                      </Stack>
                    </Box>
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell><Typography variant="caption" fontWeight={600}>{r.typeLabel}</Typography></TableCell>
                <TableCell>
                  {r.agency?.id
                    ? <Tooltip title={r.agency.code}><Typography variant="caption" component={Link} to={`/agencies/${r.agency.id}`} onClick={(e) => e.stopPropagation()} sx={{ color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>{r.agency.name}</Typography></Tooltip>
                    : <Typography variant="caption">{r.agency?.name || '—'}</Typography>}
                </TableCell>
                <TableCell><Typography variant="caption">{r.customer || '—'}</Typography></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography variant="caption">{r.source === 'plan' ? formatDate(r.when) : formatDateTime(r.when)}</Typography></TableCell>
                <TableCell><Chip size="small" color={r.completed ? 'success' : 'default'} variant="outlined" label={r.status} sx={{ height: 20, fontSize: 11 }} /></TableCell>
                <TableCell><Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', maxWidth: 220 }}>{r.planText || '—'}</Typography></TableCell>
                <TableCell>
                  {r.reportText
                    ? <Tooltip title={<Box sx={{ whiteSpace: 'pre-wrap' }}>{r.reportText}</Box>}><Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', maxWidth: 260 }}>{r.reportText}</Typography></Tooltip>
                    : <Typography variant="caption" color="text.disabled">{r.completed ? 'No report text' : '—'}</Typography>}
                </TableCell>
                <TableCell><OriginChip o={r.origin} /></TableCell>
                <TableCell><OpenInNew fontSize="small" color="action" /></TableCell>
              </TableRow>
            ))}
            {!loading && shown.length === 0 && <TableRow><TableCell colSpan={10} align="center" sx={{ color: 'text.secondary', py: 3 }}>No records</TableCell></TableRow>}
          </TableBody>
        </Table>
        {rows.length >= 500 && <Typography variant="caption" color="error.main">Showing the first 500 records — narrow the date range or pick a seller.</Typography>}
      </DialogContent>
    </Dialog>
  );
}
