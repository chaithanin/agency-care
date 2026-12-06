import { useEffect, useState } from 'react';
import {
  Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField,
} from '@mui/material';
import { api, errMsg } from '../../api/client';
import { toast } from '../../components/toast';
import PendingAttachments from '../../components/PendingAttachments';
import StaffGroupPicker from '../../components/StaffGroupPicker';
import { BIG, MEETING_TYPES, bangkokToday } from './mgmt';

/** An employee as the pickers need one. These are EMPLOYEE ids - what a task is assigned to. */
export interface EmpOption { id: string; name: string; code?: string | null }

/**
 * The roster for the attendee and responsible-person pickers. `/employees/options` is open to any
 * signed-in account (names and codes only), so the Agency Support Manager / Businessman who may
 * write a meeting is not refused the list they need to write it.
 */
export function useEmployeeOptions(enabled: boolean) {
  const [options, setOptions] = useState<EmpOption[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    api.get<EmpOption[]>('/employees/options')
      .then((r) => setOptions(r.data ?? []))
      .catch((e) => setError(errMsg(e)));
  }, [enabled]);
  return { options, error };
}

export interface MeetingFormValue {
  type: string; title: string; meetingDate: string; startTime: string;
  attendeeIds: string[]; agenda: string; minutes: string;
}

const DEFAULT_TIME: Record<string, string> = { morning: '08:30', weekly: '10:00', other: '' };
const DEFAULT_TITLE: Record<string, string> = { morning: 'Morning meeting', weekly: 'Weekly meeting', other: '' };

/**
 * Create or edit a meeting's own fields. Action items are added on the meeting's page, where the
 * meeting already has an id for them to hang off.
 *
 * Files (requested 2026-12-03): a NEW meeting can have files chosen right here. They wait in the
 * form and are sent once the meeting exists - the same pattern as Company Documents and the Assign
 * Task wizard (PendingAttachments). When EDITING, the dialog shows no file picker: the meeting's
 * page already has its Files block directly behind this dialog, and a second way to attach to the
 * same record is how two lists drift apart.
 */
export default function MeetingFormDialog({ initial, employees, onClose, onSave }: {
  initial?: Partial<MeetingFormValue>;
  employees: EmpOption[];
  onClose: () => void;
  /** `files` is always empty when editing. */
  onSave: (v: MeetingFormValue, files: File[]) => Promise<void>;
}) {
  /** No `initial` = a new meeting. */
  const editing = !!initial;
  const startType = initial?.type ?? 'morning';
  const [v, setV] = useState<MeetingFormValue>({
    type: startType,
    title: initial?.title ?? DEFAULT_TITLE[startType] ?? '',
    meetingDate: initial?.meetingDate ?? bangkokToday(),
    startTime: initial?.startTime ?? DEFAULT_TIME[startType] ?? '',
    attendeeIds: initial?.attendeeIds ?? [],
    agenda: initial?.agenda ?? '',
    minutes: initial?.minutes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const set = (patch: Partial<MeetingFormValue>) => setV((cur) => ({ ...cur, ...patch }));

  const changeType = (type: string) => {
    // A new meeting follows its type's usual title and time until the person types their own.
    if (!editing) {
      set({
        type,
        title: Object.values(DEFAULT_TITLE).includes(v.title) ? DEFAULT_TITLE[type] ?? '' : v.title,
        startTime: Object.values(DEFAULT_TIME).includes(v.startTime) ? DEFAULT_TIME[type] ?? '' : v.startTime,
      });
    } else set({ type });
  };

  const save = async () => {
    if (!v.title.trim()) { toast.error('Please enter a title'); return; }
    if (!v.meetingDate) { toast.error('Please choose the meeting date'); return; }
    setBusy(true);
    try { await onSave(v, editing ? [] : files); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  const chosen = employees.filter((e) => v.attendeeIds.includes(e.id));

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ fontSize: BIG.sub, fontWeight: 800 }}>{editing ? 'Edit meeting' : 'New meeting'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Type" value={v.type} onChange={(e) => changeType(e.target.value)} sx={{ minWidth: 180 }}>
              {MEETING_TYPES.map((t) => <MenuItem key={t.key} value={t.key}>{t.label}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Date" value={v.meetingDate} onChange={(e) => set({ meetingDate: e.target.value })}
              InputLabelProps={{ shrink: true }} required />
            <TextField type="time" label="Start time" value={v.startTime} onChange={(e) => set({ startTime: e.target.value })}
              InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField label="Title" value={v.title} onChange={(e) => set({ title: e.target.value })} required inputProps={{ maxLength: 200 }} />
          <Autocomplete
            multiple
            limitTags={12}
            options={employees}
            value={chosen}
            onChange={(_, list) => set({ attendeeIds: list.map((e) => e.id) })}
            getOptionLabel={(e) => (e.code ? `${e.name} (${e.code})` : e.name)}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            filterSelectedOptions
            renderInput={(params) => (
              <TextField {...params} label="People (tag them)" placeholder="Add a person"
                helperText={`${v.attendeeIds.length ? `${v.attendeeIds.length} chosen. ` : ''}For a meeting still to come, each person added is rung and gets a task for it`} />
            )}
          />
          {/* The whole sales team, management or a department in one pick (owner, 2026-12-06). */}
          <StaffGroupPicker knownIds={employees.map((e) => e.id)} chosenIds={v.attendeeIds}
            onAdd={(ids, group) => { set({ attendeeIds: ids }); toast.success(`${group}: ${ids.length - v.attendeeIds.length} added`); }} />
          <TextField label="Agenda" value={v.agenda} onChange={(e) => set({ agenda: e.target.value })} multiline minRows={3} />
          <TextField label="Minutes" value={v.minutes} onChange={(e) => set({ minutes: e.target.value })} multiline minRows={4}
            helperText={editing ? undefined : 'You can also write the minutes after the meeting.'} />
          {!editing && <PendingAttachments files={files} onChange={setFiles} label="Files" />}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ textTransform: 'none', fontSize: 16 }}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy} sx={{ textTransform: 'none', fontSize: 16, fontWeight: 700 }}>
          {busy ? 'Saving…' : editing ? 'Save' : 'Create meeting'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
