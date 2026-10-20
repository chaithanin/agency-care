import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Typography,
} from '@mui/material';
import EngineeringIcon from '@mui/icons-material/Engineering';
import AddIcon from '@mui/icons-material/Add';
import { errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import {
  construction, ConstructionHistory, ConstructionRound, ConstructionSchedule, FREQUENCIES, STATUS_META,
} from '../api/construction';
import { statusColor, statusLabel, type ChipColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton, TableSkeleton } from '../components/Skeletons';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';

// 'due' is not in utils/status.ts yet — a round due now needs someone's attention.
const roundColor = (s: string): ChipColor => (s === 'due' ? 'warning' : statusColor(s));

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
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    construction.schedules().then(setSchedules).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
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
      {loadError ? <LoadError what="construction schedules" error={loadError} onRetry={load} /> : loading ? (
        <Grid container spacing={2}>
          {[0, 1, 2].map((i) => <Grid item xs={12} sm={6} md={4} key={i}><CardSkeleton /></Grid>)}
        </Grid>
      ) : (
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
          {schedules.length === 0 && (
            <Grid item xs={12}>
              <Paper sx={{ borderRadius: 3 }}>
                <EmptyState title="No schedules yet"
                  message={isManager ? 'Create a schedule to start collecting construction progress updates.' : 'Construction schedules set up by a manager will appear here.'}
                  createLabel="New Schedule" onCreate={isManager ? () => setCreateOpen(true) : undefined} />
              </Paper>
            </Grid>
          )}
        </Grid>
      )}
      {createOpen && <CreateDialog onClose={() => setCreateOpen(false)} onDone={() => { setCreateOpen(false); load(); }} />}
    </Box>
  );
}

