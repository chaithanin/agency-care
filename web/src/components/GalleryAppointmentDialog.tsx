import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, ListItemText, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup,
  Typography, useMediaQuery,
} from '@mui/material';
import { Close } from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { PURPOSES } from '../api/officeVisits';
import { channelOptions, ONLINE_CHANNEL_KEYS } from '../constants/channels';
import {
  GalleryAppointment, GalleryPayload, LeadOption, MAX_PROJECTS, MEETING_MODES, MeetingMode,
  bkkDate, bkkTime, galleryApi,
} from '../api/galleryAppointments';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { toast } from './toast';

interface Opt { id: string; name: string }
interface AgencyOpt { id: string; name: string; code?: string | null; phone?: string | null; managerName?: string | null }

interface Form {
  source: 'agency' | 'direct' | '';
  agency: AgencyOpt | null;
  contactPerson: string;
  contactPhone: string;
  bringsCustomer: 'yes' | 'no' | '';
  directChannel: 'online' | 'call' | '';
  onlineChannel: string;
  onlineChannelOther: string;
  lead: { id: string; name: string } | null;
  customerName: string;
  customerKind: 'new' | 'existing' | '';
  meetingMode: MeetingMode | '';
  projectIds: string[];
  purposes: string[];
  apptDate: string;
  startTime: string;
  endTime: string;
  saleId: string;
  closerId: string;
  coSaleIds: string[];
  notes: string;
}

const blank = (): Form => ({
  source: '', agency: null, contactPerson: '', contactPhone: '', bringsCustomer: '',
  directChannel: '', onlineChannel: '', onlineChannelOther: '', lead: null, customerName: '', customerKind: '',
  meetingMode: '', projectIds: [], purposes: [],
  apptDate: bkkDate(), startTime: '', endTime: '',
  saleId: '', closerId: '', coSaleIds: [], notes: '',
});

/**
 * A new appointment started from a record, already filled in with what that record knows (a deal of
 * the Online Pipeline: a direct, online customer, the lead and the seller). Everything stays editable.
 */
export interface AppointmentPreset {
  lead?: { id: string; name: string } | null;
  customerName?: string;
  saleId?: string | null;
  online?: boolean;
  onlineChannel?: string | null;
}

function fromPreset(p: AppointmentPreset): Form {
  const f = blank();
  const oc = p.onlineChannel ?? '';
  return {
    ...f,
    ...(p.online ? { source: 'direct' as const, directChannel: 'online' as const, onlineChannel: oc ? (ONLINE_CHANNEL_KEYS.has(oc) ? oc : 'other') : '', onlineChannelOther: oc && !ONLINE_CHANNEL_KEYS.has(oc) ? oc : '' } : {}),
    lead: p.lead ?? null,
    customerName: p.customerName ?? p.lead?.name ?? '',
    saleId: p.saleId ?? '',
  };
}

function fromAppointment(a: GalleryAppointment): Form {
  const oc = a.onlineChannel ?? '';
  return {
    source: a.source, agency: a.agency ? { id: a.agency.id, name: a.agency.name, code: a.agency.code } : null,
    contactPerson: a.contactPerson ?? '', contactPhone: a.contactPhone ?? '',
    bringsCustomer: a.bringsCustomer ?? '', directChannel: a.directChannel ?? '',
    onlineChannel: oc ? (ONLINE_CHANNEL_KEYS.has(oc) ? oc : 'other') : '',
    onlineChannelOther: oc && !ONLINE_CHANNEL_KEYS.has(oc) ? oc : '',
    lead: a.lead ? { id: a.lead.id, name: a.lead.name ?? a.customerName ?? 'Lead' } : null,
    customerName: a.customerName ?? '', customerKind: a.customerKind ?? '',
    // '' is this form's "nothing chosen"; a row with no meeting mode is not editable here anyway
    // (galleryApi.get refuses it), so the empty option is the honest mapping rather than a cast.
    meetingMode: a.meetingMode ?? '', projectIds: a.projects.map((p) => p.id), purposes: a.purposes,
    apptDate: a.apptDate, startTime: bkkTime(a.startTime), endTime: bkkTime(a.endTime),
    saleId: a.sale?.id ?? '', closerId: a.closer?.id ?? '', coSaleIds: a.coSales.map((c) => c.id), notes: a.notes ?? '',
  };
}

