import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material';
import AssignmentIndRoundedIcon from '@mui/icons-material/AssignmentIndRounded';
import AssignmentTurnedInRoundedIcon from '@mui/icons-material/AssignmentTurnedInRounded';
import EventRoundedIcon from '@mui/icons-material/EventRounded';
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import { api, errMsg } from '../../api/client';
import { usePagination } from '../../hooks/usePagination';
import { staffPhotoFor, useStaffPhotos } from '../../hooks/useStaffPhotos';
import { useT } from '../../i18n';
import { useRealtime } from '../../realtime/realtime';
import { formatDate, formatDateTime } from '../../utils/format';
import { statusColor, statusLabel } from '../../utils/status';
import { taskTypeLabel } from '../../utils/taskTypes';
import EmptyState from '../EmptyState';
import LoadError from '../LoadError';
import { initialsOf } from '../PersonChip';
import { ListSkeleton } from '../Skeletons';
import StaffName from '../StaffName';
import TablePager from '../TablePager';
import { toast } from '../toast';
import TaskQuickUpdate from '../task/TaskQuickUpdate';

/**
 * The Assigned by me tab of My Day & Tasks (owner, 2027-01-01: "another category - the tasks I added
 * for other people. I can choose all or one by one, I can see which people I assigned, and what status
 * each one is at, so I can control from here whether they follow it or not").
 *
 *   the chips   All, and one per person I gave work to (their face, open / late / done); tap several
 *   the list    each task: who it is for, its status, due day, days late, when THEY last did something
 *               on it, and their completion report; Open, Remind, Update (status, report, a note with
 *               @name) and Due day where I may move it
 *
 * Which tasks count is the server's (api/src/task/task-assigned-by-me.rules.ts): every task I made for
 * somebody else, not the system's and not the ones only I am on. The tiles above the tabs count the
 * same tasks: TasksPage sends them `assignedParams(...)`, the same parameters this list is read with.
 */

export type AssignedStatus = '' | 'open' | 'pending' | 'in_progress' | 'late' | 'done' | 'cancelled' | 'all';

export const ASSIGNED_STATUS_OPTIONS: { v: AssignedStatus; label: string }[] = [
  { v: '', label: 'Open and done' },
  { v: 'open', label: 'Open' },
  { v: 'pending', label: 'Pending' },
  { v: 'in_progress', label: 'In progress' },
  { v: 'late', label: 'Late' },
  { v: 'done', label: 'Done' },
  { v: 'cancelled', label: 'Cancelled' },
  { v: 'all', label: 'All, with cancelled' },
];

/** What a tile above the tabs picks on this tab. */
export const ASSIGNED_OF_TILE: Record<string, AssignedStatus> = { pending: 'pending', in_progress: 'in_progress', done: 'done', overdue: 'late' };

export interface AssignedChoice { from: string; to: string; people: string[] }

/**
 * The parameters of this view: the list reads `/tasks/assigned-by-me` with them (and its status), and
 * the tiles read `/tasks/summary` with them - one object, so both count the same tasks.
 */
export function assignedParams(q: AssignedChoice): Record<string, string> {
  const p: Record<string, string> = { createdBy: 'me' };
  if (q.from) p.from = q.from;
  if (q.to) p.to = q.to;
  if (q.people.length) p.people = q.people.join(',');
  return p;
}

interface Person { employeeId: string; name: string; photoUrl: string | null; open: number; late: number; done: number; cancelled: number }
interface OnTask { employeeId: string; name: string; photoUrl: string | null }
interface AssignedTask {
  id: string; title: string; description?: string | null; status: string; priority?: string | null; tag?: string | null;
  dueDate: string | null; dueTime?: string | null; daysLate: number; createdAt: string; doneAt?: string | null; reason?: string | null;
  agency?: { id: string; name: string } | null; customerName?: string | null;
  people: OnTask[]; withMe: boolean;
  lastUpdate: { at: string; what: 'wrote' | 'changed'; employeeId: string | null; name: string | null } | null;
  lastReminderAt: string | null;
  completion: { text: string; byName?: string | null; at?: string | null } | null;
  workReport: string | null;
  managedIn?: string | null; teamRequest?: boolean; canMoveDue: boolean; canRemind: boolean;
}
interface Answer {
  people: Person[]; chosen: string[];
  totals: { open: number; late: number; done: number; cancelled: number; total: number };
  found: number; limit: number; complete: boolean; tasks: AssignedTask[];
}

