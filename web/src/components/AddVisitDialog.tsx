import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, Radio, RadioGroup, Stack, TextField, Typography,
} from '@mui/material';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import { api, errMsg } from '../api/client';
import {
  FIELD_LABEL, TYPE_RULES, isHidden, isRequired,
  visitsApi, type VisitField, type VisitPhoto, type VisitType,
} from '../api/visits';
import { ACTIVITY_KIND_LIST, ACTIVITY_KINDS, type ActivityKind, type ProjectsShownMode } from '../constants/activityKinds';
import { useAuth } from '../auth/AuthContext';
import { toast } from './toast';

// Phase 4 — Add Visit, where the fields follow the type.
//
// The rule that matters is not "hide the field": it is **clear it**. When the type changes, the
// values this type does not ask for are dropped from the form's own state, so what the person sees
// and what is sent always agree. The server applies the same table again on write, so a request
// built by hand cannot slip a customer onto an Agency Visit either.

interface Opt { id: string; name: string }

export interface AddVisitDialogProps {
  open: boolean;
  /** Prefill and lock the agency (used from an agency's own page). */
  agencyId?: string | null;
  onCancel: () => void;
  onSaved: () => void;
}

const TOPICS = ['Price', 'Promotion', 'Payment plan', 'Unit selection', 'Investment', 'Site visit', 'Booking', 'Competitor'];

