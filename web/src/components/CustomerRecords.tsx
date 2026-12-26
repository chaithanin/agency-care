import { useEffect, useState } from 'react';
import {
  Box, Button, Stack, Typography, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Select, MenuItem, FormControl, InputLabel, IconButton, Chip, Paper,
  Checkbox, FormControlLabel, Alert, Tooltip,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import { api, errMsg } from '../api/client';
import { formatDateTime } from '../utils/format';
import { ListSkeleton } from './Skeletons';
import LoadError from './LoadError';
import EmptyState from './EmptyState';
import { confirmAction } from './confirm';
import { toast } from './toast';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { ChannelChip, ChannelPicker } from './ActivityChannel';
import { channelOfRecord } from '../utils/activityChannel';
import { ActivityFacts, ActivityFrom, factsNotShown, type ActivityFact } from './ActivityFacts';

export type Field =
  | { key: string; label: string; type: 'text' | 'number' | 'date' | 'datetime' | 'textarea' | 'bool' }
  | { key: string; label: string; type: 'select'; options: string[] };

// Field schemas per record kind — extend here for new entities (Phase C/D)
export const SCHEMAS: Record<string, { title: string; fields: Field[]; primary: string; secondary?: string }> = {
  contact: {
    title: 'Contact', primary: 'name', secondary: 'position',
    fields: [
      { key: 'name', label: 'Contact Name', type: 'text' },
      { key: 'position', label: 'Position', type: 'text' },
      { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' },
      { key: 'note', label: 'Note', type: 'textarea' },
    ],
  },
  address: {
    title: 'Address', primary: 'locationName', secondary: 'province',
    fields: [
      { key: 'locationName', label: 'Location Name', type: 'text' },
      { key: 'locationType', label: 'Type', type: 'select', options: ['Billing', 'Shipping'] },
      { key: 'address', label: 'Address', type: 'textarea' },
      { key: 'subdistrict', label: 'Subdistrict', type: 'text' },
      { key: 'district', label: 'District', type: 'text' },
      { key: 'province', label: 'Province', type: 'text' },
      { key: 'postalCode', label: 'Postal Code', type: 'text' },
      { key: 'lat', label: 'Lat', type: 'number' },
      { key: 'long', label: 'Long', type: 'number' },
    ],
  },
  task: {
    title: 'Task', primary: 'subject', secondary: 'dueDate',
    fields: [
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'dueDate', label: 'Due Date', type: 'date' },
      { key: 'note', label: 'Details', type: 'textarea' },
      { key: 'done', label: 'Done', type: 'bool' },
    ],
  },
  conversation: {
    title: 'General Note', primary: 'conversationType', secondary: 'callDate',
    fields: [
      { key: 'conversationType', label: 'Channel', type: 'select', options: ['Call', 'Email', 'Social', 'SMS', 'Other'] },
      { key: 'callDate', label: 'Date', type: 'datetime' },
      { key: 'callDuration', label: 'Duration (minutes)', type: 'number' },
      { key: 'callOutcome', label: 'Outcome', type: 'text' },
      { key: 'qualification', label: 'Interested?', type: 'select', options: ['Still Interest', 'Not Interested'] },
      { key: 'description', label: 'Details', type: 'textarea' },
      { key: 'nextStep', label: 'Next Step', type: 'select', options: ['Follow-up', 'Create Plan', 'None'] },
      { key: 'followUpDate', label: 'Next Follow-up Date *', type: 'date' },
    ],
  },
  deal: {
    title: 'Deal', primary: 'dealName', secondary: 'dealStatus',
    fields: [
      { key: 'dealName', label: 'Deal Name', type: 'text' },
      { key: 'dealValue', label: 'Value', type: 'number' },
      { key: 'dealStatus', label: 'Status', type: 'select', options: ['Open', '1st Follow Up', '2nd Follow Up', 'Sent Quotation', 'Holding', 'Meet Closer', 'Won', 'Lost'] },
      { key: 'interestedIn', label: 'Interested In', type: 'text' },
      { key: 'expectedCloseDate', label: 'Expected Close', type: 'date' },
      { key: 'unitNo', label: 'Unit', type: 'text' },
      { key: 'description', label: 'Details', type: 'textarea' },
    ],
  },
  contract: {
    title: 'Contract', primary: 'contractName', secondary: 'contractType',
    fields: [
      { key: 'contractName', label: 'Contract Name', type: 'text' },
      { key: 'contractType', label: 'Type', type: 'select', options: ['MA', 'Leasing', 'Service', 'Subscription'] },
      { key: 'contractValue', label: 'Value', type: 'number' },
      { key: 'serviceFrequency', label: 'Service Frequency', type: 'select', options: ['Yearly', 'Quarterly', 'Monthly', 'Weekly', 'None'] },
      { key: 'startDate', label: 'Start Date', type: 'date' },
      { key: 'contractEnd', label: 'End Date', type: 'date' },
      { key: 'contractOwner', label: 'Contract Owner', type: 'text' },
      { key: 'description', label: 'Details', type: 'textarea' },
    ],
  },
  warranty: {
    title: 'Warranty', primary: 'warrantyNo', secondary: 'status',
    fields: [
      { key: 'warrantyNo', label: 'Warranty No.', type: 'text' },
      { key: 'product', label: 'Product/Unit', type: 'text' },
      { key: 'status', label: 'Status', type: 'select', options: ['Active', 'Expired', 'Void'] },
      { key: 'startDate', label: 'Start Date', type: 'date' },
      { key: 'endDate', label: 'End Date', type: 'date' },
      { key: 'note', label: 'Note', type: 'textarea' },
    ],
  },
  case: {
    title: 'Case', primary: 'subject', secondary: 'caseType',
    fields: [
      { key: 'caseType', label: 'Type', type: 'select', options: ['Request for Action', 'For Your Information'] },
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'caseCategory', label: 'Category', type: 'text' },
      { key: 'caseDate', label: 'Date', type: 'date' },
      { key: 'dueDate', label: 'Due Date', type: 'date' },
      { key: 'assignTo', label: 'Assign To', type: 'text' },
      { key: 'description', label: 'Details', type: 'textarea' },
    ],
  },
  expense: {
    title: 'Expense', primary: 'subject', secondary: 'category',
    fields: [
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'category', label: 'Category', type: 'select', options: ['Accommodation', 'Entertainment', 'Food/Snack/Drink', 'Fuel', 'Gift for Agency', 'Meeting', 'Others', 'Staff Allowance', 'Training', 'Travel'] },
      { key: 'amount', label: 'Amount', type: 'number' },
      { key: 'transactionDate', label: 'Date', type: 'date' },
      { key: 'description', label: 'Details', type: 'textarea' },
    ],
  },
  event: {
    title: 'Event', primary: 'eventName', secondary: 'type',
    fields: [
      { key: 'eventName', label: 'Event Name', type: 'text' },
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'eventDate', label: 'Date', type: 'date' },
      { key: 'description', label: 'Details', type: 'textarea' },
    ],
  },
  satisfaction: {
    title: 'Satisfaction', primary: 'mode', secondary: 'score',
    fields: [
      { key: 'mode', label: 'Mode', type: 'select', options: ['NPS', 'CSAT'] },
      { key: 'score', label: 'Score (NPS 0-10 / CSAT 1-5)', type: 'number' },
      { key: 'respondent', label: 'Respondent', type: 'text' },
      { key: 'comment', label: 'Comment', type: 'textarea' },
      { key: 'surveyDate', label: 'Date', type: 'date' },
    ],
  },
};

