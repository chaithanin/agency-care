import { useCallback, useEffect, useState } from 'react';
import {
  Box, Dialog, DialogTitle, DialogContent, DialogActions, Stack, Typography, Button,
  IconButton, Chip, Grid, Tabs, Tab, LinearProgress, Alert, Avatar, Divider, TextField,
  Table, TableHead, TableBody, TableRow, TableCell, Tooltip,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AddTaskIcon from '@mui/icons-material/AddTask';
import { api, errMsg } from '../api/client';
import { usePageState } from '../hooks/usePageState';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import CreateWorkflowDialog from './CreateWorkflowDialog';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import TaskQuickUpdate from './task/TaskQuickUpdate';

const initials = (n = '') => n.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
const fmt = (d?: string | null) => formatDate(d, { day: '2-digit', month: 'short' });

// Task priority wording is product copy ("Priority" / "Regular"), so the labels stay local;
// the colour comes from the shared priority domain.
const PRIORITY_LABEL: Record<string, string> = {
  urgent: 'Urgent', high: 'Priority', medium: 'Regular', follow_up: 'Follow up', low: 'Low',
};

function Kpi({ label, value, color }: { label: string; value: number; color?: string }) {
  return (
    <Grid item xs={4} sm={3}>
      <Paper2>
        <Typography variant="h6" fontWeight={800} color={color}>{value}</Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </Paper2>
    </Grid>
  );
}
const Paper2 = ({ children }: { children: any }) => (
  <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1, textAlign: 'center' }}>{children}</Box>
);