function ScheduleDetail({ schedule, isManager, onBack }: { schedule: ConstructionSchedule; isManager: boolean; onBack: () => void }) {
  /**
   * AC-05 - record an update with Google Drive links, and read the monthly history.
   *
   * The links go in `photos`, which the server already stored but the web wrapper never sent - so
   * until now there was no way to put a Drive link on a construction update from the product.
   *
   * One link per line is the shape people actually paste. They are checked on the server, which
   * answers with what is wrong with each bad one.
   */
  const [updateFor, setUpdateFor] = useState<ConstructionRound | null>(null);
  const [upContent, setUpContent] = useState('');
  const [upPct, setUpPct] = useState('');
  const [upLinks, setUpLinks] = useState('');
  const [upErr, setUpErr] = useState('');
  const [upSaving, setUpSaving] = useState(false);
  const [history, setHistory] = useState<ConstructionHistory | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyErr, setHistoryErr] = useState('');
  const [rounds, setRounds] = useState<ConstructionRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    setLoading(true); setLoadError('');
    construction.rounds(schedule.id).then((r) => setRounds(r.rounds)).catch((e) => setLoadError(errMsg(e))).finally(() => setLoading(false));
  }, [schedule.id]);

  /**
   * AC-05 - the monthly history, for this schedule's project.
   *
   * Only while the panel is open: it reads every round of every schedule for the project, which is
   * more than this screen needs on every view.
   */
  const loadHistory = useCallback(() => {
    if (!historyOpen) return;
    setHistoryErr('');
    construction.history(schedule.project)
      .then(setHistory)
      .catch((e) => { setHistory(null); setHistoryErr(errMsg(e)); });
  }, [historyOpen, schedule.project]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const openUpdate = (r: ConstructionRound) => {
    setUpdateFor(r); setUpContent(''); setUpPct(''); setUpLinks(''); setUpErr('');
  };

  const saveUpdate = async () => {
    if (!updateFor) return;
    if (!upContent.trim()) { setUpErr('Write what progress this update records'); return; }
    setUpSaving(true); setUpErr('');
    try {
      // One link per line. Blank lines are dropped here; anything else goes to the server, which
      // decides whether it is usable and says what is wrong with it if not.
      const photos = upLinks.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((url) => ({ url }));
      await construction.addItem(updateFor.id, {
        content: upContent.trim(),
        progressPct: upPct === '' ? undefined : Math.max(0, Math.min(100, Number(upPct) || 0)),
        photos,
      });
      setUpdateFor(null);
      load();
      loadHistory();
    } catch (e) {
      setUpErr(errMsg(e));
    } finally {
      setUpSaving(false);
    }
  };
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
      {loadError ? <LoadError what="rounds" error={loadError} onRetry={load} /> : (
        <Paper sx={{ borderRadius: 3, overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
              <TableCell>Due date</TableCell><TableCell>Status</TableCell><TableCell>Progress</TableCell>
              <TableCell>Late</TableCell><TableCell align="right">Actions</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {loading && <TableSkeleton cols={5} rows={4} />}
              {!loading && rounds.map((r) => {
                const meta = STATUS_META[r.status];
                const avgProgress = r.items.length ? Math.round(r.items.reduce((s, i) => s + i.progressPct, 0) / r.items.length) : 0;
                return (
                  <TableRow key={r.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.dueDate)}</TableCell>
                    <TableCell><Chip size="small" color={roundColor(r.status)} label={meta?.label ?? statusLabel(r.status)} /></TableCell>
                    <TableCell sx={{ minWidth: 120 }}>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <LinearProgress variant="determinate" value={avgProgress} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                        <Typography variant="caption">{avgProgress}%</Typography>
                      </Stack>
                    </TableCell>
                    <TableCell>{r.daysLate > 0 ? <Chip size="small" color="error" label={`${r.daysLate}d late`} /> : '—'}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        {/* AC-05 - record progress and Drive links. The API existed and had no
                            caller, so until now nothing in the product could add either. */}
                        {['upcoming', 'due', 'overdue', 'pending'].includes(r.status) && (
                          <Button size="small" onClick={() => openUpdate(r)}>Record update</Button>
                        )}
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
              {!loading && rounds.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} sx={{ p: 0 }}>
                    <EmptyState title="No rounds yet"
                      message={isManager ? 'Generate the next round to start collecting progress updates.' : 'Rounds for this schedule will appear here once generated.'}
                      createLabel="Next Round" onCreate={isManager ? () => act(() => construction.generateRound(schedule.id)) : undefined} />
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Paper>
      )}

      {/* AC-05 - the monthly photo history for this project. */}
      <Stack direction="row" spacing={1} sx={{ mt: 2, mb: 1 }} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button size="small" variant={historyOpen ? 'contained' : 'outlined'} onClick={() => setHistoryOpen((v) => !v)}>
          {historyOpen ? 'Hide photo history' : 'Photo history'}
        </Button>
        {historyOpen && history && (
          <Typography variant="caption" color="text.secondary">
            {history.totals.rounds} round(s) · {history.totals.updates} update(s) · {history.totals.links} link(s)
            {history.totals.unusableLinks > 0 ? ` · ${history.totals.unusableLinks} unusable` : ''}
          </Typography>
        )}
      </Stack>
      {historyOpen && historyErr && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setHistoryErr('')}>
          Could not load the photo history - {historyErr}
        </Alert>
      )}
      {historyOpen && history && history.months.length === 0 && (
        <EmptyState title="No updates yet" message="Construction updates recorded for this project will appear here, grouped by month." />
      )}
      {historyOpen && history && history.months.map((m) => (
        <Paper key={m.month} variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
          <Typography variant="subtitle2" fontWeight={800}>
            {/* Each record identifies its month, which is half the acceptance. */}
            {m.month === 'unknown' ? 'Month not recorded' : m.month}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {m.rounds.length} round(s) · {m.updates} update(s) · {m.links} link(s)
          </Typography>
          {m.rounds.map((r) => (
            <Box key={r.id} sx={{ mt: 1, pl: 1, borderLeft: '3px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" display="block">
                Due {formatDate(r.dueDate)} · {statusLabel(r.reviewStatus)}
                {r.progressPct != null ? ` · ${r.progressPct}%` : ''}
                {r.submittedAt ? ` · submitted ${formatDate(r.submittedAt)}` : ''}
              </Typography>
              {r.note && <Typography variant="caption" display="block">{r.note}</Typography>}
              {r.updates.length === 0 && (
                <Typography variant="caption" color="text.disabled" display="block">No update recorded for this round</Typography>
              )}
              {r.updates.map((u) => (
                <Box key={u.id} sx={{ mt: 0.5 }}>
                  <Typography variant="body2">{u.content} <Typography component="span" variant="caption" color="text.secondary">({u.progressPct}%)</Typography></Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.25 }}>
                    {u.links.map((l, i) => (l.usable ? (
                      <Chip key={i} size="small" variant="outlined" clickable component="a"
                        href={l.url} target="_blank" rel="noopener noreferrer"
                        label={l.name ?? (l.kind === 'drive_folder' ? 'Drive folder' : l.kind === 'drive_file' ? 'Drive file' : 'Link')} />
                    ) : (
                      /* AC-05 - a link that cannot be used is shown AS unusable, with the reason.
                         Rendering it like any other link is how somebody finds out months later. */
                      <Chip key={i} size="small" color="warning" variant="outlined"
                        label={`Unusable link: ${l.problem ?? 'cannot be opened'}`} />
                    )))}
                  </Stack>
                </Box>
              ))}
            </Box>
          ))}
        </Paper>
      ))}

      {/* AC-05 - record an update, with Drive links, one per line. */}
      <Dialog open={!!updateFor} onClose={upSaving ? undefined : () => setUpdateFor(null)} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 800 }}>Record a construction update</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            {upErr && <Alert severity="error" onClose={() => setUpErr('')}>{upErr}</Alert>}
            <TextField label="Progress recorded" value={upContent} onChange={(e) => setUpContent(e.target.value)}
              size="small" fullWidth multiline minRows={2} required />
            <TextField label="Progress %" value={upPct} onChange={(e) => setUpPct(e.target.value)}
              size="small" type="number" inputProps={{ min: 0, max: 100 }} sx={{ width: 140 }} />
            <TextField label="Google Drive links" value={upLinks} onChange={(e) => setUpLinks(e.target.value)}
              size="small" fullWidth multiline minRows={3}
              placeholder={'https://drive.google.com/drive/folders/...\nhttps://drive.google.com/file/d/.../view'}
              helperText="One per line. Open the file or folder in Drive and copy the link from the browser bar - a Drive address with no file or folder in it cannot be opened later." />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setUpdateFor(null)} disabled={upSaving}>Cancel</Button>
          <Button variant="contained" onClick={saveUpdate} disabled={upSaving}>{upSaving ? 'Saving...' : 'Save update'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

const EMPTY_SCHEDULE = { project: '', frequency: 'semi_monthly', deadlineTime: '17:00', firstDueDate: '', remindBeforeDays: 2, remindAfterDays: 1, note: '' };

function CreateDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ ...EMPTY_SCHEDULE });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = useUnsavedGuard(JSON.stringify(form) !== JSON.stringify(EMPTY_SCHEDULE));
  const save = async () => {
    if (form.remindBeforeDays < 0 || form.remindAfterDays < 0) { setErr('Reminder days cannot be negative'); return; }
    setBusy(true); setErr('');
    try { await construction.createSchedule(form); onDone(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>New Construction Schedule</DialogTitle>
      <DialogContent dividers>
        {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          <Grid item xs={12}><TextField fullWidth size="small" required label="Project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })} /></Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Frequency" value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
              {FREQUENCIES.map((f) => <MenuItem key={f.key} value={f.key}>{f.label}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="time" label="Deadline" InputLabelProps={{ shrink: true }} value={form.deadlineTime} onChange={(e) => setForm({ ...form, deadlineTime: e.target.value })} /></Grid>
          <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="date" label="First due date" required InputLabelProps={{ shrink: true }} value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} /></Grid>
          <Grid item xs={6} sm={6}><TextField fullWidth size="small" type="number" label="Remind before (days)" inputProps={{ min: 0 }} value={form.remindBeforeDays} onChange={(e) => setForm({ ...form, remindBeforeDays: Number(e.target.value) })} /></Grid>
          <Grid item xs={6} sm={6}><TextField fullWidth size="small" type="number" label="Remind after overdue (days)" inputProps={{ min: 0 }} value={form.remindAfterDays} onChange={(e) => setForm({ ...form, remindAfterDays: Number(e.target.value) })} /></Grid>
          <Grid item xs={12}><TextField fullWidth size="small" label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Grid>
        </Grid>
        <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
          The next round's date is generated from the frequency and can be edited afterwards — the 1st and 16th are not hard-coded.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" disabled={busy || !form.project.trim() || !form.firstDueDate} onClick={save}>Create</Button>
      </DialogActions>
    </Dialog>
  );
}