/** 40px and more: the chips and buttons are pressed with a thumb (owner's phone layout rule). */
const TAP = { minHeight: 40 } as const;

export default function AssignedByMe({ choice, status, onChoice, onStatus, onChanged }: {
  choice: AssignedChoice;
  status: AssignedStatus;
  onChoice: (c: AssignedChoice) => void;
  onStatus: (s: AssignedStatus) => void;
  /** After a reminder, an update or a new due day: the page's tiles count again. */
  onChanged?: () => void;
}) {
  const { t } = useT();
  const photos = useStaffPhotos();
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const params = { ...assignedParams(choice), ...(status ? { status } : {}) };
  const key = JSON.stringify(params);
  // the newest answer wins: a slow answer to an older choice must not replace it
  const asked = useRef(0);
  const load = useCallback(async () => {
    const n = ++asked.current;
    setLoading(true); setError('');
    try {
      const r = await api.get<Answer>('/tasks/assigned-by-me', { params: JSON.parse(key) as Record<string, string> });
      if (n === asked.current) setData(r.data);
    } catch (e) {
      if (n === asked.current) setError(errMsg(e));
    } finally {
      if (n === asked.current) setLoading(false);
    }
  }, [key]);
  useEffect(() => { void load(); }, [load]);
  useRealtime('tasks', () => { void load(); });
  const changed = () => { void load(); onChanged?.(); };

  const rows = data?.tasks ?? [];
  const pg = usePagination(rows, 'tasks.assigned');
  const picked = new Set(choice.people);
  const toggle = (id: string) => {
    const next = picked.has(id) ? choice.people.filter((x) => x !== id) : [...choice.people, id];
    onChoice({ ...choice, people: next });
  };
  // chosen before, and nobody of that name has a task in these dates now
  const missing = choice.people.filter((id) => !data?.people.some((p) => p.employeeId === id));
  const everyone = data?.people ?? [];
  const hasChoice = !!(choice.from || choice.to || choice.people.length || status);

  // ─── Remind and Due day: small forms, plain state (they are not places to come Back to) ───
  const [remindFor, setRemindFor] = useState<AssignedTask | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const sendReminder = async () => {
    if (!remindFor || busy) return;
    setBusy(true);
    try {
      // the nudge every task page sends: written into the task's chat and rung on their screen
      await api.post(`/management/tasks/${encodeURIComponent(remindFor.id)}/remind`, { note: note.trim() || undefined });
      toast.success('Reminder sent');
      setRemindFor(null); setNote('');
      changed();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };
  const [dueFor, setDueFor] = useState<AssignedTask | null>(null);
  const [dueDay, setDueDay] = useState('');
  const saveDue = async () => {
    if (!dueFor || !dueDay || busy) return;
    setBusy(true);
    try {
      // the Tasks page's own edit: who may move it, and a Management task's day is a manager's (task-edit.rules.ts)
      await api.patch(`/tasks/${encodeURIComponent(dueFor.id)}`, { dueDate: dueDay });
      toast.success('Due day changed');
      setDueFor(null);
      changed();
    } catch (e) { toast.error(errMsg(e)); }
    finally { setBusy(false); }
  };

  // Waiting and Waiting for approval come from the Management flow and have no tk.* label (as on the Tasks tab)
  const statusText = (s: string) => (s === 'submitted' ? 'Waiting for approval' : s === 'waiting' ? 'Waiting' : ['pending', 'in_progress', 'done', 'overdue', 'cancelled'].includes(s) ? t(`tk.${s}`) : statusLabel(s));

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
          <TextField size="small" type="date" label={t('pl.dateFrom')} value={choice.from} InputLabelProps={{ shrink: true }}
            onChange={(e) => onChoice({ ...choice, from: e.target.value })} />
          <TextField size="small" type="date" label={t('pl.dateTo')} value={choice.to} InputLabelProps={{ shrink: true }}
            onChange={(e) => onChoice({ ...choice, to: e.target.value })} />
          <TextField select size="small" label="Status" value={status} onChange={(e) => onStatus(e.target.value as AssignedStatus)} sx={{ minWidth: 180 }}>
            {ASSIGNED_STATUS_OPTIONS.map((o) => <MenuItem key={o.v || 'default'} value={o.v}>{o.label}</MenuItem>)}
          </TextField>
          {hasChoice && (
            <Button sx={TAP} onClick={() => { onChoice({ from: '', to: '', people: [] }); onStatus(''); }}>{t('task.clearFilters')}</Button>
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
          Every task you gave to somebody else: + Add Task, Management assignments and agency requests. The dates are due days.
        </Typography>
      </Paper>

      {/* All, and one chip per person: tap several. On a phone the row scrolls sideways instead of growing tall. */}
      {everyone.length > 0 && (
        <Box role="group" aria-label="People you gave tasks to"
          sx={{ display: 'flex', gap: 1, mb: 1.5, pb: 0.5, flexWrap: { xs: 'nowrap', sm: 'wrap' }, overflowX: { xs: 'auto', sm: 'visible' } }}>
          <Chip label={`All · ${everyone.length} ${everyone.length === 1 ? 'person' : 'people'}`} onClick={() => onChoice({ ...choice, people: [] })}
            aria-pressed={!choice.people.length} color={!choice.people.length ? 'primary' : 'default'}
            variant={!choice.people.length ? 'filled' : 'outlined'} sx={{ ...TAP, flexShrink: 0, fontWeight: 700 }} />
          {everyone.map((p) => {
            const on = picked.has(p.employeeId);
            return (
              <Chip key={p.employeeId} onClick={() => toggle(p.employeeId)} aria-pressed={on}
                aria-label={`${p.name}: ${p.open} open, ${p.late} late, ${p.done} done`}
                color={on ? 'primary' : p.late ? 'error' : 'default'} variant={on ? 'filled' : 'outlined'}
                avatar={<Avatar alt="" src={p.photoUrl || staffPhotoFor(photos, { employeeId: p.employeeId, name: p.name }) || undefined}>{initialsOf(p.name)}</Avatar>}
                label={(
                  <span>
                    <b>{p.name}</b> · {p.open} open{p.late > 0 ? ` · ${p.late} late` : ''} · {p.done} done
                  </span>
                )}
                sx={{ ...TAP, height: 'auto', flexShrink: 0, '& .MuiChip-label': { whiteSpace: 'nowrap', py: 0.75 } }} />
            );
          })}
        </Box>
      )}
      {data && missing.length > 0 && (
        <Alert severity="info" sx={{ mb: 1.5 }}
          action={<Button color="inherit" size="small" sx={TAP} onClick={() => onChoice({ ...choice, people: choice.people.filter((id) => !missing.includes(id)) })}>Remove</Button>}>
          {missing.length === 1 ? 'A person you chose has' : `${missing.length} people you chose have`} no task from you in these dates.
        </Alert>
      )}

      {error && <LoadError what="the tasks you gave" error={error} onRetry={() => void load()} />}
      {!error && loading && !data && <Paper><ListSkeleton rows={4} /></Paper>}
      {!error && data && rows.length === 0 && (
        <Paper>
          {everyone.length === 0 && !choice.from && !choice.to ? (
            <EmptyState icon={<AssignmentIndRoundedIcon />} title="You have not given anyone a task yet"
              message="A task you add for somebody else - with + Add Task, in Management, or as an agency request - appears here with where it stands." />
          ) : (
            <EmptyState title="No task matches" message="Try another person, status or dates.">
              {hasChoice && <Button sx={TAP} onClick={() => { onChoice({ from: '', to: '', people: [] }); onStatus(''); }}>{t('task.clearFilters')}</Button>}
            </EmptyState>
          )}
        </Paper>
      )}
      {data && data.found > rows.length && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} role="status">
          Showing the first {rows.length} of {data.found}, late first - choose a person or dates to see the rest.
        </Typography>
      )}
      {data && !data.complete && (
        <Alert severity="warning" sx={{ mb: 1 }}>Only your newest tasks are counted. Choose dates to count all of them.</Alert>
      )}

      <Stack spacing={1.5}>
        {!error && pg.pageRows.map((tk) => {
          const open = tk.status !== 'done' && tk.status !== 'cancelled';
          return (
            <Paper key={tk.id} variant="outlined" sx={{ p: 1.5, opacity: tk.status === 'cancelled' ? 0.7 : 1 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Link component={RouterLink} to={`/management/tasks/${tk.id}`} underline="hover" color="inherit" fontWeight={700}
                  sx={{ overflowWrap: 'anywhere' }}>
                  {tk.title}
                </Link>
                <Chip size="small" label={statusText(tk.status)} color={statusColor(tk.status)} variant="outlined" />
                {tk.daysLate > 0 && (
                  <Chip size="small" color="error" label={`${tk.daysLate} day${tk.daysLate === 1 ? '' : 's'} late`} sx={{ fontWeight: 700 }} />
                )}
                {tk.teamRequest && <Chip size="small" label="Agency request" color="secondary" variant="outlined" />}
                {tk.tag && <Chip size="small" label={taskTypeLabel(tk.tag)} variant="outlined" color="info" />}
              </Stack>

              <Stack direction="row" spacing={2} rowGap={0.75} mt={1} flexWrap="wrap" useFlexGap alignItems="center">
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="caption" color="text.secondary">For</Typography>
                  {tk.people.map((p) => (
                    <StaffName key={p.employeeId} name={p.name} employeeId={p.employeeId} photoUrl={p.photoUrl} size={22} variant="body2" />
                  ))}
                  {tk.withMe && <Typography variant="caption" color="text.secondary">and you</Typography>}
                </Stack>
                <Typography variant="body2" color={tk.daysLate > 0 ? 'error' : 'text.secondary'}>
                  Due {tk.dueDate ? formatDate(tk.dueDate) : 'no day set'}{tk.dueTime ? ` ${tk.dueTime}` : ''}
                </Typography>
                {tk.agency && <Typography variant="body2" color="text.secondary">🏪 {tk.agency.name}</Typography>}
                {tk.customerName && <Typography variant="body2" color="text.secondary">👤 {tk.customerName}</Typography>}
              </Stack>

              <Stack direction="row" spacing={2} rowGap={0.5} mt={0.75} flexWrap="wrap" useFlexGap>
                {tk.lastUpdate ? (
                  <Typography variant="caption" color="text.secondary">
                    Their last update: {formatDateTime(tk.lastUpdate.at)} ({tk.lastUpdate.what === 'wrote' ? 'wrote in the chat' : 'changed the task'}
                    {tk.people.length > 1 && tk.lastUpdate.name ? <>, <StaffName inline variant="caption" size={16} name={tk.lastUpdate.name} employeeId={tk.lastUpdate.employeeId} /></> : null})
                  </Typography>
                ) : (
                  <Typography variant="caption" color={open ? 'warning.main' : 'text.secondary'}>No update from them yet</Typography>
                )}
                {tk.lastReminderAt && <Typography variant="caption" color="text.secondary">Last reminder {formatDateTime(tk.lastReminderAt)}</Typography>}
                {tk.doneAt && tk.status === 'done' && <Typography variant="caption" color="text.secondary">Done {formatDateTime(tk.doneAt)}</Typography>}
              </Stack>

              {(tk.completion || tk.workReport) && (
                <Box sx={{ mt: 1, p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover', borderLeft: '4px solid', borderLeftColor: 'success.main' }}>
                  <Stack direction="row" spacing={0.75} alignItems="center" mb={0.5}>
                    <AssignmentTurnedInRoundedIcon color="success" sx={{ fontSize: 18 }} />
                    <Typography variant="body2" fontWeight={700}>{tk.completion ? 'Completion report' : 'Report'}</Typography>
                  </Stack>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{tk.completion?.text ?? tk.workReport}</Typography>
                  {tk.completion && (tk.completion.byName || tk.completion.at) && (
                    <Typography variant="caption" color="text.secondary">
                      {tk.completion.byName ? `By ${tk.completion.byName}` : ''}{tk.completion.byName && tk.completion.at ? ' · ' : ''}{tk.completion.at ? formatDateTime(tk.completion.at) : ''}
                    </Typography>
                  )}
                </Box>
              )}
              {tk.status === 'cancelled' && tk.reason && (
                <Typography variant="caption" sx={{ color: 'error.main', display: 'block', mt: 0.75 }}>Cancelled: {tk.reason}</Typography>
              )}

              <Stack direction="row" spacing={1} rowGap={1} mt={1.25} flexWrap="wrap" useFlexGap
                sx={{ '& .MuiButton-root': { minHeight: 40 } }}>
                <Button size="small" variant="outlined" component={RouterLink} to={`/management/tasks/${tk.id}`} startIcon={<OpenInNewRoundedIcon />}>
                  Open
                </Button>
                <Button size="small" variant="outlined" color="warning" startIcon={<NotificationsActiveRoundedIcon />}
                  disabled={!tk.canRemind} title={tk.canRemind ? 'Ring them and write the reminder in the task chat' : 'This task is closed'}
                  onClick={() => { setNote(''); setRemindFor(tk); }}>
                  Remind
                </Button>
                {/* the same Update box as every task list: status, a report, a note with @name */}
                <TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={changed} />
                {tk.canMoveDue && (
                  <Button size="small" variant="outlined" startIcon={<EventRoundedIcon />}
                    onClick={() => { setDueDay(tk.dueDate ?? ''); setDueFor(tk); }}>
                    Due day
                  </Button>
                )}
              </Stack>
            </Paper>
          );
        })}
        {!error && rows.length > 0 && <TablePager {...pg.pager} />}
      </Stack>

      <Dialog open={!!remindFor} onClose={() => (busy ? undefined : setRemindFor(null))} fullWidth maxWidth="xs">
        <DialogTitle>Remind about this task</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" mb={1.5} sx={{ overflowWrap: 'anywhere' }}>{remindFor?.title}</Typography>
          <TextField autoFocus fullWidth multiline minRows={2} label="A note (optional)" placeholder="Please update this task."
            value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 4000 }} />
          <Typography variant="caption" color="text.secondary" component="div" mt={1}>
            It rings the people on the task and is kept in the task&apos;s chat.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button sx={TAP} onClick={() => setRemindFor(null)} disabled={busy}>{t('common.cancel')}</Button>
          <Button sx={TAP} variant="contained" color="warning" onClick={() => void sendReminder()} disabled={busy}>Send reminder</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!dueFor} onClose={() => (busy ? undefined : setDueFor(null))} fullWidth maxWidth="xs">
        <DialogTitle>Change the due day</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" mb={1.5} sx={{ overflowWrap: 'anywhere' }}>{dueFor?.title}</Typography>
          <TextField autoFocus fullWidth type="date" label={t('tk.due')} value={dueDay} InputLabelProps={{ shrink: true }}
            onChange={(e) => setDueDay(e.target.value)} />
          <Typography variant="caption" color="text.secondary" component="div" mt={1}>
            The people on it are told the new day. A late task starts again from it.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button sx={TAP} onClick={() => setDueFor(null)} disabled={busy}>{t('common.cancel')}</Button>
          <Button sx={TAP} variant="contained" onClick={() => void saveDue()} disabled={busy || !dueDay || dueDay === dueFor?.dueDate}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