export default function AddVisitDialog({ open, agencyId, onCancel, onSaved }: AddVisitDialogProps) {
  const { user: me } = useAuth();
  const [kind, setKind] = useState<ActivityKind>('visit_agency_office');
  const visitType: VisitType = ACTIVITY_KINDS[kind].visitType;
  const isNewAgency = kind === 'new_agency';
  const [visitAt, setVisitAt] = useState('');
  const [sellers, setSellers] = useState<Opt[]>([]);      // several salespeople on one activity
  const [coUsers, setCoUsers] = useState<Opt[]>([]);      // another user profile attached
  const [newAgencyName, setNewAgencyName] = useState('');
  const [newAgencyPhone, setNewAgencyPhone] = useState('');
  const [shownMode, setShownMode] = useState<ProjectsShownMode>('none');
  const [shownProjects, setShownProjects] = useState<Opt[]>([]);
  const [agency, setAgency] = useState<Opt | null>(null);
  const [agent, setAgent] = useState<Opt | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [project, setProject] = useState<Opt | null>(null);
  const [unitNo, setUnitNo] = useState('');
  const [topics, setTopics] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextVisitDate, setNextVisitDate] = useState('');
  const [photos, setPhotos] = useState<VisitPhoto[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [agents, setAgents] = useState<Opt[]>([]);
  const [projects, setProjects] = useState<Opt[]>([]);
  const [users, setUsers] = useState<Opt[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setKind('visit_agency_office');
    setVisitAt(new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16));
    setSellers([]); setCoUsers([]); setNewAgencyName(''); setNewAgencyPhone(''); setShownMode('none'); setShownProjects([]);
    setAgent(null); setCustomerName(''); setProject(null); setUnitNo('');
    setTopics([]); setNote(''); setFeedback(''); setNextAction(''); setNextVisitDate(''); setPhotos([]);

    void Promise.all([
      api.get<Opt[]>('/agencies', { params: { limit: 500 } }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
      api.get<Opt[] | { users: Opt[] }>('/users', { params: { limit: 200, active: true } })
        .then((r) => (Array.isArray(r.data) ? r.data : r.data?.users ?? [])).catch(() => []),
    ]).then(([ags, prj, usr]) => {
      setAgencies(ags);
      setProjects(prj);
      setUsers(usr);
      setSellers((cur) => (cur.length ? cur : usr.filter((u) => u.id === me?.id)));
      if (agencyId) setAgency(ags.find((a) => a.id === agencyId) ?? null);
    });
  }, [open, agencyId]);

  // the agents offered are this agency's — a cross-agency agent is refused on the server anyway
  useEffect(() => {
    if (!agency?.id) { setAgents([]); setAgent(null); return; }
    api.get<Opt[]>(`/agencies/${agency.id}/staff`)
      .then((r) => setAgents(Array.isArray(r.data) ? r.data : []))
      .catch(() => setAgents([]));
  }, [agency?.id]);

  /** Switching type does not merely hide a field — it forgets what was in it. */
  const changeKind = (next: ActivityKind) => {
    setKind(next);
    const type = ACTIVITY_KINDS[next].visitType;
    for (const field of Object.keys(FIELD_LABEL) as VisitField[]) {
      if (!isHidden(type, field)) continue;
      if (field === 'agencyId' && !agencyId) setAgency(null);
      if (field === 'agencyStaffId') setAgent(null);
      if (field === 'customerName') setCustomerName('');
      if (field === 'projectId') setProject(null);
      if (field === 'unitNo') setUnitNo('');
      if (field === 'discussionTopics') setTopics([]);
    }
    if (next !== 'new_agency') { setNewAgencyName(''); setNewAgencyPhone(''); }
  };

  // a New Agency visit has no agency row yet — it asks for the name instead (the server creates the agency)
  const show = (field: VisitField) => !isHidden(visitType, field) && !(isNewAgency && (field === 'agencyId' || field === 'agencyStaffId'));
  const req = (field: VisitField) => isRequired(visitType, field) && !(isNewAgency && field === 'agencyId');

  const missing = useMemo(() => {
    const value: Record<VisitField, unknown> = {
      agencyId: agency?.id, agencyStaffId: agent?.id, customerName, projectId: project?.id,
      unitNo, discussionTopics: topics,
    };
    return TYPE_RULES[visitType].required.filter((f) => !(isNewAgency && f === 'agencyId')).filter((f) => {
      const v = value[f];
      return Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim();
    });
  }, [visitType, isNewAgency, agency, agent, customerName, project, unitNo, topics]);

  const projectsOk = shownMode === 'none' || (shownMode === 'one' && shownProjects.length === 1) || (shownMode === 'several' && shownProjects.length >= 2);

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

  const save = async () => {
    setSaving(true);
    try {
      const saleIds = sellers.map((u) => u.id);
      await api.post('/office-visits', {
        activityKind: kind,
        visitType,
        visitAt: visitAt ? new Date(visitAt).toISOString() : undefined,
        saleId: saleIds[0] || undefined,
        saleIds: saleIds.length ? saleIds : undefined,
        coUserIds: coUsers.map((u) => u.id),
        agencyId: show('agencyId') ? agency?.id ?? null : null,
        agencyStaffId: show('agencyStaffId') ? agent?.id ?? null : null,
        customerName: show('customerName') ? customerName.trim() : isNewAgency ? (newAgencyName.trim() || undefined) : null,
        customerPhone: isNewAgency ? newAgencyPhone.trim() || undefined : undefined,
        newAgencyName: isNewAgency ? newAgencyName.trim() : undefined,
        purpose: isNewAgency ? 'new_agency' : undefined,
        projectId: show('projectId') ? project?.id ?? null : shownMode === 'one' ? shownProjects[0]?.id ?? null : null,
        projectsShownMode: shownMode,
        projectsShownIds: shownMode === 'none' ? [] : shownProjects.map((p) => p.id),
        unitNo: show('unitNo') ? unitNo.trim() || null : null,
        discussionTopics: topics,
        note: note.trim() || null,
        feedback: feedback.trim() || null,
        nextAction: nextAction.trim() || null,
        nextVisitDate: nextVisitDate || null,
        photos,
      });
      toast.success(isNewAgency ? 'Visit saved — the new agency was added to Agencies and Onboarding' : 'Visit saved');
      onSaved();
    } catch (e) {
      toast.error(errMsg(e) || 'That visit could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="md" fullWidth aria-labelledby="add-visit-title">
      <DialogTitle id="add-visit-title" sx={{ fontWeight: 700 }}>Add Visit</DialogTitle>
      <DialogContent dividers>
        <Typography variant="caption" color="text.secondary">Activity type *</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1, mt: 0.5, mb: 2 }}>
          {ACTIVITY_KIND_LIST.map((k) => (
            <Box
              key={k.key} role="button" tabIndex={0} aria-pressed={kind === k.key}
              onClick={() => changeKind(k.key)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && changeKind(k.key)}
              sx={{
                p: 1, borderRadius: 2, cursor: 'pointer', textAlign: 'center', border: '2px solid',
                borderColor: kind === k.key ? 'primary.main' : 'divider', bgcolor: kind === k.key ? 'action.selected' : 'background.paper',
                '&:hover': { borderColor: 'primary.main' },
              }}
            >
              <Typography fontSize={22} lineHeight={1.2}>{k.emoji}</Typography>
              <Typography variant="caption" fontWeight={kind === k.key ? 800 : 500} sx={{ display: 'block', lineHeight: 1.25 }}>{k.label}</Typography>
            </Box>
          ))}
        </Box>

        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField
              required fullWidth size="small" type="datetime-local" label="Date & time"
              value={visitAt} onChange={(e) => setVisitAt(e.target.value)} InputLabelProps={{ shrink: true }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              multiple size="small" options={users} value={sellers}
              getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_, v) => setSellers(v)}
              renderInput={(p) => <TextField {...p} label="Sales people (one or several)" helperText={sellers.length ? undefined : 'Leave empty to record it under you'} />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              multiple size="small" options={users} value={coUsers}
              getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_, v) => setCoUsers(v)}
              renderInput={(p) => <TextField {...p} label="Co-user (another user profile)" />}
            />
          </Grid>
          {isNewAgency && (
            <>
              <Grid item xs={12} sm={6}>
                <TextField required fullWidth size="small" label="New agency name" value={newAgencyName} onChange={(e) => setNewAgencyName(e.target.value)}
                  helperText="Saving adds it to Agencies and Onboarding (an existing agency with the same name or phone is reused)" />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth size="small" label="Agency phone" value={newAgencyPhone} onChange={(e) => setNewAgencyPhone(e.target.value)} />
              </Grid>
            </>
          )}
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
                renderInput={(p) => <TextField {...p} size="small" label="Agent" helperText={agency ? undefined : 'Choose the agency first'} />}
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

          <Grid item xs={12}>
            <Typography variant="caption" color="text.secondary">Projects shown</Typography>
            <RadioGroup row value={shownMode} onChange={(e) => { const m = e.target.value as ProjectsShownMode; setShownMode(m); if (m === 'none') setShownProjects([]); else if (m === 'one') setShownProjects((p) => p.slice(0, 1)); }}>
              <FormControlLabel value="none" control={<Radio size="small" />} label="No project shown" />
              <FormControlLabel value="one" control={<Radio size="small" />} label="One project" />
              <FormControlLabel value="several" control={<Radio size="small" />} label="Several projects" />
            </RadioGroup>
            {shownMode !== 'none' && (
              <Autocomplete
                multiple size="small" options={projects} value={shownProjects}
                getOptionLabel={(o) => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
                getOptionDisabled={() => shownMode === 'one' && shownProjects.length >= 1}
                onChange={(_, v) => setShownProjects(v)}
                renderInput={(p) => <TextField {...p} label={shownMode === 'one' ? 'Project shown' : 'Projects shown (2 or more)'} />}
              />
            )}
          </Grid>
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
              label={ACTIVITY_KINDS[kind].customer ? 'Customer feedback' : 'Agency feedback'}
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
        </Grid>

        {!!missing.length && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {ACTIVITY_KINDS[kind].label} needs {missing.map((f) => FIELD_LABEL[f]).join(' and ')}.
          </Alert>
        )}
        <Box sx={{ mt: 1 }}>
          <Typography variant="caption" color="text.secondary">
            Fields this type does not use are cleared, not just hidden — so nothing is filed against an agency nobody met.
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !!missing.length || !visitAt || !projectsOk || (isNewAgency && !newAgencyName.trim())}>
          {saving ? 'Saving…' : 'Save Visit'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
