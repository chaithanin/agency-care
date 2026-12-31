import { useCallback, useEffect, useState } from 'react';
import {
  Autocomplete, Box, Button, Chip, IconButton, Link, Paper, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import MgmtNav from './MgmtNav';
import { BIG, STATUS, canManageRecords, dayText, meetingTypeMeta } from './mgmt';
import LoadError from '../../components/LoadError';
import { CardSkeleton } from '../../components/Skeletons';
import StaffName from '../../components/StaffName';
import Attachments from '../../components/Attachments';
import { toast } from '../../components/toast';
import { confirmAction } from '../../components/confirm';
import { useBackTo } from '../../hooks/useBackTo';
import MeetingFormDialog, { type EmpOption, type MeetingFormValue, useEmployeeOptions } from './MeetingFormDialog';
import { MeetingBriefing, TeamAgenda, type AgendaItem } from './MeetingAgenda';
import TaskQuickUpdate from '../../components/task/TaskQuickUpdate';

/**
 * One meeting (owner, 2026-11-30): agenda, minutes, attendees, files and action items.
 *
 * "Make it a task" creates a Management task through the EXISTING `POST /management/tasks` - the
 * same route, permission, checklist and notification as the Assign Task wizard - then stores the
 * new task's id on the action item (`POST /meetings/:id/action-items/:itemId/task`). The server
 * stores it once; an item that already has a task shows the link instead of the button.
 */

interface ActionItem {
  id: string; text: string;
  responsibleId: string | null; responsibleName: string | null; responsibleUserId: string | null;
  dueDate: string | null;
  taskId: string | null;
  task: { id: string; title: string; status: string } | null;
}
interface Meeting {
  id: string; type: string; title: string; meetingDate: string | null; startTime: string | null;
  agenda: string | null; minutes: string | null;
  attendeeIds: string[];
  attendees: { id: string; name: string | null; position: string | null; userId: string | null }[];
  actionItems: ActionItem[];
  agendaItems?: AgendaItem[];
  createdById: string | null; createdByName: string | null;
}

const empLabel = (e: EmpOption) => (e.code ? `${e.name} (${e.code})` : e.name);

export default function MeetingDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const backToMeetings = useBackTo('/management/meetings');
  const { user } = useAuth();
  const canManage = canManageRecords(user);
  const { options: employees } = useEmployeeOptions(canManage);
  const [m, setM] = useState<Meeting | null>(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(false);
  const [busyItem, setBusyItem] = useState('');
  const [showWeek, setShowWeek] = useState(false);

  const load = useCallback(() => {
    setLoadError('');
    api.get<Meeting>(`/meetings/${id}`).then((r) => setM(r.data)).catch((e) => setLoadError(errMsg(e)));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const save = async (v: MeetingFormValue) => {
    const { data } = await api.patch<Meeting>(`/meetings/${id}`, v);
    setM(data); setEditing(false); toast.success('Meeting saved');
  };

  const removeMeeting = async () => {
    if (!m) return;
    const ok = await confirmAction({
      title: `Delete "${m.title}"?`,
      message: 'It will be removed from the list for everyone. The deletion is recorded with your name. Tasks already made from its action items are not affected.',
      confirmLabel: 'Delete', destructive: true,
    });
    if (!ok) return;
    try { await api.delete(`/meetings/${id}`); toast.success('Meeting deleted'); nav('/management/meetings'); }
    catch (e) { toast.error(errMsg(e)); }
  };

  const removeItem = async (a: ActionItem) => {
    const ok = await confirmAction({
      title: 'Delete this action item?',
      message: a.taskId ? 'The task already made from it stays as it is.' : 'The deletion is recorded with your name.',
      confirmLabel: 'Delete', destructive: true,
    });
    if (!ok) return;
    try { const { data } = await api.delete<Meeting>(`/meetings/${id}/action-items/${a.id}`); setM(data); }
    catch (e) { toast.error(errMsg(e)); }
  };

  /** Create the task through the existing route, then remember it on the item - once. */
  const makeTask = async (a: ActionItem) => {
    if (!m || a.taskId || busyItem) return;
    if (!a.responsibleId) { toast.error('Choose who is responsible first'); return; }
    setBusyItem(a.id);
    try {
      const { data: task } = await api.post<{ id: string }>('/management/tasks', {
        category: 'general',
        title: a.text.slice(0, 200),
        assignedToId: a.responsibleId, // an EMPLOYEE id, which is what a task is assigned to
        dueDate: a.dueDate || undefined,
        priority: 'medium',
        description: `From the ${meetingTypeMeta(m.type).label.toLowerCase()} meeting "${m.title}" on ${dayText(m.meetingDate)}.`,
      });
      const { data } = await api.post<Meeting>(`/meetings/${id}/action-items/${a.id}/task`, { taskId: task.id });
      setM(data);
      toast.success('Task created');
    } catch (e) {
      toast.error(errMsg(e));
      load(); // show whatever is true now - e.g. somebody else linked it a moment ago
    } finally { setBusyItem(''); }
  };

  if (loadError) {
    return (
      <Box sx={{ p: { xs: 2, md: 3 } }}>
        <MgmtNav />
        <LoadError what="this meeting" error={loadError} onRetry={load} />
      </Box>
    );
  }
  if (!m) return <Box sx={{ p: { xs: 2, md: 3 } }}><MgmtNav /><CardSkeleton count={3} /></Box>;

  const t = meetingTypeMeta(m.type);
  // the week's plans and last week's figures: open on the weekly meeting and on any Monday meeting
  const isMondayMeeting = m.type === 'weekly' || (!!m.meetingDate && new Date(`${m.meetingDate}T00:00:00Z`).getUTCDay() === 1);
  const section = (title: string) => <Typography sx={{ fontSize: BIG.sub, fontWeight: 800, mb: 1 }}>{title}</Typography>;

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <MgmtNav />
      <Button component={RouterLink} to="/management/meetings" onClick={backToMeetings} startIcon={<ArrowBackRoundedIcon />}
        sx={{ textTransform: 'none', fontSize: 16, mb: 1 }}>All meetings</Button>

      <Paper sx={{ p: 3, borderRadius: 2, borderLeft: `10px solid ${t.color}`, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <Box sx={{ display: 'inline-block', px: 1.5, py: 0.4, borderRadius: 2, bgcolor: t.color, color: '#fff', alignSelf: 'flex-start' }}>
            <Typography sx={{ fontSize: 15, fontWeight: 800 }}>{t.label}</Typography>
          </Box>
          <Typography sx={{ fontSize: BIG.title, fontWeight: 800, flex: 1 }}>{m.title}</Typography>
          {canManage && (
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" startIcon={<EditRoundedIcon />} onClick={() => setEditing(true)}
                sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, minHeight: 44 }}>Edit</Button>
              <Button variant="outlined" color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={removeMeeting}
                sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, minHeight: 44 }}>Delete</Button>
            </Stack>
          )}
        </Stack>
        <Typography sx={{ fontSize: 18, mt: 1 }} color="text.secondary">
          {dayText(m.meetingDate)}{m.startTime ? ` at ${m.startTime}` : ''}
          {m.createdByName ? ` · recorded by ${m.createdByName}` : ''}
        </Typography>
      </Paper>

      <Stack spacing={2}>
        <Paper sx={{ p: 3, borderRadius: 2 }}>
          {section(`People on this meeting (${m.attendees.length})`)}
          <Typography color="text.secondary" sx={{ fontSize: 15, mb: 1 }}>
            Each person added to a meeting still to come is rung and gets a task for it on their list and calendar.
          </Typography>
          {m.attendees.length === 0 ? (
            <Typography sx={{ fontSize: 17 }} color="text.disabled">No attendees recorded</Typography>
          ) : (
            <Stack direction="row" spacing={1.5} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
              {m.attendees.map((a) => (
                <StaffName key={a.id} name={a.name ?? 'Former staff member'} employeeId={a.id} inline size={28} />
              ))}
            </Stack>
          )}
        </Paper>

        <Paper sx={{ p: 3, borderRadius: 2 }}>
          {section('Agenda')}
          <Typography sx={{ fontSize: BIG.body, whiteSpace: 'pre-wrap' }} color={m.agenda ? 'text.primary' : 'text.disabled'}>
            {m.agenda || 'No agenda written'}
          </Typography>
        </Paper>

        <TeamAgenda<Meeting> meetingId={m.id} items={m.agendaItems ?? []} onChanged={setM} />

        {isMondayMeeting || showWeek ? (
          <MeetingBriefing meetingId={m.id} />
        ) : (
          <Button variant="outlined" onClick={() => setShowWeek(true)} sx={{ alignSelf: 'flex-start', textTransform: 'none', fontSize: 16 }}>
            Show this week's agency plans and last week's figures
          </Button>
        )}

        <Paper sx={{ p: 3, borderRadius: 2 }}>
          {section('Minutes')}
          <Typography sx={{ fontSize: BIG.body, whiteSpace: 'pre-wrap' }} color={m.minutes ? 'text.primary' : 'text.disabled'}>
            {m.minutes || 'No minutes written yet'}
          </Typography>
        </Paper>

        <Paper sx={{ p: 3, borderRadius: 2 }}>
          {section(`Action items (${m.actionItems.length})`)}
          <Stack spacing={1.5}>
            {m.actionItems.length === 0 && (
              <Typography sx={{ fontSize: 17 }} color="text.disabled">No action items yet</Typography>
            )}
            {m.actionItems.map((a) => (
              <ActionItemRow
                key={a.id} item={a} canManage={canManage} employees={employees}
                busy={busyItem === a.id}
                onMakeTask={() => makeTask(a)}
                onDelete={() => removeItem(a)}
                onSaved={setM}
                onReload={load}
                meetingId={m.id}
              />
            ))}
            {canManage && <NewActionItem meetingId={m.id} employees={employees} onAdded={setM} />}
          </Stack>
        </Paper>

        <Paper sx={{ p: 3, borderRadius: 2 }}>
          <Attachments entity="meeting" id={m.id} readOnly={!canManage} label="Files" />
        </Paper>
      </Stack>

      {editing && (
        <MeetingFormDialog
          initial={{
            type: m.type, title: m.title, meetingDate: m.meetingDate ?? '', startTime: m.startTime ?? '',
            attendeeIds: m.attendeeIds, agenda: m.agenda ?? '', minutes: m.minutes ?? '',
          }}
          employees={employees}
          onClose={() => setEditing(false)}
          onSave={save}
        />
      )}
    </Box>
  );
}