/** Build what is sent — only the fields the chosen answers show, everything else cleared. */
function toPayload(f: Form, editing: boolean): GalleryPayload {
  const agency = f.source === 'agency';
  const brings = agency && f.bringsCustomer === 'yes';
  const online = !agency && f.directChannel === 'online';
  return {
    meetingMode: f.meetingMode,
    source: f.source,
    agencyId: agency ? f.agency?.id ?? null : null,
    contactPerson: agency ? f.contactPerson.trim() || null : null,
    contactPhone: f.contactPhone.trim() || null,
    bringsCustomer: agency ? f.bringsCustomer : null,
    directChannel: agency ? null : f.directChannel,
    onlineChannel: online ? (f.onlineChannel === 'other' ? f.onlineChannelOther.trim() || null : f.onlineChannel || null) : null,
    leadId: agency ? null : f.lead?.id ?? null,
    customerName: (brings || !agency) ? f.customerName.trim() || null : null,
    customerKind: (brings || !agency) ? f.customerKind : null,
    purposes: f.purposes,
    projectIds: f.meetingMode === 'project_visit' ? f.projectIds : [],
    ...(editing ? {} : { apptDate: f.apptDate, startTime: f.startTime, endTime: f.endTime || null }),
    saleId: f.saleId,
    closerId: f.closerId || null,
    coSaleIds: f.coSaleIds,
    notes: f.notes.trim() || null,
  };
}

/** The first thing still missing, in the order the form asks — mirrors the API's own check. */
function missing(f: Form, editing: boolean): string | null {
  if (!f.source) return 'Choose who is coming: an Agency or a Direct Customer.';
  if (f.source === 'agency') {
    if (!f.agency) return 'Choose the agency.';
    if (!f.bringsCustomer) return 'Say whether the agency is bringing a customer.';
    if (f.bringsCustomer === 'yes' && !f.customerKind) return 'Say whether their customer is new or existing.';
  } else {
    if (!f.directChannel) return 'Choose how the customer reached us: Online or Call.';
    if (f.directChannel === 'online' && !f.onlineChannel) return 'Choose the online channel.';
    if (f.directChannel === 'online' && f.onlineChannel === 'other' && !f.onlineChannelOther.trim()) return 'Type the online channel.';
    if (!f.lead && !f.customerName.trim()) return "Pick the lead, or type the customer's name.";
    if (!f.customerKind) return 'Say whether this is a new or an existing customer.';
  }
  if (!f.meetingMode) return 'Choose the kind of meeting.';
  if (f.meetingMode === 'project_visit' && !f.projectIds.length) return 'Choose at least one project to visit.';
  if (!f.purposes.length) return 'Choose at least one purpose.';
  if (!editing && !f.apptDate) return 'Choose the date.';
  if (!editing && !f.startTime) return 'Choose the time.';
  if (!f.saleId) return 'Choose the salesperson taking care of this appointment.';
  return null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack spacing={1.5}>
      <Divider textAlign="left"><Typography variant="caption" fontWeight={700} letterSpacing={0.4}>{title}</Typography></Divider>
      {children}
    </Stack>
  );
}

