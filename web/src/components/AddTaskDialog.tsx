import { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Avatar, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import { api, errMsg } from '../api/client';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import { TASK_TYPES } from '../utils/taskTypes';
import StaffGroupPicker from './StaffGroupPicker';
import { TaskVisibilityField, type TaskVisibility } from './task/TaskVisibility';
import { followUpWhenWhy } from '../utils/followUpWhen';

/**
 * Raise a follow-up task from the record you are looking at (FR10).
 *
 * FR10 asks for "Add task from Leads, Deposits, Onboarding, Activities and Management" with the
 * originating record preserved. Management already had its own wizard; a task raised from a lead or
 * a deposit kept only the customer's name as free text, so it could not be listed on that record or
 * opened from it. This is the small shared dialog the other screens use, and the origin it carries
 * is what makes the task link back.
 *
 * The due date is asked for, not optional-by-accident: the calendar merges tasks by due date, so a
 * task without one appears in the task list and nowhere else - which is FR10's acceptance
 * ("appears once in the assignee's schedule, activity plan and calendar") quietly unmet. The field
 * can still be cleared, and the dialog says what that means rather than refusing.
 */
export interface TaskOriginProps {
  customerLeadId?: string;
  depositId?: string;
  onboardingId?: string;
  /**
   * A deal, which does NOT travel in the body of `POST /tasks`.
   *
   * `task-origin.rules.ts` accepts only lead, deposit and onboarding from a client, because a body
   * that could name a deal could attach a task to somebody else's. So a task raised from a deal
   * goes to the deal's own route instead, which checks access first and then sets the link. The
   * dialog looks the same either way; only the address changes.
   */
  dealId?: string;
  /**
   * An agency the task is about (CRM 360°, 2026-11-26: "assign a task on the agency"). `POST /tasks`
   * already accepts it; the task then shows on the agency and opens from it.
   */
  agencyId?: string;
  /** A customer with no lead record yet — kept as the task's customer name. */
  customerName?: string;
  /** What the dialog says it is attaching the task to, e.g. the lead's name. */
  originLabel?: string;
}

interface Props extends TaskOriginProps {
  open: boolean;
  onClose: () => void;
  /** What the server answered: the task made (`id`, `title`; none for a repeating one), and
   *  `filesMissing`: files of the messages that could not be put on the task (Unified Inbox). */
  onCreated?: (made?: { id?: string; title?: string; filesMissing?: number }) => void;
  /** Pre-filled title, e.g. "Follow up: Khun Somchai". */
  defaultTitle?: string;
  /** Pre-filled details, e.g. the message the task is made from. */
  defaultDetails?: string;
  /**
   * The route that makes the task, when it is not `POST /tasks` - a message's own route
   * (2026-12-07). It checks that the person may read the message and links the two, so the lead is
   * not sent: the server takes it from the message. One task per message, so it cannot repeat.
   */
  postTo?: string;
  /** The messages the task is made from, when the route takes several (Unified Inbox, 2026-12-08). */
  messageIds?: string[];
  /** A line above the form, e.g. "From 3 messages. Their 2 files go with the task." */
  note?: string;
  /**
   * The EMPLOYEE to pre-select as the assignee, e.g. the seller who looks after the agency
   * (owner, 2026-11-30: "assign a task to the seller or manager to contact this agency").
   * `Task.assignedToId` is an employee id, not a user id. Applied only when that employee is in
   * the picker's list (a resigned seller is not), so the field never shows an id it cannot name;
   * the person can still change it, or clear it to keep the task themselves.
   */
  defaultAssignedToId?: string;
  /** The day (yyyy-mm-dd) and time (hh:mm) to start with: the search agent's Edit opens its task here. */
  defaultDueDate?: string;
  defaultDueTime?: string;
}

interface EmpOption { id: string; name: string; code: string }
interface AgencyOption { id: string; code?: string; name?: string | null }

const PRIORITIES: [string, string][] = [['urgent', 'Urgent'], ['high', 'High'], ['medium', 'Regular'], ['low', 'Low']];
const initials = (name?: string | null) =>
  (name ?? '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

/**
 * Owner, 2026-12-05: "add option to add task under agency name ... also add option to assign few
 * people in the same task and see their face", and "mark as recurring". So the dialog asks:
 *   - what it is about: an agency (fixed when opened from one, picked otherwise), or nothing - a
 *     general task
 *   - who: several people, with their faces; the first is responsible, the others work with them.
 *     Nobody chosen keeps the task for yourself, as before
 *   - when, and whether it repeats (every day or every week, until a date) - one task per day it
 *     falls on, each on the calendar of everybody on it
 *   - who can see it (owner, 2026-12-08): all managers, or only you and the manager above you
 */
export default function AddTaskDialog({
  open, onClose, onCreated, defaultTitle, defaultDetails, defaultAssignedToId, defaultDueDate, defaultDueTime, originLabel, postTo, messageIds, note,
  customerLeadId, depositId, onboardingId, dealId, agencyId, customerName,
}: Props) {
  const photos = useStaffPhotos();
  const [title, setTitle] = useState(defaultTitle ?? '');
  const [details, setDetails] = useState(defaultDetails ?? '');
  const [tag, setTag] = useState('');
  const [people, setPeople] = useState<EmpOption[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [priority, setPriority] = useState('medium');
  const [repeat, setRepeat] = useState<'' | 'daily' | 'weekly'>('');
  const [until, setUntil] = useState('');
  const [visibility, setVisibility] = useState<TaskVisibility>('managers');
  const [agency, setAgency] = useState<AgencyOption | null>(null);
  const [agencies, setAgencies] = useState<AgencyOption[] | null>(null);
  const [employees, setEmployees] = useState<EmpOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // the agency is asked for only when the task is not already attached to a record
  const canRepeat = !dealId && !postTo;
  const askAgency = !agencyId && !dealId && !customerLeadId && !depositId && !onboardingId;

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle ?? '');
    setDetails(defaultDetails ?? ''); setTag(''); setRepeat(''); setUntil(''); setAgency(null); setDueTime(defaultDueTime ?? ''); setVisibility('managers');
    if (defaultDueDate) setDueDate(defaultDueDate);
    setError('');
    // a caller with no preset keeps the people picked last time (the profile's own dialog)
    if (defaultAssignedToId) setPeople([]);
    // the picker endpoint, open to any signed-in user - not the admin-only roster
    api.get<EmpOption[]>('/employees/options')
      .then((r) => {
        const list = r.data ?? [];
        setEmployees(list);
        const pre = defaultAssignedToId ? list.find((e) => e.id === defaultAssignedToId) : undefined;
        if (pre) setPeople([pre]);
      })
      .catch((e) => setError(errMsg(e)));
  }, [open, defaultTitle, defaultDetails, defaultAssignedToId, defaultDueDate, defaultDueTime]);

  useEffect(() => {
    if (open && askAgency && agencies === null) {
      // scoped to the agencies this person may see, like every other agency picker
      api.get<{ items: AgencyOption[] }>('/agencies/picker').then((r) => setAgencies(r.data?.items ?? [])).catch(() => setAgencies([]));
    }
  }, [open, askAgency, agencies]);

  const repeatWhy = repeat && (!dueDate ? 'Choose the first day' : !until ? 'Choose until when it repeats' : until < dueDate ? 'The last day is before the first' : '');
  // A task for a deal or a customer is a follow-up: it needs its day and time, from now on, Bangkok
  // time (owner, 2026-12-09, 53.jpg). The server refuses the same (task-due.rules.ts).
  const needsWhen = !!(dealId || customerLeadId);
  const whenWhy = needsWhen ? followUpWhenWhy(dueDate, dueTime) : '';

  const submit = async () => {
    if (!title.trim() || repeatWhy || whenWhy) return;
    setSaving(true); setError('');
    try {
      const [lead, ...others] = people;
      // The deal route fills in the lead, the agency and the customer name from the deal itself,
      // so they are not sent twice and cannot disagree with it.
      const made = await api.post(postTo ?? (dealId ? `/deals/${dealId}/tasks` : '/tasks'), {
        title: title.trim(),
        dueDate: dueDate || undefined,
        priority,
        ...(messageIds ? { messageIds } : {}),
        assignedToId: lead?.id || undefined,
        // The comment, the type and the people go to both routes: the deal route passes them on to
        // the same task service (owner, 2026-12-06: comment, type of task, several staff on one task).
        description: details.trim() || undefined,
        // the time goes to both routes: a deal's task rings at its time like any other
        ...(dueTime ? { dueTime } : {}),
        tag: tag || undefined,
        visibility,
        ...(others.length ? { assigneeIds: people.map((p) => p.id) } : {}),
        ...(dealId ? {} : {
          ...(postTo ? {} : { customerLeadId, depositId, onboardingId, customerName }),
          agencyId: agencyId ?? agency?.id ?? undefined,
          ...(repeat ? { isRecurring: true, recurringFreq: repeat, recurringUntil: until } : {}),
        }),
      });
      onCreated?.(made.data);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add task{originLabel ? ` — ${originLabel}` : ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {note && <Typography variant="body2" color="text.secondary">{note}</Typography>}
          <TextField label="Task" value={title} onChange={(e) => setTitle(e.target.value)} fullWidth autoFocus />
          <TextField select label="Type of task" value={tag} onChange={(e) => setTag(e.target.value)} fullWidth
            helperText="What kind of work it is - the task list and reports can be filtered by it">
            <MenuItem value="">Not set</MenuItem>
            {TASK_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
          </TextField>
          <TextField label="Comment / details" value={details} onChange={(e) => setDetails(e.target.value)} fullWidth multiline minRows={3}
            placeholder="What needs doing, anything the people on it should know" inputProps={{ maxLength: 4000 }} />
          {askAgency && (
            <Autocomplete options={agencies ?? []} loading={agencies === null} value={agency} onChange={(_, v) => setAgency(v)}
              getOptionLabel={(o) => `${o.name ?? o.code ?? ''}${o.code && o.name ? ` (${o.code})` : ''}`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              renderInput={(params) => <TextField {...params} label="Agency (optional)" helperText="Leave empty for a general task. With an agency, it shows on the Agency Matrix" />} />
          )}
          <Autocomplete multiple limitTags={8} options={employees} value={people} onChange={(_, v) => setPeople(v)}
            getOptionLabel={(o) => `${o.name} (${o.code})`} isOptionEqualToValue={(a, b) => a.id === b.id}
            renderOption={(props, o) => (
              <li {...props} key={o.id}>
                <Avatar src={photos.byEmployee[o.id]} sx={{ width: 32, height: 32, mr: 1.25, fontSize: 13 }}>{initials(o.name)}</Avatar>
                {o.name} <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{o.code}</Typography>
              </li>
            )}
            renderTags={(list, getTagProps) => list.map((o, i) => (
              <Chip {...getTagProps({ index: i })} key={o.id} label={i === 0 ? `${o.name} · responsible` : o.name}
                color={i === 0 ? 'primary' : 'default'}
                avatar={<Avatar src={photos.byEmployee[o.id]}>{initials(o.name)}</Avatar>} />
            ))}
            renderInput={(params) => (
              <TextField {...params} label="Assign to"
                helperText={people.length ? (people.length > 1 ? `${people.length} people. The first is responsible; everybody sees it in their calendar` : ' ') : 'Leave empty to keep it yourself. Add several people to share it'} />
            )} />
          <StaffGroupPicker knownIds={employees.map((e) => e.id)} chosenIds={people.map((p) => p.id)}
            onAdd={(ids) => setPeople(ids.map((id) => employees.find((e) => e.id === id)).filter((e): e is EmpOption => !!e))} />
          {/* on a phone the date takes a line of its own: side by side it was squeezed out of sight */}
          <Stack direction="row" useFlexGap spacing={2} sx={{ flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
            <TextField type="date" label={repeat ? 'First day' : 'Due date'} value={dueDate} onChange={(e) => setDueDate(e.target.value)}
              fullWidth InputLabelProps={{ shrink: true }} required={needsWhen} error={needsWhen && !!dueDate && !!whenWhy}
              helperText={needsWhen ? (whenWhy || 'The follow-up date') : dueDate ? ' ' : 'Without a due date this task appears in the task list only, not on a schedule or calendar'} />
            <TextField type="time" label="Time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} required={needsWhen}
              InputLabelProps={{ shrink: true }} sx={{ minWidth: 130, flex: { xs: 1, sm: 'none' } }}
              helperText={dueTime ? 'Rings everybody on it' : needsWhen ? 'Required' : 'Optional'} />
            <TextField select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)} sx={{ minWidth: 150, flex: { xs: 1, sm: 'none' } }}>
              {PRIORITIES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
            </TextField>
          </Stack>
          {canRepeat && (
            <Stack direction="row" spacing={2} alignItems="flex-start">
              <ToggleButtonGroup size="small" exclusive value={repeat} onChange={(_, v) => setRepeat((v ?? '') as '' | 'daily' | 'weekly')}>
                <ToggleButton value="">Once</ToggleButton>
                <ToggleButton value="daily">Every day</ToggleButton>
                <ToggleButton value="weekly">Every week</ToggleButton>
              </ToggleButtonGroup>
              {repeat && (
                <TextField type="date" size="small" label="Until" value={until} onChange={(e) => setUntil(e.target.value)}
                  InputLabelProps={{ shrink: true }} error={!!repeatWhy} helperText={repeatWhy || 'One task for each day'} />
              )}
            </Stack>
          )}
          <TaskVisibilityField value={visibility} onChange={setVisibility} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !title.trim() || !!repeatWhy || !!whenWhy}>
          {saving ? 'Saving…' : 'Add task'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
