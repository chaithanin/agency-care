import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Typography,
} from '@mui/material';
import EngineeringIcon from '@mui/icons-material/Engineering';
import AddIcon from '@mui/icons-material/Add';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  construction, ConstructionRound, ConstructionSchedule, FREQUENCIES, STATUS_META,
} from '../api/construction';

/**
 * Construction Schedule Update (module 1). Admin sets a project's schedule; each
 * round shows a computed status — Upcoming / Due / Overdue derive from the due
 * date and deadline, never a stored column. A round can be submitted after the
 * deadline; the days-late figure is shown.
 */
export default function ConstructionPage() {
  const { user } = useAuth();
  const isManager = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');
  const [schedules, setSchedules] = useState<ConstructionSchedule[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ConstructionSchedule | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    construction.schedules().then(setSchedules).catch(() => setSchedules([])).finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  if (selected) return <ScheduleDetail schedule={selected} isManager={isManager} onBack={() => { setSelected(null); load(); }} />;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2}>
        <EngineeringIcon color="primary" />
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Construction Schedule</Typography>
        {isManager && <Button variant="contained" startIcon={<AddIcon />} sx={{ borderRadius: 999 }} onClick={() => setCreateOpen(true)}>New Schedule</Button>}
      </Stack>
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Grid container spacing={2}>
          {schedules.map((s) => (
            <Grid item xs={12} sm={6} md={4} key={s.id}>
              <Paper sx={{ p: 2, borderRadius: 3, cursor: 'pointer', opacity: s.isActive ? 1 : 0.6 }} onClick={() => setSelected(s)}>
                <Typography variant="subtitle1" fontWeight={800}>{s.project}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {FREQUENCIES.find((f) => f.key === s.frequency)?.label} · deadline {s.deadlineTime} · {s.rounds ?? 0} round(s)
                </Typography>
              </Paper>
            </Grid>
          ))}
          {schedules.length === 0 && <Grid item xs={12}><Paper sx={{ p: 6, textAlign: 'center', color: 'text.secondary', borderRadius: 3 }}>No schedules yet</Paper></Grid>}
        </Grid>
      )}
      {createOpen && <CreateDialog onClose={() => setCreateOpen(false)} onDone={() => { setCreateOpen(false); load(); }} />}
    </Box>
  );
}

function ScheduleDetail({ schedule, isManager, onBack }: { schedule: ConstructionSchedule; isManager: boolean; onBack: () => void }) {
  const [rounds, setRounds] = useState<ConstructionRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    construction.rounds(schedule.id).then((r) => setRounds(r.rounds)).catch(() => {}).finally(() => setLoading(false));
  }, [schedule.id]);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setErr('');
    try { await fn(); load(); } catch (e) { setErr(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Button onClick={onBack}>← Back</Button>
        <Typography variant="h6" fontWeight={800} sx={{ flex: 1 }}>{schedule.project}</Typography>
        {isManager && <Button variant="outlined" startIcon={<AddIcon />} onClick={() => act(() => construction.generateRound(schedule.id))}>Next Round</Button>}
      </Stack>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {loading ? <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Due date</TableCell><TableCell>Status</TableCell><TableCell>Progress</TableCell>
              <TableCell>Late</TableCell><TableCell align="right">Actions</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rounds.map((r) => {
                const meta = STATUS_META[r.status];
                const avgProgress = r.items.length ? Math.round(r.items.reduce((s, i) => s + i.progressPct, 0) / r.items.length) : 0;
                return (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{new Date(r.dueDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</TableCell>
                    <TableCell><Chip size="small" color={meta.color} label={meta.label} /></TableCell>
                    <TableCell sx={{ minWidth: 120 }}>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <LinearProgress variant="determinate" value={avgProgress} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                        <Typography variant="caption">{avgProgress}%</Typography>
                      </Stack>
                    </TableCell>
                    <TableCell>{r.daysLate > 0 ? <Chip size="small" color="error" label={`${r.daysLate}d late`} /> : '—'}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        {['upcoming', 'due', 'overdue'].includes(r.status) && (
                          <Button size="small" variant="contained" onClick={() => act(() => construction.submit(r.id))}>Submit</Button>
                        )}
                        {isManager && r.status === 'submitted' && (
                          <Button size="small" onClick={() => act(() => construction.review(r.id, 'under_review'))}>Start review</Button>
                        )}
                        {isManager && r.status === 'under_review' && (
                          <>
                            <Button size="small" color="success" onClick={() => act(() => construction.review(r.id, 'approved'))}>Approve</Button>
                            <Button size="small" color="warning" onClick={() => act(() => construction.review(r.id, 'pending', 'Sent back for changes'))}>Send back</Button>
                          </>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
              {rounds.length === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>No rounds</TableCell></TableRow>}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}

function CreateDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ project: '', frequency: 'semi_monthly', deadlineTime: '17:00', firstDueDate: '', remindBeforeDays: 2, remindAfterDays: 1, note: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr('');
    try { await construction.createSchedule(form); onDone(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New Construction Schedule</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12}><TextField fullWidth size="small" label="Project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Frequency" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
              {FREQUENCIES.map((f) => <MenuItem key={f.key} value={f.key}>{f.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="time" label="Deadline" InputLabelProps={{ shrink: true }} value={form.deadlineTime} onChange={(e) => setForm({ ...form, deadlineTime: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="date" label="First due date" InputLabelProps={{ shrink: true }} value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} /></Grid>
          <Grid item xs={6} sm={6}><TextField fullWidth size="small" type="number" label="Remind before (days)" value={form.remindBeforeDays} onChange={(e) => setForm({ ...form, remindBeforeDays: Number(e.target.value) })} /></Grid>
          <Grid item xs={6} sm={6}><TextField fullWidth size="small" type="number" label="Remind after overdue (days)" value={form.remindAfterDays} onChange={(e) => setForm({ ...form, remindAfterDays: Number(e.target.value) })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Grid>
        </Grid>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
          The next round's date is generated from the frequency and can be edited afterwards — the 1st and 16th are not hard-coded.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.project.trim() || !form.firstDueDate} onClick={save}>Create</Button>
      </DialogActions>
    </Dialog>
  );
}