function ActionItemRow({ item: a, canManage, employees, busy, onMakeTask, onDelete, onSaved, onReload, meetingId }: {
  item: ActionItem; canManage: boolean; employees: EmpOption[]; busy: boolean;
  onMakeTask: () => void; onDelete: () => void; onSaved: (m: Meeting) => void; meetingId: string;
  /** After the task's Update box changed it: the meeting reloads, with the task's new status. */
  onReload: () => void;
}) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(a.text);
  const [responsibleId, setResponsibleId] = useState(a.responsibleId ?? '');
  const [dueDate, setDueDate] = useState(a.dueDate ?? '');
  const [saving, setSaving] = useState(false);
  const status = a.task ? (STATUS[a.task.status] ?? STATUS.pending) : null;

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.patch<Meeting>(`/meetings/${meetingId}/action-items/${a.id}`, {
        text, responsibleId: responsibleId || null, dueDate: dueDate || null,
      });
      onSaved(data); setEdit(false);
    } catch (e) { toast.error(errMsg(e)); } finally { setSaving(false); }
  };

  if (edit) {
    return (
      <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
        <ActionFields text={text} setText={setText} responsibleId={responsibleId} setResponsibleId={setResponsibleId}
          dueDate={dueDate} setDueDate={setDueDate} employees={employees} />
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          <Button variant="contained" onClick={save} disabled={saving || !text.trim()} sx={{ textTransform: 'none', fontWeight: 700 }}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button onClick={() => setEdit(false)} disabled={saving} sx={{ textTransform: 'none' }}>Cancel</Button>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: BIG.body, fontWeight: 700, whiteSpace: 'pre-wrap' }}>{a.text}</Typography>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
            {a.responsibleId
              ? <StaffName name={a.responsibleName ?? 'Former staff member'} employeeId={a.responsibleId} inline size={22} />
              : <Typography sx={{ fontSize: 16 }} color="text.disabled">No one responsible yet</Typography>}
            <Typography sx={{ fontSize: 16 }} color="text.secondary">
              · {a.dueDate ? `Due ${dayText(a.dueDate)}` : 'No due date'}
            </Typography>
          </Stack>
        </Box>

        {a.taskId ? (
          <Stack direction="row" spacing={1} alignItems="center">
            {status && <Chip label={status.label} sx={{ bgcolor: status.bg, color: status.color, fontWeight: 700 }} />}
            <TaskQuickUpdate taskId={a.taskId} title={a.text} onChanged={onReload} />
            <Link component={RouterLink} to={`/management/tasks/${a.taskId}`} sx={{ fontSize: 17, fontWeight: 700 }}>
              Open task
            </Link>
          </Stack>
        ) : canManage ? (
          <Tooltip title={a.responsibleId ? '' : 'Choose who is responsible first'}>
            <span>
              <Button variant="contained" onClick={onMakeTask} disabled={busy || !a.responsibleId}
                sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700, minHeight: 44 }}>
                {busy ? 'Creating…' : 'Make it a task'}
              </Button>
            </span>
          </Tooltip>
        ) : (
          <Typography sx={{ fontSize: 16 }} color="text.disabled">Not a task yet</Typography>
        )}

        {canManage && (
          <Stack direction="row">
            <Tooltip title="Edit">
              <IconButton aria-label="Edit action item" onClick={() => setEdit(true)}><EditRoundedIcon /></IconButton>
            </Tooltip>
            <Tooltip title="Delete">
              <IconButton aria-label="Delete action item" color="error" onClick={onDelete}><DeleteOutlineRoundedIcon /></IconButton>
            </Tooltip>
          </Stack>
        )}
      </Stack>
    </Box>
  );
}

