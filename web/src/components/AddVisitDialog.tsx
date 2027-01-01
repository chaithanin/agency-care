import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import { api, errMsg, refusalMsg } from '../api/client';
import {
  FIELD_LABEL, TYPE_RULES, isHidden, isRequired,
  visitsApi, type VisitField, type VisitPhoto, type VisitType,
} from '../api/visits';
import { useAuth } from '../auth/AuthContext';
import { toast } from './toast';
import { businessNowInput, fromBusinessInput } from '../utils/today';
import { ASKS_APPOINTMENT, REPORT_TYPES, officeVisitAnswers, reportTypeByKey } from '../utils/reportTypes';
import { PICKABLE_LOCATIONS } from '../api/officeVisits';

// Phase 4 — Add information (Add Visit until 2026-12-29), where the fields follow the type.
//
// Its name (owner, 2026-12-29, a phone screenshot of the title circled: "edit this to be Add information
// instead of Add Visit, as it makes more sense"): most of its types are not a visit - a call, a text, a
// customer brought, an orientation. Every button that opens it says the same. What it saves, and where,
// is as before: an office visit when somebody came to us, else an activity of Activity Plan.
//
// The rule that matters is not "hide the field": it is **clear it**. When the type changes, the
// values this type does not ask for are dropped from the form's own state, so what the person sees
// and what is sent always agree. The server applies the same table again on write, so a request
// built by hand cannot slip a customer onto an Agency Visit either.
//
// The types are the eight of utils/reportTypes.ts (owner, 2026-12-08). Two kinds of record come out:
//   somebody came to us    an office visit, answered the way the Office Visit form answers it
//   we called, texted or   an activity of Activity Plan, opened after saving so its report is written
//   went to the agency     there - never an office visit, or the agency would count as a visitor

interface Opt { id: string; name: string }

/**
 * A new agency, made from this form (owner, 2026-12-29: "When adding new agency need add their phone
 * number. And agent name and phone option to add company certificate and social media links or
 * website links ... its will be added to our list of new agencies and onboarding process pipeline";
 * chose "Create now, rest in onboarding"). The server reads the same fields
 * (api/src/agency/agency-from-visit.rules.ts).
 */
export const NEW_AGENCY_LINKS = [
  { key: 'website', label: 'Website', placeholder: 'e.g. www.agency.com' },
  { key: 'facebook', label: 'Facebook', placeholder: 'Page link or name' },
  { key: 'instagram', label: 'Instagram', placeholder: '@name or link' },
  { key: 'tiktok', label: 'TikTok', placeholder: '@name or link' },
  { key: 'lineOa', label: 'LINE OA', placeholder: '@id or link' },
  { key: 'otherSocial', label: 'Other social media', placeholder: 'Any other link' },
] as const;
type LinkKey = (typeof NEW_AGENCY_LINKS)[number]['key'];
const PHONE_MIN_DIGITS = 6;
export const phoneOk = (s: string) => s.replace(/\D/g, '').length >= PHONE_MIN_DIGITS;
/** What `POST /agencies/from-visit` answers. */
interface MadeAgency { id: string; name: string; agentId: string; seller: string | null; certificate: boolean; notes: string[] }

export interface AddVisitDialogProps {
  open: boolean;
  /** Prefill and lock the agency (used from an agency's own page). */
  agencyId?: string | null;
  /** The type and the note to start with: the search agent's Confirm opens the form filled in (owner, 2027-01-01). */
  defaultType?: string;
  defaultNote?: string;
  onCancel: () => void;
  /** Called once it is saved, with what was made; a caller that shows it (the search chat) links to it. */
  onSaved: (saved?: SavedVisit) => void;
  /** Opens the activity just saved so its report can be written. Default: this tab goes there (the search chat closes first). */
  openSaved?: (link: string) => void;
}

/** What Save made: an office visit (and a new agency, if it made one) or an activity. */
export interface SavedVisit { kind: 'office_visit' | 'activity'; id: string; title: string; agency?: { id: string; name: string } }

const TOPICS = ['Price', 'Promotion', 'Payment plan', 'Unit selection', 'Investment', 'Site visit', 'Booking', 'Competitor'];

