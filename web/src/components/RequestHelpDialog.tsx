import { useEffect, useRef, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  MenuItem, ToggleButtonGroup, ToggleButton, Alert, Chip, Typography, CircularProgress,
  Box, IconButton, Paper, Autocomplete,
} from '@mui/material';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import CloudUploadIcon from '@mui/icons-material/CloudUpload';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import CloseIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { agencyRequestsApi, type RequestType } from '../api/agencyRequests';
import { SUPPORT_CATEGORY, activeTypes, agencyContactDefault } from '../utils/agencyRequests';

// ไฟล์แนบใน state ระหว่างกรอกฟอร์ม
interface Attachment {
  id: string; name: string; type: string; size: number;
  path?: string;          // ได้จาก server หลังอัปโหลดสำเร็จ
  previewUrl?: string;    // object URL สำหรับรูป
  uploading: boolean; error?: string;
}
const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.zip,.txt,image/*';
const isImg = (t: string) => /^image\//.test(t);
const fmtSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Roles a Sales can ask for help (value = User.role or Employee.position on the server)
const RECIPIENT_ROLES = [
  { key: 'closer', label: 'Closer' },
  { key: 'agency_support', label: 'Agency Support' },
  { key: 'agency_support_manager', label: 'Agency Support Manager' },
  { key: 'businessman', label: 'Businessman' },
  { key: 'manager', label: 'Sales Manager' },
  { key: 'super_admin', label: 'IT Support' },
  { key: 'hr', label: 'HR' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'admin', label: 'Admin' },
];

const CATEGORY_LABEL: Record<string, string> = {
  closing_assistance: 'Closing Assistance', agency_support: 'Agency Support', customer_issue: 'Customer Issue',
  booking: 'Booking', contract: 'Contract', document: 'Document', pricing_approval: 'Pricing Approval',
  promotion: 'Promotion', technical_problem: 'Technical Problem', payment: 'Payment', complaint: 'Complaint',
  general_support: 'General Request Support', other: 'Other',
};
const PRIORITY_SLA: Record<string, string> = { low: '24 hours', normal: '8 hours', high: '2 hours', urgent: '30 minutes' };

interface Person { id: string; name: string }
interface Team { id: string; name: string }

export interface RequestHelpContext {
  agencyId?: string; customerLeadId?: string; appointmentId?: string; visitPlanId?: string; bookingId?: string;
  agencyName?: string;
}

export default function RequestHelpDialog({
  open, onClose, onCreated, context = {}, title = 'Request Help', defaultCategory = 'closing_assistance', pickAgency = false,
}: {
  open: boolean; onClose: () => void; onCreated?: () => void; context?: RequestHelpContext;
  /** What the page calls this request. A visit asks for a "Request Task Plan" (owner, 2026-11-18). */
  title?: string;
  /** The category it opens on - Agency Requests opens on General Request Support. */
  defaultCategory?: string;
  /** Ask which agency it is for, when the page has none to pass in `context`. */
  pickAgency?: boolean;
}) {
  const [category, setCategory] = useState(defaultCategory);
  const [agency, setAgency] = useState<{ id: string; name: string; code?: string | null } | null>(null);
  const [agencyQ, setAgencyQ] = useState('');
  const [agencyOpts, setAgencyOpts] = useState<{ id: string; name: string; code?: string | null }[]>([]);
  const [priority, setPriority] = useState('normal');
  const [recipientType, setRecipientType] = useState<'role' | 'team' | 'user'>('role');
  const [recipientRole, setRecipientRole] = useState('closer');
  const [recipientTeamId, setRecipientTeamId] = useState('');
  const [recipientUserId, setRecipientUserId] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [pickerError, setPickerError] = useState('');
  const [teams, setTeams] = useState<Team[]>([]);
  const [categories, setCategories] = useState<string[]>(Object.keys(CATEGORY_LABEL));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  // complaint only (FRS 2026-10-19 FR-04): which party it is about, and when it happened.
  // The party is chosen through the assessment lookup, which already searches the agencies and
  // customers this person is allowed to see — rather than a second search of the same tables.
  const [complaintSubject, setComplaintSubject] = useState<'agency' | 'customer'>('agency');
  const [incidentDate, setIncidentDate] = useState('');
  const [partyQ, setPartyQ] = useState('');
  const [party, setParty] = useState<{ id: string; name: string | null } | null>(null);
  const [partyFound, setPartyFound] = useState<{ id: string; name: string | null }[]>([]);
  // General Request Support only (owner, 2026-12-15): a type a manager added, and who to contact
  // at the agency - started from the agency record, changed freely. `contactEdited` stops a later
  // agency pick from overwriting what the person typed.
  const [types, setTypes] = useState<RequestType[]>([]);
  const [requestTypeId, setRequestTypeId] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEdited, setContactEdited] = useState(false);
  const typed = category === SUPPORT_CATEGORY;
  const contactAgencyId = context.agencyId ?? (pickAgency ? agency?.id : undefined);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const idSeq = useRef(0);

  // อัปโหลดแต่ละไฟล์ทันทีที่เพิ่ม → เก็บ path ไว้ส่งตอน submit
  const addFiles = (files: File[]) => {
    const fresh: Attachment[] = files.map((f) => ({
      id: `a${idSeq.current++}`, name: f.name || 'screenshot.png', type: f.type || 'application/octet-stream',
      size: f.size, previewUrl: isImg(f.type) ? URL.createObjectURL(f) : undefined, uploading: true,
    }));
    setAttachments((prev) => [...prev, ...fresh]);
    fresh.forEach((att, i) => {
      const fd = new FormData();
      fd.append('file', files[i], att.name);
      api.post('/help-requests/upload', fd)
        .then((r) => setAttachments((prev) => prev.map((a) => a.id === att.id ? { ...a, uploading: false, path: r.data.path } : a)))
        .catch((e) => setAttachments((prev) => prev.map((a) => a.id === att.id ? { ...a, uploading: false, error: errMsg(e) } : a)));
    });
  };
  const removeAtt = (id: string) => setAttachments((prev) => {
    const a = prev.find((x) => x.id === id);
    if (a?.previewUrl) URL.revokeObjectURL(a.previewUrl);
    return prev.filter((x) => x.id !== id);
  });
  const onPaste = (e: React.ClipboardEvent) => {
    const imgs = Array.from(e.clipboardData?.items ?? [])
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile()).filter(Boolean) as File[];
    if (imgs.length) { e.preventDefault(); addFiles(imgs); }
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) addFiles(files);
  };

  useEffect(() => { if (open) setCategory(defaultCategory); }, [open, defaultCategory]);

  // the agency picker: searched as you type, the same list other request forms use
  useEffect(() => {
    if (!open || !pickAgency || context.agencyId) return;
    let stale = false;
    const t = setTimeout(() => {
      api.get<{ id: string; name: string; code?: string | null }[]>('/agencies/options', { params: agencyQ.trim() ? { q: agencyQ.trim() } : {} })
        .then((r) => { if (!stale) setAgencyOpts(Array.isArray(r.data) ? r.data : []); })
        .catch(() => { if (!stale) setAgencyOpts([]); });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [open, pickAgency, context.agencyId, agencyQ]);

  // the types a manager added; without them the form simply has no type to choose
  useEffect(() => {
    if (!open) return;
    agencyRequestsApi.types().then((d) => setTypes(activeTypes(d.types ?? []))).catch(() => setTypes([]));
  }, [open]);

  // a contact typed for one agency is not kept for another: picking another agency starts again from its record
  const contactAgencyWas = useRef(contactAgencyId);
  useEffect(() => {
    if (contactAgencyWas.current === contactAgencyId) return;
    contactAgencyWas.current = contactAgencyId;
    setContactEdited(false);
  }, [contactAgencyId]);

  // the contact starts from the agency record, until the person types their own
  useEffect(() => {
    if (!open || !typed || contactEdited) return;
    // another agency's contact must never stay behind while this one's is read
    setContactName(''); setContactPhone('');
    if (!contactAgencyId) return;
    let stale = false;
    api.get(`/agencies/${encodeURIComponent(contactAgencyId)}`)
      .then((r) => {
        if (stale) return;
        const c = agencyContactDefault(r.data);
        setContactName(c.name); setContactPhone(c.phone);
      })
      .catch(() => { /* not one of theirs, or not reachable: the fields stay for them to fill */ });
    return () => { stale = true; };
  }, [open, typed, contactAgencyId, contactEdited]);

  useEffect(() => {
    if (!open) return;
    api.get<{ categories: string[] }>('/help-requests/options').then((r) => setCategories(r.data.categories ?? [])).catch(() => {});
    // Both pickers used to ask for admin-only lists and swallow the refusal, so a salesperson
    // saw two empty dropdowns and no reason why. These are the picker endpoints, open to any
    // signed-in user, and a failure now says so instead of looking like an empty company.
    api.get<Person[]>('/users/options').then((r) => { setPeople(r.data ?? []); setPickerError(''); })
      .catch((e) => setPickerError(errMsg(e)));
    api.get<Team[]>('/scheduling/teams/options').then((r) => { setTeams(r.data ?? []); setPickerError(''); })
      .catch((e) => setPickerError(errMsg(e)));
  }, [open]);

  const reset = () => {
    setCategory(defaultCategory); setPriority('normal'); setRecipientType('role');
    setAgency(null); setAgencyQ('');
    setRecipientRole('closer'); setRecipientTeamId(''); setRecipientUserId('');
    setSubject(''); setDescription(''); setErr('');
    attachments.forEach((a) => a.previewUrl && URL.revokeObjectURL(a.previewUrl));
    setAttachments([]);
    setComplaintSubject('agency'); setIncidentDate(''); setParty(null); setPartyQ(''); setPartyFound([]);
    setRequestTypeId(''); setContactName(''); setContactPhone(''); setContactEdited(false);
  };

  const uploading = attachments.some((a) => a.uploading);
  const valid = subject.trim() && !uploading
    && (recipientType === 'role' ? !!recipientRole : recipientType === 'team' ? !!recipientTeamId : !!recipientUserId);

  const submit = async () => {
    setSaving(true); setErr('');
    try {
      await api.post('/help-requests', {
        category, priority, recipientType,
        recipientRole: recipientType === 'role' ? recipientRole : undefined,
        recipientTeamId: recipientType === 'team' ? recipientTeamId : undefined,
        recipientUserId: recipientType === 'user' ? recipientUserId : undefined,
        subject, description: description || undefined,
        attachments: attachments.filter((a) => a.path).map((a) => ({ path: a.path, name: a.name, type: a.type, size: a.size })),
        ...context,
        ...(pickAgency && !context.agencyId && agency ? { agencyId: agency.id } : {}),
        ...(typed ? {
          requestTypeId: requestTypeId || undefined,
          contactName: contactName.trim() || undefined,
          contactPhone: contactPhone.trim() || undefined,
        } : {}),
        ...(category === 'complaint' ? {
          complaintSubject,
          incidentDate: incidentDate || undefined,
          // the party chosen here is the subject; it overrides whatever context the page passed
          ...(complaintSubject === 'agency'
            ? { agencyId: party?.id ?? context.agencyId }
            : { customerLeadId: party?.id ?? context.customerLeadId }),
        } : {}),
        agencyName: undefined, // not a server field
      });
      reset(); onCreated?.(); onClose();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        <Stack direction="row" spacing={1} alignItems="center">
          <HelpOutlineIcon color="primary" />
          <span>{title}</span>
          {context.agencyName && <Chip size="small" label={context.agencyName} variant="outlined" />}
        </Stack>
      </DialogTitle>
      <DialogContent dividers onPaste={onPaste}>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr('')}>{err}</Alert>}
        {pickerError && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            Could not load the people and team lists: {pickerError}. You can still send to a role.
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {pickAgency && !context.agencyId && (
            <Autocomplete
              size="small" options={agencyOpts} value={agency}
              onChange={(_, v) => setAgency(v)}
              onInputChange={(_, v) => setAgencyQ(v)}
              getOptionLabel={(o) => (o.code ? `${o.name} (${o.code})` : o.name)}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              filterOptions={(x) => x}
              renderInput={(p) => <TextField {...p} label="Agency" helperText="Which agency this is for - leave empty if it is for none in particular" />}
            />
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField select fullWidth size="small" label="Help Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <MenuItem key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</MenuItem>)}
            </TextField>
            <TextField select fullWidth size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}
              helperText={`Respond within ${PRIORITY_SLA[priority]} of being raised — clock time, not working hours`}>
              <MenuItem value="low">Low</MenuItem>
              <MenuItem value="normal">Normal</MenuItem>
              <MenuItem value="high">High</MenuItem>
              <MenuItem value="urgent">Urgent</MenuItem>
            </TextField>
          </Stack>

          {typed && (
            <Stack spacing={1}>
              {types.length > 0 && (
                <TextField select fullWidth size="small" label="Request type" value={requestTypeId} onChange={(e) => setRequestTypeId(e.target.value)}
                  helperText="The types a manager added for General Request Support">
                  <MenuItem value=""><em>General (no type)</em></MenuItem>
                  {types.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
                </TextField>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField fullWidth size="small" label="Contact person" value={contactName} inputProps={{ maxLength: 120 }}
                  onChange={(e) => { setContactEdited(true); setContactName(e.target.value); }} />
                <TextField fullWidth size="small" label="Contact phone" value={contactPhone} inputProps={{ maxLength: 40 }} type="tel"
                  onChange={(e) => { setContactEdited(true); setContactPhone(e.target.value); }} />
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {contactAgencyId
                  ? 'Taken from the agency record - change it if someone else should be called about this request.'
                  : 'Who to call about this request.'}
              </Typography>
            </Stack>
          )}

          {category === 'complaint' && (
            <Stack spacing={1} sx={{ p: 1.5, border: '1px dashed', borderColor: 'warning.light', borderRadius: 1 }}>
              <Typography variant="caption" fontWeight={700}>
                A complaint needs the party and the date it happened
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                <TextField
                  select size="small" label="About" sx={{ minWidth: 140 }} value={complaintSubject}
                  onChange={(e) => { setComplaintSubject(e.target.value as 'agency' | 'customer'); setParty(null); setPartyFound([]); }}
                >
                  <MenuItem value="agency">An agency</MenuItem>
                  <MenuItem value="customer">A customer</MenuItem>
                </TextField>
                <TextField
                  size="small" fullWidth label={party ? 'Chosen' : 'Find the agency or customer'}
                  value={party ? (party.name ?? party.id) : partyQ}
                  onChange={(e) => { setParty(null); setPartyQ(e.target.value); }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || partyQ.trim().length < 2) return;
                    api.get<{ id: string; name: string | null }[]>('/sale-assessments/lookup', {
                      params: { subject: complaintSubject, q: partyQ },
                    }).then((r) => setPartyFound(r.data ?? [])).catch(() => setPartyFound([]));
                  }}
                  helperText={party ? 'Press Enter in this box to search again' : 'Type at least two characters, then press Enter'}
                />
                <TextField
                  size="small" type="date" label="Incident date" value={incidentDate}
                  onChange={(e) => setIncidentDate(e.target.value)}
                  InputLabelProps={{ shrink: true }} sx={{ minWidth: 165 }}
                />
              </Stack>
              {partyFound.length > 0 && !party && (
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                  {partyFound.slice(0, 8).map((f) => (
                    <Chip
                      key={f.id} size="small" label={f.name ?? f.id}
                      onClick={() => { setParty(f); setPartyFound([]); }}
                    />
                  ))}
                </Stack>
              )}
              <Typography variant="caption" color="text.secondary">
                What you write is your report. A manager records separately what they found, so an
                allegation never becomes a finding on its own.
              </Typography>
            </Stack>
          )}

          <div>
            <Typography variant="caption" color="text.secondary">Send to</Typography>
            <ToggleButtonGroup size="small" exclusive fullWidth value={recipientType}
              onChange={(_, v) => v && setRecipientType(v)} sx={{ mt: 0.5 }}>
              <ToggleButton value="role">Role</ToggleButton>
              <ToggleButton value="team">Team</ToggleButton>
              <ToggleButton value="user">Individual</ToggleButton>
            </ToggleButtonGroup>
          </div>

          {recipientType === 'role' && (
            <TextField select fullWidth size="small" label="Recipient Role" value={recipientRole} onChange={(e) => setRecipientRole(e.target.value)}>
              {RECIPIENT_ROLES.map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>)}
            </TextField>
          )}
          {recipientType === 'team' && (
            <TextField select fullWidth size="small" label="Recipient Team" value={recipientTeamId} onChange={(e) => setRecipientTeamId(e.target.value)}>
              {teams.map((t) => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}
            </TextField>
          )}
          {recipientType === 'user' && (
            <TextField select fullWidth size="small" label="Recipient" value={recipientUserId} onChange={(e) => setRecipientUserId(e.target.value)}>
              {people.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
          )}

          <TextField fullWidth size="small" label="Subject *" value={subject} onChange={(e) => setSubject(e.target.value)}
            placeholder="Need assistance for customer meeting" />
          <TextField fullWidth size="small" multiline minRows={3} label={typed ? 'Details' : 'Description'} value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Customer requests a special discount. Please join the meeting at 2:00 PM." />

          {/* ── Attachments: drag-drop / paste screenshot / browse ── */}
          <Box>
            <Typography variant="caption" color="text.secondary">Attachments (evidence)</Typography>
            <Paper
              variant="outlined"
              role="button"
              tabIndex={0}
              aria-label="Add attachments: drop files, paste a screenshot, or press Enter to browse"
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.current?.click(); } }}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              sx={{
                mt: 0.5, p: 2, textAlign: 'center', cursor: 'pointer', borderStyle: 'dashed',
                borderColor: dragOver ? 'primary.main' : 'divider',
                bgcolor: dragOver ? 'action.hover' : 'transparent', transition: 'all .15s',
              }}
            >
              <CloudUploadIcon color={dragOver ? 'primary' : 'action'} />
              <Typography variant="body2" fontWeight={600}>Drop files here, paste a screenshot (Ctrl/⌘ + V), or click to browse</Typography>
              <Typography variant="caption" color="text.secondary">PDF · Word · Excel · ZIP · images — up to 20 MB each</Typography>
              <input ref={fileInput} type="file" hidden multiple accept={ACCEPT}
                onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
            </Paper>

            {attachments.length > 0 && (
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mt: 1 }}>
                {attachments.map((a) => (
                  <Paper key={a.id} variant="outlined" sx={{ position: 'relative', width: 96, p: 0.5, textAlign: 'center' }}>
                    <IconButton size="small" aria-label={`Remove attachment ${a.name}`} title="Remove attachment" onClick={(e) => { e.stopPropagation(); removeAtt(a.id); }}
                      sx={{ position: 'absolute', top: -8, right: -8, bgcolor: 'background.paper', boxShadow: 1, '&:hover': { bgcolor: 'background.paper' } }}>
                      <CloseIcon sx={{ fontSize: 14 }} />
                    </IconButton>
                    <Box sx={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 1, mb: 0.3 }}>
                      {a.previewUrl
                        ? <Box component="img" src={a.previewUrl} alt={a.name} sx={{ maxWidth: '100%', maxHeight: 56, objectFit: 'cover' }} />
                        : <InsertDriveFileIcon color="action" />}
                    </Box>
                    <Typography variant="caption" noWrap display="block" title={a.name}>{a.name}</Typography>
                    <Typography variant="caption" color={a.error ? 'error' : 'text.secondary'} sx={{ fontSize: 10 }}>
                      {a.uploading ? <CircularProgress size={10} aria-label="Uploading" /> : a.error ? 'failed' : fmtSize(a.size)}
                    </Typography>
                  </Paper>
                ))}
              </Stack>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!valid || saving}
          startIcon={saving ? <CircularProgress size={14} /> : undefined}>
          {saving ? 'Sending…' : 'Submit Request'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