function ActionFields({ text, setText, responsibleId, setResponsibleId, dueDate, setDueDate, employees }: {
  text: string; setText: (v: string) => void;
  responsibleId: string; setResponsibleId: (v: string) => void;
  dueDate: string; setDueDate: (v: string) => void;
  employees: EmpOption[];
}) {
  const chosen = employees.find((e) => e.id === responsibleId) ?? null;
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
      <TextField label="What needs to be done" value={text} onChange={(e) => setText(e.target.value)}
        sx={{ flex: 2 }} inputProps={{ maxLength: 1000 }} />
      <Autocomplete
        options={employees} value={chosen}
        onChange={(_, e) => setResponsibleId(e?.id ?? '')}
        getOptionLabel={empLabel} isOptionEqualToValue={(x, y) => x.id === y.id}
        sx={{ flex: 1, minWidth: 220 }}
        renderInput={(params) => <TextField {...params} label="Responsible (optional)" />}
      />
      <TextField type="date" label="Due date (optional)" value={dueDate} onChange={(e) => setDueDate(e.target.value)}
        InputLabelProps={{ shrink: true }} />
    </Stack>
  );
}

function NewActionItem({ meetingId, employees, onAdded }: {
  meetingId: string; employees: EmpOption[]; onAdded: (m: Meeting) => void;
}) {
  const [text, setText] = useState('');
  const [responsibleId, setResponsibleId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const { data } = await api.post<Meeting>(`/meetings/${meetingId}/action-items`, {
        text, responsibleId: responsibleId || null, dueDate: dueDate || null,
      });
      onAdded(data);
      setText(''); setResponsibleId(''); setDueDate('');
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      <Typography sx={{ fontSize: 17, fontWeight: 700, mb: 1 }}>Add an action item</Typography>
      <ActionFields text={text} setText={setText} responsibleId={responsibleId} setResponsibleId={setResponsibleId}
        dueDate={dueDate} setDueDate={setDueDate} employees={employees} />
      <Button variant="contained" onClick={add} disabled={busy || !text.trim()}
        sx={{ mt: 1.5, textTransform: 'none', fontSize: 16, fontWeight: 700, minHeight: 44 }}>
        {busy ? 'Adding…' : 'Add action item'}
      </Button>
    </Box>
  );
}