export default function AddVisitDialog({ open, agencyId, defaultType, defaultNote, onCancel, onSaved, openSaved }: AddVisitDialogProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Nothing is pre-selected: "Agency Visits Us" means the agency came to us, and a default would file
  // our own trips to the agency under it.
  const [type, setType] = useState('');
  const chosen = reportTypeByKey(type);
  const asActivity = !!chosen?.asActivity;
  const visitType = (chosen && !asActivity ? chosen.key : 'agency_visit') as VisitType;
  const [appointment, setAppointment] = useState<'with' | 'without' | ''>('');
  const [employeeId, setEmployeeId] = useState('');
  const [newAgencyName, setNewAgencyName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [visitAt, setVisitAt] = useState('');
  const [saleId, setSaleId] = useState('');
  const [agency, setAgency] = useState<Opt | null>(null);
  const [agent, setAgent] = useState<Opt | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [project, setProject] = useState<Opt | null>(null);
  const [unitNo, setUnitNo] = useState('');
  // where it was: one tap, Marina Office already chosen (owner, 2026-12-30)
  const [place, setPlace] = useState<string>('office');
  const [topics, setTopics] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextVisitDate, setNextVisitDate] = useState('');
  const [photos, setPhotos] = useState<VisitPhoto[]>([]);
  // the new agency's own details (only for New Agency, opened anywhere but an agency's own page)
  const [agencyPhone, setAgencyPhone] = useState('');
  const [agentName, setAgentName] = useState('');
  const [agentPhone, setAgentPhone] = useState('');
  const [links, setLinks] = useState<Partial<Record<LinkKey, string>>>({});
  const [showLinks, setShowLinks] = useState(false);
  const [certificate, setCertificate] = useState<File | null>(null);
  const certInput = useRef<HTMLInputElement>(null);
  /** The agency once made: a later step that fails is tried again without making a second one. */
  const made = useRef<MadeAgency | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [agents, setAgents] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);
  const [users, setUsers] = useState<Opt[]>([]);
  const [employees, setEmployees] = useState<Opt[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setType(reportTypeByKey(defaultType ?? '') ? (defaultType as string) : ''); setAppointment(''); setEmployeeId(''); setNewAgencyName(''); setCustomerPhone('');
    if (!agencyId) setAgency(null);
    setVisitAt(businessNowInput());
    setSaleId(''); setAgent(null); setCustomerName(''); setProject(null); setUnitNo(''); setPlace('office');
    setTopics([]); setNote(defaultNote ?? ''); setFeedback(''); setNextAction(''); setNextVisitDate(''); setPhotos([]);
    setAgencyPhone(''); setAgentName(''); setAgentPhone(''); setLinks({}); setShowLinks(false); setCertificate(null); made.current = null;

    void Promise.all([
      api.get<Opt[]>('/agencies', { params: { limit: 500 } }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
      // names-only picker list, callable by every signed-in user (`/users` is admin-only)
      api.get<Opt[]>('/users/options')
        .then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/employees/options').then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
    ]).then(([ags, prj, usr, emp]) => {
      setAgencies(ags);
      setProjects(prj);
      setUsers(usr);
      setEmployees(emp);
      if (!agencyId) return;
      const hit = ags.find((a) => a.id === agencyId);
      if (hit) { setAgency(hit); return; }
      // opened from an agency that is past the first 500 (the Agencies list's Visit button): fetch it
      api.get<Opt>(`/agencies/${agencyId}`)
        .then((r) => {
          const one = { id: r.data.id, name: r.data.name };
          setAgencies((list) => [one, ...list]);
          setAgency(one);
        })
        .catch(() => setAgency(null));
    });
  }, [open, agencyId]);

  // the agents offered are this agency's — a cross-agency agent is refused on the server anyway
  // A 403 here is the agency-assignment rule, not a fault. Shown rather than swallowed: an empty
  // Agent list with no explanation is indistinguishable from an agency that has no staff on file.
  const [agentRefusal, setAgentRefusal] = useState<string | null>(null);
  useEffect(() => {
    setAgentRefusal(null);
    if (!agency?.id) { setAgents([]); setAgent(null); return; }
    api.get<Opt[]>(`/agencies/${agency.id}/staff`)
      .then((r) => setAgents(Array.isArray(r.data) ? r.data : []))
      .catch((e) => { setAgents([]); setAgentRefusal(refusalMsg(e)); });
  }, [agency?.id]);

  /** Switching type does not merely hide a field — it forgets what was in it. */
  const changeType = (key: string) => {
    setType(key);
    if (!ASKS_APPOINTMENT.includes(key)) setAppointment('');
    if (key !== 'new_agency') {
      setNewAgencyName('');
      setAgencyPhone(''); setAgentName(''); setAgentPhone(''); setLinks({}); setShowLinks(false); setCertificate(null);
    }
    else if (agencyId && agency) setNewAgencyName(agency.name);
    // a new agency is not in the list yet; opened from an agency's page it stays that agency
    if (key === 'new_agency' && !agencyId) setAgency(null);
    if (reportTypeByKey(key)?.asActivity) {
      // only the agency, the time and a note: the rest is written on the activity itself
      setAgent(null); setCustomerName(''); setCustomerPhone(''); setProject(null); setUnitNo('');
      setTopics([]); setFeedback(''); setNextAction(''); setNextVisitDate(''); setPhotos([]);
      return;
    }
    const next = key as VisitType;
    for (const field of Object.keys(FIELD_LABEL) as VisitField[]) {
      if (!isHidden(next, field)) continue;
      if (field === 'agencyId' && !agencyId) setAgency(null);
      if (field === 'agencyStaffId') setAgent(null);
      if (field === 'customerName') { setCustomerName(''); setCustomerPhone(''); }
      if (field === 'projectId') setProject(null);
      if (field === 'unitNo') setUnitNo('');
      if (field === 'discussionTopics') setTopics([]);
    }
  };

  const show = (field: VisitField) => {
    if (asActivity) return field === 'agencyId';
    if (type === 'new_agency' && !agencyId && (field === 'agencyId' || field === 'agencyStaffId')) return false;
    if (field === 'newAgencyName') return type === 'new_agency';
    return !isHidden(visitType, field);
  };
  const req = (field: VisitField) => (asActivity ? field === 'agencyId' : isRequired(visitType, field));
  /** New Agency, not from an agency's own page: saving makes the agency too. */
  const makesAgency = type === 'new_agency' && !agencyId;
  const asksAppointment = ASKS_APPOINTMENT.includes(type);

  /** Everything still needed before it can be saved, in words. */
  const missing = useMemo(() => {
    if (!chosen) return [];
    const value: Record<VisitField, unknown> = {
      agencyId: agency?.id, agencyStaffId: agent?.id, customerName, projectId: project?.id,
      unitNo, discussionTopics: topics, newAgencyName,
    };
    const fields: VisitField[] = asActivity ? ['agencyId'] : TYPE_RULES[visitType].required;
    const names = fields.filter((f) => {
      const v = value[f];
      return Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim();
    }).map((f) => FIELD_LABEL[f]);
    if (asksAppointment && !appointment) names.push('With or without appointment');
    if (makesAgency && !made.current) {
      if (!phoneOk(agencyPhone)) names.push('Agency phone');
      if (!agentName.trim()) names.push('Agent name');
      if (!phoneOk(agentPhone)) names.push('Agent phone');
    }
    // "Me" is an employee record; an account without one has to say whose activity it is
    if (asActivity && !employeeId && !user?.employee?.id) names.push('Sales person');
    return names;
  }, [chosen, asActivity, visitType, agency, agent, customerName, project, unitNo, topics, newAgencyName, asksAppointment, appointment, employeeId, user, makesAgency, agencyPhone, agentName, agentPhone]);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const added: VisitPhoto[] = [];
      for (const file of Array.from(files).slice(0, 10 - photos.length)) {
        added.push(await visitsApi.uploadPhoto(file));
      }
      setPhotos((p) => [...p, ...added]);
    } catch (e) {
      toast.error(errMsg(e) || 'That photo could not be uploaded.');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  /** A call or text, either way round, or our trip there: an activity, opened so its report can be written. */
  const saveActivity = async () => {
    const { data } = await api.post<{ id: string; pendingWarning?: string | null }>('/visits/plans', {
      agencyId: agency!.id,
      employeeId: employeeId || user?.employee?.id,
      planDate: visitAt.slice(0, 10),
      planTime: visitAt.slice(11, 16),
      note: note.trim() || undefined,
      workflowTemplate: chosen!.template,
      actionType: chosen!.callOrText ? 'call' : chosen!.template === 'routine_visit' ? 'visit' : 'other',
      ...(chosen!.callOrText ? { plannedCommunicationType: chosen!.callOrText } : {}),
    });
    toast.success(`${chosen!.label} saved. Write its report here.`);
    onSaved({ kind: 'activity', id: data.id, title: [chosen!.label, agency?.name].filter(Boolean).join(' · ') });
    (openSaved ?? navigate)(`/visits/${data.id}`);
  };

  /** The new agency: on the list, in onboarding, with its agent, seller and certificate. Once. */
  const makeAgency = async (): Promise<MadeAgency> => {
    if (made.current) return made.current;
    const fd = new FormData();
    fd.append('name', newAgencyName.trim());
    fd.append('phone', agencyPhone.trim());
    fd.append('agentName', agentName.trim());
    fd.append('agentPhone', agentPhone.trim());
    if (saleId) fd.append('sellerUserId', saleId);
    for (const l of NEW_AGENCY_LINKS) if (links[l.key]?.trim()) fd.append(l.key, links[l.key]!.trim());
    if (certificate) fd.append('certificate', certificate);
    const { data } = await api.post<MadeAgency>('/agencies/from-visit', fd);
    made.current = data;
    for (const n of data.notes ?? []) toast.warning(n);
    return data;
  };

  const save = async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      if (asActivity) { await saveActivity(); return; }
      const newAgency = makesAgency ? await makeAgency() : null;
      const { data: visit } = await api.post<{ id: string }>('/office-visits', {
        visitType,
        ...officeVisitAnswers(chosen.key, appointment),
        visitAt: visitAt ? fromBusinessInput(visitAt) : undefined,
        newAgencyName: show('newAgencyName') ? newAgencyName.trim() : undefined,
        customerPhone: show('customerName') ? customerPhone.trim() || undefined : undefined,
        saleId: saleId || undefined,
        saleIds: saleId ? [saleId] : undefined,
        // the agency just made, and its agent: the visit is on the agency's page from the start
        agencyId: newAgency ? newAgency.id : show('agencyId') ? agency?.id ?? null : null,
        agencyStaffId: newAgency ? newAgency.agentId : show('agencyStaffId') ? agent?.id ?? null : null,
        customerName: show('customerName') ? customerName.trim() : null,
        projectId: show('projectId') ? project?.id ?? null : null,
        location: place,
        unitNo: show('unitNo') ? unitNo.trim() || null : null,
        discussionTopics: topics,
        note: note.trim() || null,
        feedback: feedback.trim() || null,
        nextAction: nextAction.trim() || null,
        nextVisitDate: nextVisitDate || null,
        photos,
      });
      toast.success(newAgency
        ? `Saved. ${newAgency.name} is on the agency list as a new agency and in onboarding${newAgency.seller ? `, with ${newAgency.seller} as its seller` : ''}.`
        : 'Saved');
      const where = newAgency?.name ?? (show('agencyId') ? agency?.name : null) ?? (show('customerName') ? customerName.trim() : null);
      onSaved(visit?.id
        ? { kind: 'office_visit', id: visit.id, title: [chosen.label, where].filter(Boolean).join(' · '), ...(newAgency ? { agency: { id: newAgency.id, name: newAgency.name } } : {}) }
        : undefined);
    } catch (e) {
      toast.error(errMsg(e) || 'That could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth aria-labelledby="add-visit-title">
      <DialogTitle id="add-visit-title" sx={{ fontWeight: 700 }}>Add information</DialogTitle>
      <DialogContent dividers>
        <Typography variant="caption" color="text.secondary">What was it? *</Typography>
        <Box
          role="radiogroup" aria-label="What was it?"
          sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1, mt: 0.5, mb: 2 }}
        >
          {REPORT_TYPES.map((t) => (
            <ToggleButton
              key={t.key} value={t.key} selected={type === t.key} color="primary" size="small"
              role="radio" aria-checked={type === t.key} aria-pressed={undefined}
              onClick={() => changeType(t.key)}
              sx={{ textTransform: 'none', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', textAlign: 'left', px: 1.25, py: 1 }}
            >
              <Typography variant="body2" fontWeight={700} lineHeight={1.3}>{t.label}</Typography>
              <Typography variant="caption" color="text.secondary" lineHeight={1.3}>{t.hint}</Typography>
            </ToggleButton>
          ))}
        </Box>

        {!chosen ? (
          <Typography variant="body2" color="text.secondary">Choose what it was: a call, a text, a visit, a customer brought…</Typography>
        ) : (
        <>
        {asksAppointment && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Typography variant="body2" color="text.secondary">Did the agency have an appointment? *</Typography>
            <ToggleButtonGroup
              exclusive size="small" color="primary" value={appointment || null} aria-label="Did the agency have an appointment?"
              onChange={(_, v) => v && setAppointment(v as 'with' | 'without')}
            >
              <ToggleButton value="with" sx={{ textTransform: 'none' }}>With appointment</ToggleButton>
              <ToggleButton value="without" sx={{ textTransform: 'none' }}>Without appointment</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
        )}

        {/* Where it was (owner, 2026-12-30): one tap, Marina Office already chosen. The deal card
            says it with a pin that opens the map. An activity is the agency's own record: no place. */}
        {!asActivity && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Typography variant="body2" color="text.secondary">Where</Typography>
            <ToggleButtonGroup
              exclusive size="small" color="primary" value={place} aria-label="Where was it?"
              onChange={(_, v) => v && setPlace(v as string)} sx={{ flexWrap: 'wrap' }}
            >
              {PICKABLE_LOCATIONS.map((l) => (
                <ToggleButton key={l.key} value={l.key} sx={{ textTransform: 'none' }}>{l.label}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>
        )}

        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField
              required fullWidth size="small" type="datetime-local" label="Date & time"
              value={visitAt} onChange={(e) => setVisitAt(e.target.value)} InputLabelProps={{ shrink: true }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            {asActivity ? (
              // an activity belongs to an employee record, an office visit to a login
              <TextField select fullWidth size="small" label="Sales person" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
                SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                <MenuItem value="" disabled={!user?.employee?.id}>{user?.employee?.id ? 'Me' : 'Choose the sales person'}</MenuItem>
                {/* a salesperson's activity is always their own; the server decides that, so nobody else is offered */}
                {user?.role !== 'sales' && employees.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </TextField>
            ) : (
              <TextField select fullWidth size="small" label="Sales person" value={saleId} onChange={(e) => setSaleId(e.target.value)}
                SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }}>
                <MenuItem value="">Me</MenuItem>
                {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
              </TextField>
            )}
          </Grid>

          {show('newAgencyName') && (
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="New agency name *" value={newAgencyName}
                onChange={(e) => setNewAgencyName(e.target.value)} disabled={!!made.current}
              />
            </Grid>
          )}
          {makesAgency && (<>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" required label="Agency phone" value={agencyPhone} disabled={!!made.current}
                onChange={(e) => setAgencyPhone(e.target.value)} inputProps={{ inputMode: 'tel' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" required label="Agent name" value={agentName} disabled={!!made.current}
                onChange={(e) => setAgentName(e.target.value)} helperText="The person you met"
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" required label="Agent phone" value={agentPhone} disabled={!!made.current}
                onChange={(e) => setAgentPhone(e.target.value)} inputProps={{ inputMode: 'tel' }}
              />
            </Grid>
            <Grid item xs={12}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button size="small" variant="outlined" startIcon={<AttachFileRoundedIcon />} disabled={!!made.current}
                  onClick={() => certInput.current?.click()}>
                  {certificate ? 'Change company certificate' : 'Attach company certificate'}
                </Button>
                {certificate && (
                  <Chip size="small" label={certificate.name} onDelete={made.current ? undefined : () => setCertificate(null)} />
                )}
                {!showLinks && (
                  <Button size="small" startIcon={<LinkRoundedIcon />} onClick={() => setShowLinks(true)}>
                    Add website or social media
                  </Button>
                )}
                <input ref={certInput} type="file" hidden accept="application/pdf,image/*"
                  onChange={(e) => { setCertificate(e.target.files?.[0] ?? null); if (certInput.current) certInput.current.value = ''; }} />
              </Stack>
            </Grid>
            {showLinks && NEW_AGENCY_LINKS.map((l) => (
              <Grid item xs={12} sm={6} key={l.key}>
                <TextField
                  fullWidth size="small" label={l.label} placeholder={l.placeholder} value={links[l.key] ?? ''} disabled={!!made.current}
                  onChange={(e) => setLinks((x) => ({ ...x, [l.key]: e.target.value }))} inputProps={{ inputMode: 'url' }}
                />
              </Grid>
            ))}
            <Grid item xs={12}>
              <Alert severity="info" variant="outlined" sx={{ py: 0 }}>
                {made.current
                  ? `${made.current.name} is already on the agency list. Saving again only saves this visit.`
                  : 'Saving adds this agency to our agency list as a new agency and starts its onboarding. Its other details are asked for there.'}
              </Alert>
            </Grid>
          </>)}

          {show('agencyId') && (
            <Grid item xs={12} sm={6}>
              <Autocomplete
                options={agencies} value={agency} disabled={!!agencyId}
                getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => setAgency(v)}
                renderInput={(p) => <TextField {...p} size="small" label={`Agency${req('agencyId') ? ' *' : ''}`} />}
              />
            </Grid>
          )}
          {show('agencyStaffId') && (
            <Grid item xs={12} sm={6}>
              <Autocomplete
                options={agents} value={agent} disabled={!agency}
                getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => setAgent(v)}
                renderInput={(p) => <TextField {...p} size="small" label="Agent"
                  helperText={agentRefusal ?? (agency ? undefined : 'Choose the agency first')} />}
              />
            </Grid>
          )}
          {show('customerName') && (
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" required={req('customerName')} label="Customer"
                value={customerName} onChange={(e) => setCustomerName(e.target.value)}
              />
            </Grid>
          )}
          {show('customerName') && (
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="Customer phone" value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)} inputProps={{ inputMode: 'tel' }}
              />
            </Grid>
          )}
          {show('projectId') && (
            <Grid item xs={12} sm={6}>
              <Autocomplete
                options={projects} value={project}
                getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
                onChange={(_, v) => setProject(v)}
                renderInput={(p) => <TextField {...p} size="small" label={`Project${req('projectId') ? ' *' : ''}`} />}
              />
            </Grid>
          )}
          {show('unitNo') && (
            <Grid item xs={12} sm={6}>
              <TextField fullWidth size="small" label="Unit" value={unitNo} onChange={(e) => setUnitNo(e.target.value)} />
            </Grid>
          )}

          {asActivity ? (
            <Grid item xs={12}>
              <TextField fullWidth size="small" multiline minRows={2} label="Notes" value={note} onChange={(e) => setNote(e.target.value)} />
            </Grid>
          ) : (<>
          <Grid item xs={12}>
            <Autocomplete
              multiple freeSolo options={TOPICS} value={topics} onChange={(_, v) => setTopics(v as string[])}
              renderInput={(p) => (
                <TextField {...p} size="small" label={`Discussion topic${req('discussionTopics') ? ' *' : ''}`} />
              )}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth size="small" multiline minRows={2} label="Discussion details" value={note} onChange={(e) => setNote(e.target.value)} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth size="small" multiline minRows={2}
              label={show('customerName') ? 'Customer feedback' : 'Agency feedback'}
              value={feedback} onChange={(e) => setFeedback(e.target.value)}
              helperText="The other side's view — your own result stays where it is"
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField fullWidth size="small" label="Next action" value={nextAction} onChange={(e) => setNextAction(e.target.value)} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth size="small" type="date" label="Follow-up date" value={nextVisitDate}
              onChange={(e) => setNextVisitDate(e.target.value)} InputLabelProps={{ shrink: true }}
            />
          </Grid>

          <Grid item xs={12}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button
                size="small" variant="outlined" startIcon={<AddPhotoAlternateRoundedIcon />}
                disabled={uploading || photos.length >= 10} onClick={() => fileInput.current?.click()}
              >
                {uploading ? 'Uploading…' : 'Add photos'}
              </Button>
              {photos.map((p, i) => (
                <Chip
                  key={p.path ?? i} size="small" label={p.name ?? `Photo ${i + 1}`}
                  onDelete={() => setPhotos((list) => list.filter((_, idx) => idx !== i))}
                />
              ))}
              <input ref={fileInput} type="file" hidden multiple accept="image/*" onChange={(e) => upload(e.target.files)} />
            </Stack>
            <Typography variant="caption" color="text.secondary">
              Photos are stored privately and opened through the app — never a public link.
            </Typography>
          </Grid>
          </>)}
        </Grid>

        {!!missing.length && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {chosen.label} needs: {missing.join(', ')}.
          </Alert>
        )}
        <Box sx={{ mt: 1 }}>
          <Typography variant="caption" color="text.secondary">
            {asActivity
              ? 'Saved in Activity Plan. It opens next, so you can write the report.'
              : 'Fields this type does not use are cleared, not just hidden — so nothing is filed against an agency nobody met.'}
          </Typography>
        </Box>
        </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || uploading || !chosen || !!missing.length || !visitAt}>
          {saving ? 'Saving…' : asActivity ? 'Save & Write Report' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