interface Rec {
  id: string; kind: string; data: any; status?: string; dueDate?: string; createdAt: string;
  createdByName?: string | null; editedByName?: string | null; editedAt?: string | null;
  /**
   * Where it came from when it was not keyed in on this page (respond.io, a deal's follow-up report,
   * an import), a General Note's words and its other fields (owner, 2026-12-26; api
   * customer-lead/record-details.rules.ts).
   */
  from?: string | null; text?: string; facts?: ActivityFact[];
}

/** `canAdd={false}`: records that are kept but no longer added to (the customer's old task list). */
export default function CustomerRecords({ customerId, kind, canAdd = true }: { customerId: string; kind: string; canAdd?: boolean }) {
  const schema = SCHEMAS[kind];
  const isNote = kind === 'conversation'; // General Note → simple free-text thread (plain team notes)
  const [rows, setRows] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<any>({});
  const [baseForm, setBaseForm] = useState<any>({});
  const guard = useUnsavedGuard(open && JSON.stringify(form) !== JSON.stringify(baseForm));
  // General Note single-box editor state
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteEditId, setNoteEditId] = useState<string | null>(null);
  const [noteText, setNoteText] = useState('');
  // how it was done (owner, 2026-12-15, #29): asked for every new note; an older note keeps none
  const [noteChannel, setNoteChannel] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);

  const load = () => {
    setLoading(true);
    setLoadErr(null);
    api.get<Rec[]>(`/customer-leads/${customerId}/records`, { params: { kind } })
      .then((r) => setRows(r.data ?? [])).catch((e) => setLoadErr(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [customerId, kind]);

  const [err, setErr] = useState('');
  const openNew = () => { setEditId(null); setForm({}); setBaseForm({}); setErr(''); setOpen(true); };
  const openEdit = (r: Rec) => { setEditId(r.id); setForm(r.data ?? {}); setBaseForm(r.data ?? {}); setErr(''); setOpen(true); };

  const save = async () => {
    // WF4 — activity ต้องมี Next Follow-up Date เสมอ
    if (kind === 'conversation' && !form.followUpDate) { setErr('Enter the next follow-up date'); return; }
    if (saving) return;
    setErr(''); setSaving(true);
    const payload = { kind, data: form, status: form[schema.secondary ?? ''] ?? undefined, dueDate: form.dueDate || form.followUpDate || undefined };
    try {
      if (editId) await api.patch(`/customer-leads/records/${editId}`, { data: form, status: payload.status, dueDate: payload.dueDate });
      else await api.post(`/customer-leads/${customerId}/records`, payload);
      setOpen(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  const del = async (id: string) => {
    const what = isNote ? 'note' : (schema?.title ?? 'record').toLowerCase();
    if (!(await confirmAction({ title: `Delete this ${what}?`, message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/customer-leads/records/${id}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  // ── General Note (plain team notes) — single free-text box for Add & Edit ──
  const noteText_ = (r: Rec) => String(r.data?.note ?? '');
  /** Typed in the note box here; a note sent with its own fields (Details, outcome, dates) is not. */
  const typed = (r: Rec) => noteText_(r).trim().length > 0;
  /** What the note says: what was typed, else the Details it was sent with (the server's `text`). */
  const shownText = (r: Rec) => (typed(r) ? noteText_(r) : String(r.text ?? '').trim());
  const openNoteNew = () => { setNoteEditId(null); setNoteText(''); setNoteChannel(''); setErr(''); setNoteOpen(true); };
  const openNoteEdit = (r: Rec) => { setNoteEditId(r.id); setNoteText(noteText_(r)); setNoteChannel(channelOfRecord(r.data) ?? ''); setErr(''); setNoteOpen(true); };
  const saveNote = async () => {
    const text = noteText.trim();
    if (!text) { setErr('Enter the note text'); return; }
    if (!noteEditId && !noteChannel) { setErr('Choose the channel: message, call or meet'); return; }
    setNoteBusy(true); setErr('');
    try {
      if (noteEditId) {
        // merge — preserve any other fields the record may carry; a channel chosen now is added
        const orig = rows.find((r) => r.id === noteEditId)?.data ?? {};
        await api.patch(`/customer-leads/records/${noteEditId}`, { data: { ...orig, note: text, ...(noteChannel ? { channel: noteChannel } : {}) } });
      } else {
        await api.post(`/customer-leads/${customerId}/records`, { kind: 'conversation', data: { note: text, channel: noteChannel } });
      }
      setNoteOpen(false); load();
    } catch (e) { setErr(errMsg(e)); } finally { setNoteBusy(false); }
  };

  if (isNote) {
    /**
     * Every note with something written on it (owner, 2026-12-26: "in every place"). Only typed notes
     * were listed, so a note sent with Details, an outcome and dates - respond.io's AI Agent writes
     * those - was counted under Activity and shown nowhere. Such a note is read here, with its
     * fields; it is not opened in the one-box editor, which would keep only its words.
     */
    const notes = rows.filter((r) => shownText(r).length > 0);
    return (
      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
          <Typography variant="subtitle2" fontWeight={700}>General Note ({notes.length})</Typography>
          <Button size="small" startIcon={<AddIcon />} variant="contained" onClick={openNoteNew}>Add</Button>
        </Stack>
        {loading ? <ListSkeleton rows={3} />
          : loadErr ? <LoadError compact what="notes" error={loadErr} onRetry={load} />
          : notes.length === 0 ? <EmptyState title="No notes yet" message="Add a note to share context about this lead with the team." onCreate={openNoteNew} createLabel="Add note" />
          : (
            <Stack spacing={1}>
              {notes.map((r) => {
                const editable = typed(r);
                const text = shownText(r);
                return (
                <Paper key={r.id} variant="outlined"
                  sx={editable ? { p: 1.5, cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } } : { p: 1.5 }}
                  onClick={editable ? () => openNoteEdit(r) : undefined}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', flex: 1, overflowWrap: 'anywhere' }}>{text}</Typography>
                    <Stack direction="row">
                      {editable && <Tooltip title="Edit note"><IconButton size="small" aria-label="Edit note" onClick={(e) => { e.stopPropagation(); openNoteEdit(r); }}><EditIcon fontSize="small" /></IconButton></Tooltip>}
                      <Tooltip title="Delete note"><IconButton size="small" aria-label="Delete note" color="error" onClick={(e) => { e.stopPropagation(); del(r.id); }}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                    </Stack>
                  </Stack>
                  <ActivityFrom from={r.from} />
                  <ActivityFacts size="caption" sx={{ mt: 0.5 }} facts={factsNotShown(r.facts, [text])} />
                  <Box sx={{ mt: 0.75 }}><ChannelChip channel={channelOfRecord(r.data)} showNone /></Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                    {formatDateTime(r.createdAt)}
                    {r.createdByName ? ` · by ${r.createdByName}` : ''}
                    {r.editedByName && r.editedAt ? ` · ✎ edited by ${r.editedByName}, ${formatDateTime(r.editedAt)}` : ''}
                  </Typography>
                </Paper>
                );
              })}
            </Stack>
          )}

        <Dialog open={noteOpen} onClose={() => !noteBusy && setNoteOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>{noteEditId ? 'Edit General Note' : 'Add General Note'}</DialogTitle>
          <DialogContent>
            {err && <Alert severity="error" sx={{ mb: 1.5, mt: 1 }} onClose={() => setErr('')}>{err}</Alert>}
            <Box sx={{ mt: 1 }}>
              <ChannelPicker value={noteChannel} onChange={setNoteChannel} required={!noteEditId} size="small" />
            </Box>
            <TextField autoFocus fullWidth multiline minRows={4} label="Note" sx={{ mt: 2 }}
              value={noteText} onChange={(e) => setNoteText(e.target.value)}
              placeholder="Add a note about this lead — shared with the team…" />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setNoteOpen(false)} disabled={noteBusy}>Cancel</Button>
            <Button variant="contained" onClick={saveNote} disabled={noteBusy || !noteText.trim() || (!noteEditId && !noteChannel)}>Save</Button>
          </DialogActions>
        </Dialog>
      </Box>
    );
  }

  if (!schema) return <Typography variant="body2" color="text.secondary">Not supported yet</Typography>;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Typography variant="subtitle2" fontWeight={700}>{schema.title} ({rows.length})</Typography>
        {canAdd && <Button size="small" startIcon={<AddIcon />} variant="contained" onClick={openNew}>Add</Button>}
      </Stack>
      {loading ? <ListSkeleton rows={3} />
        : loadErr ? <LoadError compact what={`${schema.title.toLowerCase()} records`} error={loadErr} onRetry={load} />
        : rows.length === 0 ? <EmptyState title={`No ${schema.title.toLowerCase()} records yet`} message={`Add a ${schema.title.toLowerCase()} to keep it on this customer's record.`} onCreate={canAdd ? openNew : undefined} createLabel="Add" />
        : (
          <Stack spacing={1}>
            {rows.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>{r.data?.[schema.primary] || '(no title)'}</Typography>
                    <ActivityFrom from={r.from} />
                    {schema.secondary && r.data?.[schema.secondary] && <Chip size="small" label={String(r.data[schema.secondary]).slice(0, 24)} sx={{ mt: 0.5, mr: 0.5 }} />}
                    {schema.fields.filter((f) => f.key !== schema.primary && f.key !== schema.secondary && r.data?.[f.key]).slice(0, 4).map((f) => (
                      <Typography key={f.key} variant="caption" color="text.secondary" sx={{ display: 'block' }}>{f.label}: {String(r.data[f.key])}</Typography>
                    ))}
                  </Box>
                  <Stack direction="row">
                    <Tooltip title="Edit"><IconButton size="small" aria-label={`Edit ${schema.title.toLowerCase()}`} onClick={() => openEdit(r)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Delete"><IconButton size="small" aria-label={`Delete ${schema.title.toLowerCase()}`} color="error" onClick={() => del(r.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                  </Stack>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}

      <Dialog open={open} onClose={guard(() => setOpen(false))} maxWidth="sm" fullWidth>
        <DialogTitle>{editId ? `Edit ${schema.title}` : `Add ${schema.title}`}</DialogTitle>
        <DialogContent>
          {err && <Alert severity="error" sx={{ mb: 1.5, mt: 1 }} onClose={() => setErr('')}>{err}</Alert>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            {schema.fields.map((f) => {
              if (f.type === 'bool') return <FormControlLabel key={f.key} control={<Checkbox checked={!!form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} />} label={f.label} />;
              if (f.type === 'select') return (
                <FormControl key={f.key} size="small" fullWidth>
                  <InputLabel>{f.label}</InputLabel>
                  <Select label={f.label} value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                    <MenuItem value="">—</MenuItem>
                    {f.options.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}
                  </Select>
                </FormControl>
              );
              const missingFollowUp = kind === 'conversation' && f.key === 'followUpDate' && !!err && !form.followUpDate;
              return (
                <TextField key={f.key} size="small" fullWidth label={f.label}
                  error={missingFollowUp} helperText={missingFollowUp ? 'Enter the next follow-up date' : undefined}
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : 'text'}
                  multiline={f.type === 'textarea'} minRows={f.type === 'textarea' ? 2 : undefined}
                  InputLabelProps={f.type === 'date' || f.type === 'datetime' ? { shrink: true } : undefined}
                  value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              );
            })}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guard(() => setOpen(false))}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