export default function GalleryAppointmentDialog({
  open, editing, preset, onClose, onSaved,
}: {
  open: boolean;
  editing?: GalleryAppointment | null;
  /** A new appointment's starting values (ignored when editing). */
  preset?: AppointmentPreset | null;
  onClose: () => void;
  onSaved: (a: GalleryAppointment) => void;
}) {
  const isEdit = !!editing;
  const fullScreen = useMediaQuery('(max-width:600px)');
  const [form, setForm] = useState<Form>(blank);
  const [initial, setInitial] = useState<Form>(blank);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [users, setUsers] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);
  const [agencyOpts, setAgencyOpts] = useState<AgencyOpt[]>([]);
  const [leadOpts, setLeadOpts] = useState<LeadOption[]>([]);
  const [leadLoading, setLeadLoading] = useState(false);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const dirty = open && JSON.stringify(form) !== JSON.stringify(initial);
  const guard = useUnsavedGuard(dirty);

  // by value, so a caller that builds the preset on every render does not reset the form while typing
  const presetKey = JSON.stringify(preset ?? null);
  useEffect(() => {
    if (!open) return;
    const start = editing ? fromAppointment(editing) : preset ? fromPreset(preset) : blank();
    setForm(start); setInitial(start); setError('');
    if (editing?.agency) setAgencyOpts([{ id: editing.agency.id, name: editing.agency.name, code: editing.agency.code }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, presetKey]);

  useEffect(() => {
    if (!open) return;
    // names-only picker list, callable by every signed-in user (`/users` is admin-only)
    api.get<Opt[]>('/users/options')
      .then((r) => {
        setUsers((Array.isArray(r.data) ? r.data : []).map((u) => ({ id: u.id, name: u.name })));
      })
      .catch(() => {});
    api.get<Opt[]>('/projects').then((r) => setProjects((r.data ?? []).map((p) => ({ id: p.id, name: p.name })))).catch(() => {});
  }, [open]);

  const searchAgencies = useCallback((q: string) => {
    api.get('/agencies', { params: { q, limit: 30 } })
      .then((r) => { const d = r.data as AgencyOpt[] | { items: AgencyOpt[] }; setAgencyOpts(Array.isArray(d) ? d : d.items ?? []); })
      .catch(() => {});
  }, []);
  useEffect(() => { if (open && form.source === 'agency' && !agencyOpts.length) searchAgencies(''); }, [open, form.source, agencyOpts.length, searchAgencies]);

  const searchLeads = useCallback((q: string) => {
    if (q.trim().length < 2) { setLeadOpts([]); return; }
    setLeadLoading(true);
    galleryApi.leadOptions(q).then(setLeadOpts).catch(() => setLeadOpts([])).finally(() => setLeadLoading(false));
  }, []);

  const userName = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const pickUser = (id: string) => (id ? { id, name: userName.get(id) ?? '…' } : null);

  const save = async () => {
    const why = missing(form, isEdit);
    if (why) { setError(why); return; }
    setSaving(true); setError('');
    try {
      const body = toPayload(form, isEdit);
      const saved = isEdit && editing ? await galleryApi.update(editing.id, body) : await galleryApi.create(body);
      toast.success(isEdit ? 'Appointment updated' : `Appointment ${saved.apptNo} booked`);
      onSaved(saved);
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const kindToggle = (
    <Box>
      <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>New or existing customer?</Typography>
      <ToggleButtonGroup exclusive size="small" value={form.customerKind} onChange={(_, v) => v && set('customerKind', v)}>
        <ToggleButton value="new">New</ToggleButton>
        <ToggleButton value="existing">Existing (has bought from us)</ToggleButton>
      </ToggleButtonGroup>
    </Box>
  );

  return (
    <Dialog open={open} onClose={guard(onClose)} fullWidth maxWidth="sm" fullScreen={fullScreen}>
      <DialogTitle sx={{ pr: 6 }}>
        <Typography component="span" fontWeight={700}>{isEdit ? `Edit ${editing?.apptNo}` : 'New Appointment'}</Typography>
        <IconButton aria-label="Close" onClick={guard(onClose)} sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}

          <Section title="WHO IS COMING?">
            <ToggleButtonGroup exclusive fullWidth size="small" value={form.source}
              onChange={(_, v) => v && setForm((f) => ({ ...f, source: v }))}>
              <ToggleButton value="agency">Agency</ToggleButton>
              <ToggleButton value="direct">Direct Customer</ToggleButton>
            </ToggleButtonGroup>

            {form.source === 'agency' && (
              <>
                <Autocomplete
                  options={agencyOpts} value={form.agency}
                  getOptionLabel={(o) => `${o.name}${o.code ? ` (${o.code})` : ''}`}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  onInputChange={(_, v, reason) => { if (reason === 'input') searchAgencies(v); }}
                  onChange={(_, v) => setForm((f) => ({
                    ...f, agency: v,
                    contactPerson: f.contactPerson || v?.managerName || '',
                    contactPhone: f.contactPhone || v?.phone || '',
                  }))}
                  renderInput={(p) => <TextField {...p} label="Agency *" size="small" placeholder="Search by name or code" />}
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <TextField size="small" fullWidth label="Agency contact person" value={form.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} />
                  <TextField size="small" fullWidth label="Phone" value={form.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
                </Stack>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>Bringing a customer?</Typography>
                  <ToggleButtonGroup exclusive size="small" value={form.bringsCustomer} onChange={(_, v) => v && set('bringsCustomer', v)}>
                    <ToggleButton value="yes">Yes, with a customer</ToggleButton>
                    <ToggleButton value="no">No customer</ToggleButton>
                  </ToggleButtonGroup>
                </Box>
                {form.bringsCustomer === 'yes' && (
                  <>
                    <TextField size="small" fullWidth label="Customer's name (if known)" value={form.customerName} onChange={(e) => set('customerName', e.target.value)} />
                    {kindToggle}
                  </>
                )}
              </>
            )}

            {form.source === 'direct' && (
              <>
                <Box>
                  <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>How did the customer reach us?</Typography>
                  <ToggleButtonGroup exclusive size="small" value={form.directChannel} onChange={(_, v) => v && set('directChannel', v)}>
                    <ToggleButton value="online">Online</ToggleButton>
                    <ToggleButton value="call">Call</ToggleButton>
                  </ToggleButtonGroup>
                </Box>
                {form.directChannel === 'online' && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                    <TextField select size="small" fullWidth label="Online channel *" value={form.onlineChannel}
                      onChange={(e) => setForm((f) => ({ ...f, onlineChannel: e.target.value, onlineChannelOther: e.target.value === 'other' ? f.onlineChannelOther : '' }))}>
                      {channelOptions(form.onlineChannel).map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
                    </TextField>
                    {form.onlineChannel === 'other' && (
                      <TextField size="small" fullWidth label="Which channel? *" value={form.onlineChannelOther} onChange={(e) => set('onlineChannelOther', e.target.value)} />
                    )}
                  </Stack>
                )}
                <Autocomplete
                  options={leadOpts} loading={leadLoading} value={form.lead as LeadOption | null}
                  filterOptions={(x) => x}
                  getOptionLabel={(o) => o.name ?? ''}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  noOptionsText="Type 2+ letters of a name or phone — or leave empty and type the name below"
                  onInputChange={(_, v, reason) => { if (reason === 'input') searchLeads(v); }}
                  onChange={(_, v) => setForm((f) => ({
                    ...f,
                    lead: v ? { id: v.id, name: v.name } : null,
                    customerName: v ? v.name : f.customerName,
                    contactPhone: v?.phone ?? f.contactPhone,
                    // a lead with a Sold Deal has bought from us → Existing; staff can still change it
                    customerKind: v ? v.customerKind : f.customerKind,
                  }))}
                  renderOption={(props, o) => (
                    <li {...props} key={o.id}>
                      <Box>
                        <Typography variant="body2" fontWeight={600}>{o.name}</Typography>
                        <Typography variant="caption" color="text.secondary">{[o.phone, o.hasSoldDeal ? 'Existing customer' : null].filter(Boolean).join(' · ')}</Typography>
                      </Box>
                    </li>
                  )}
                  renderInput={(p) => <TextField {...p} label="Lead (optional)" size="small" placeholder="Search by name or phone" />}
                />
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <TextField size="small" fullWidth label="Customer's name" required={!form.lead} value={form.customerName} onChange={(e) => set('customerName', e.target.value)} />
                  <TextField size="small" fullWidth label="Phone" value={form.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
                </Stack>
                {kindToggle}
              </>
            )}
          </Section>

          <Section title="WHAT KIND OF MEETING?">
            <ToggleButtonGroup exclusive fullWidth size="small" value={form.meetingMode}
              orientation={fullScreen ? 'vertical' : 'horizontal'}
              onChange={(_, v) => v && setForm((f) => ({ ...f, meetingMode: v, projectIds: v === 'project_visit' ? f.projectIds : [] }))}>
              {MEETING_MODES.map((m) => <ToggleButton key={m.key} value={m.key}>{m.label}</ToggleButton>)}
            </ToggleButtonGroup>
            {form.meetingMode === 'project_visit' && (
              <TextField select size="small" fullWidth label={`Projects to visit * (up to ${MAX_PROJECTS})`} value={form.projectIds}
                SelectProps={{ multiple: true, renderValue: (sel) => (sel as string[]).map((id) => projects.find((p) => p.id === id)?.name ?? id).join(', ') }}
                onChange={(e) => { const v = e.target.value as unknown as string[]; set('projectIds', (Array.isArray(v) ? v : []).slice(0, MAX_PROJECTS)); }}>
                {projects.map((p) => {
                  const checked = form.projectIds.includes(p.id);
                  return (
                    <MenuItem key={p.id} value={p.id} disabled={!checked && form.projectIds.length >= MAX_PROJECTS}>
                      <Checkbox size="small" checked={checked} sx={{ py: 0.25 }} />
                      <ListItemText primary={p.name} />
                    </MenuItem>
                  );
                })}
              </TextField>
            )}
            <Box>
              <Typography variant="caption" color="text.secondary" display="block" mb={0.75}>Purpose * (pick one or more)</Typography>
              <Stack direction="row" flexWrap="wrap" useFlexGap gap={0.75}>
                {PURPOSES.map((p) => {
                  const on = form.purposes.includes(p.key);
                  return (
                    <Chip key={p.key} size="small" label={`${p.emoji} ${p.label}`} clickable
                      color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'}
                      aria-pressed={on}
                      onClick={() => set('purposes', on ? form.purposes.filter((x) => x !== p.key) : [...form.purposes, p.key])} />
                  );
                })}
              </Stack>
            </Box>
          </Section>

          <Section title="WHEN AND WHO">
            {isEdit && (
              <Alert severity="info" sx={{ py: 0 }}>To change the date or time, close this and use <strong>Postpone</strong> — it keeps a record of why.</Alert>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField size="small" fullWidth type="date" label="Date *" value={form.apptDate} disabled={isEdit}
                inputProps={{ min: isEdit ? undefined : bkkDate() }} InputLabelProps={{ shrink: true }}
                onChange={(e) => set('apptDate', e.target.value)} />
              <TextField size="small" fullWidth type="time" label="Time *" value={form.startTime} disabled={isEdit}
                InputLabelProps={{ shrink: true }} inputProps={{ step: 300 }} onChange={(e) => set('startTime', e.target.value)} />
              <TextField size="small" fullWidth type="time" label="Until (optional)" value={form.endTime} disabled={isEdit}
                InputLabelProps={{ shrink: true }} inputProps={{ step: 300 }} helperText={isEdit ? ' ' : 'Blank = 1 hour'}
                onChange={(e) => set('endTime', e.target.value)} />
            </Stack>
            <Autocomplete
              options={users} value={pickUser(form.saleId)} getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_, v) => setForm((f) => ({ ...f, saleId: v?.id ?? '', coSaleIds: f.coSaleIds.filter((x) => x !== v?.id) }))}
              renderInput={(p) => <TextField {...p} label="Salesperson taking care of it *" size="small" />}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Autocomplete
                sx={{ flex: 1 }} options={users.filter((u) => u.id !== form.saleId)} value={pickUser(form.closerId)}
                getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => setForm((f) => ({ ...f, closerId: v?.id ?? '', coSaleIds: f.coSaleIds.filter((x) => x !== v?.id) }))}
                renderInput={(p) => <TextField {...p} label="Closer (optional)" size="small" />}
              />
              <Autocomplete
                sx={{ flex: 1 }} multiple options={users.filter((u) => u.id !== form.saleId && u.id !== form.closerId)}
                value={form.coSaleIds.map((id) => ({ id, name: userName.get(id) ?? '…' }))}
                getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => set('coSaleIds', v.map((x) => x.id))}
                renderInput={(p) => <TextField {...p} label="Co-sales (optional)" size="small" />}
              />
            </Stack>
            <TextField size="small" fullWidth multiline minRows={2} label="Note (optional)" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Section>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>
          {saving ? <CircularProgress size={20} /> : isEdit ? 'Save changes' : 'Book appointment'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