export default function SellerCard({ employeeId, onClose }: { employeeId: string | null; onClose: () => void }) {
  const [tab, setTab] = usePageState('sellerCard.tab', 0); // kept for Back and Forward (owner, 2026-12-26); back to the first tab when closed
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const [taskOpen, setTaskOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const photos = useStaffPhotos();

  const load = useCallback(() => {
    if (!employeeId) return;
    setErr('');
    const params: Record<string, string> = {};
    if (from) params.from = from;
    if (to) params.to = to;
    api.get(`/employees/${employeeId}/activity`, { params })
      .then((r) => setData(r.data)).catch((e) => setErr(errMsg(e)));
  }, [employeeId, from, to]);

  useEffect(() => {
    if (!employeeId) { setData(null); setTab(0); return; }
    load();
  }, [employeeId, load]);

  if (!employeeId) return null;
  const emp = data?.employee;
  const s = data?.summary;

  return (
    <>
      <Dialog open onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle sx={{ pb: 1 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
            <Stack direction="row" spacing={1.5} alignItems="center">
              {/* the login's photo, else the staff record's, as every other face (useStaffPhotos) */}
              <Avatar src={emp?.user?.photoUrl || photos.byEmployee[employeeId] || undefined} sx={{ width: 44, height: 44 }}>
                {initials(emp?.name)}
              </Avatar>
              <Box>
                <Typography fontWeight={700}>{emp?.name ?? 'Seller'}</Typography>
                <Stack direction="row" spacing={0.5} alignItems="center">
                  {emp?.code && <Typography variant="caption" color="text.secondary">{emp.code}</Typography>}
                  {emp?.position && <Chip size="small" label={emp.position} sx={{ height: 18, fontSize: 10 }} />}
                </Stack>
              </Box>
            </Stack>
            <Tooltip title="Close"><IconButton size="small" onClick={onClose} aria-label="Close"><CloseIcon /></IconButton></Tooltip>
          </Stack>
        </DialogTitle>

        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ px: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tab label="Overview" />
          <Tab label={`Visits (${data?.plans?.length ?? 0})`} />
          <Tab label={`Tasks (${data?.tasks?.length ?? 0})`} />
          <Tab label={`Agencies (${data?.agencies?.length ?? 0})`} />
        </Tabs>

        <DialogContent dividers sx={{ minHeight: 360 }}>
          {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
          {!data && !err && <LinearProgress />}

          {data && (
            <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
              <TextField size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }}
                onChange={(e) => setFrom(e.target.value)} sx={{ width: 150 }} />
              <TextField size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }}
                onChange={(e) => setTo(e.target.value)} sx={{ width: 150 }} />
              {(from || to) && <Chip size="small" label="Clear" onDelete={() => { setFrom(''); setTo(''); }} onClick={() => { setFrom(''); setTo(''); }} />}
            </Stack>
          )}

          {data && tab === 0 && (
            <Stack spacing={2}>
              {/* วันนี้ทำอะไร เมื่อวานทำอะไร แผนต่อไป — ตามที่สเปกขอ */}
              <Grid container spacing={1}>
                <Kpi label="Today" value={s.today} color="primary.main" />
                <Kpi label="Yesterday" value={s.yesterday} />
                <Kpi label="Upcoming plan" value={s.upcoming} color="info.main" />
                <Kpi label="Check-ins" value={s.checkins} color="success.main" />
              </Grid>
              <Divider><Typography variant="caption" color="text.secondary">In this period</Typography></Divider>
              <Grid container spacing={1}>
                <Kpi label="Visits planned" value={s.plansTotal} />
                <Kpi label="Visits done" value={s.plansDone} color="success.main" />
                <Kpi label="Tasks" value={s.tasksTotal} />
                <Kpi label="Tasks done" value={s.tasksDone} color="success.main" />
                <Kpi label="Overdue" value={s.tasksOverdue} color={s.tasksOverdue ? 'error.main' : undefined} />
                <Kpi label="Office visits" value={s.officeVisits} />
              </Grid>
            </Stack>
          )}

          {data && tab === 1 && (
            <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Type</TableCell><TableCell>Status</TableCell><TableCell>Check-in</TableCell></TableRow></TableHead>
              <TableBody>
                {(data.plans ?? []).slice(0, 60).map((p: any) => (
                  <TableRow key={p.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmt(p.planDate)}</TableCell>
                    <TableCell>{p.agency?.name ?? '—'}</TableCell>
                    <TableCell><Chip size="small" variant="outlined" label={p.actionType ?? '—'} /></TableCell>
                    <TableCell><Chip size="small" label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} /></TableCell>
                    <TableCell>
                      {p.checkin
                        ? <Chip size="small" color={p.checkin.withinRadius ? 'success' : 'warning'} label={`${p.checkin.distanceMeters ?? '?'} m`} />
                        : <Typography variant="caption" color="text.disabled">—</Typography>}
                    </TableCell>
                  </TableRow>
                ))}
                {!(data.plans ?? []).length && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>No visits in this period</TableCell></TableRow>}
              </TableBody>
            </Table>
            </Box>
          )}

          {data && tab === 2 && (
            <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Due</TableCell><TableCell>Task</TableCell><TableCell>Agency</TableCell><TableCell>Priority</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
              <TableBody>
                {(data.tasks ?? []).slice(0, 60).map((t: any) => (
                  <TableRow key={t.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmt(t.dueDate)}</TableCell>
                    <TableCell>{t.title}</TableCell>
                    <TableCell>{t.agency?.name ?? '—'}</TableCell>
                    <TableCell><Chip size="small" color={statusColor(t.priority, 'priority')} label={PRIORITY_LABEL[t.priority] ?? statusLabel(t.priority)} /></TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Chip size="small" label={statusLabel(t.status)} color={statusColor(t.status)} />
                        <TaskQuickUpdate taskId={t.id} title={t.title} onChanged={load} />
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
                {!(data.tasks ?? []).length && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>No tasks in this period</TableCell></TableRow>}
              </TableBody>
            </Table>
            </Box>
          )}

          {data && tab === 3 && (
            <Stack direction="row" spacing={0.7} flexWrap="wrap" useFlexGap>
              {(data.agencies ?? []).map((a: any) => <Chip key={a.id} size="small" label={`${a.code} — ${a.name}`} />)}
              {!(data.agencies ?? []).length && <Typography color="text.secondary">No agency assigned to this seller.</Typography>}
            </Stack>
          )}
        </DialogContent>

        <DialogActions sx={{ justifyContent: 'space-between' }}>
          <Button size="small" startIcon={<AddTaskIcon />} onClick={() => setTaskOpen(true)} disabled={!emp}>
            Assign Task / Workflow
          </Button>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      </Dialog>

      {taskOpen && emp && (
        <CreateWorkflowDialog
          entityType="employee" entityId={employeeId} entityName={emp.name}
          onClose={() => setTaskOpen(false)} onCreated={load}
        />
      )}
    </>
  );
}
