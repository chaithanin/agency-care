import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import { api, errMsg, refusalMsg } from '../api/client';
import {
  FIELD_LABEL, TYPE_RULES, VISIT_TYPES, VISIT_TYPE_LABEL, isHidden, isRequired,
  visitsApi, type VisitField, type VisitPhoto, type VisitType,
} from '../api/visits';
import { toast } from './toast';
import { businessNowInput } from '../utils/today';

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
  const [visitType, setVisitType] = useState<VisitType>('agency_visit');
  const [visitAt, setVisitAt] = useState('');
  const [saleId, setSaleId] = useState('');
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
    setVisitType('agency_visit');
    setVisitAt(businessNowInput());
    setSaleId(''); setAgent(null); setCustomerName(''); setProject(null); setUnitNo('');
    setTopics([]); setNote(''); setFeedback(''); setNextAction(''); setNextVisitDate(''); setPhotos([]);

    void Promise.all([
      api.get<Opt[]>('/agencies', { params: { limit: 500 } }).then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
      api.get<Opt[]>('/projects').then((r) => r.data ?? []).catch(() => []),
      // names-only picker list, callable by every signed-in user (`/users` is admin-only)
      api.get<Opt[]>('/users/options')
        .then((r) => (Array.isArray(r.data) ? r.data : [])).catch(() => []),
    ]).then(([ags, prj, usr]) => {
      setAgencies(ags);
      setProjects(prj);
      setUsers(usr);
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
  const changeType = (next: VisitType) => {
    setVisitType(next);
    for (const field of Object.keys(FIELD_LABEL) as VisitField[]) {
      if (!isHidden(next, field)) continue;
      if (field === 'agencyId' && !agencyId) setAgency(null);
      if (field === 'agencyStaffId') setAgent(null);
      if (field === 'customerName') setCustomerName('');
      if (field === 'projectId') setProject(null);
      if (field === 'unitNo') setUnitNo('');
      if (field === 'discussionTopics') setTopics([]);
    }
  };

  const show = (field: VisitField) => !isHidden(visitType, field);
  const req = (field: VisitField) => isRequired(visitType, field);

  const missing = useMemo(() => {
    const value: Record<VisitField, unknown> = {
      agencyId: agency?.id, agencyStaffId: agent?.id, customerName, projectId: project?.id,
      unitNo, discussionTopics: topics,
    };
    return TYPE_RULES[visitType].required.filter((f) => {
      const v = value[f];
      return Array.isArray(v) ? v.length === 0 : !String(v ?? '').trim();
    });
  }, [visitType, agency, agent, customerName, project, unitNo, topics]);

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
      await api.post('/office-visits', {
        visitType,
        visitAt: visitAt ? new Date(visitAt).toISOString() : undefined,
        saleId: saleId || undefined,
        saleIds: saleId ? [saleId] : undefined,
        agencyId: show('agencyId') ? agency?.id ?? null : null,
        agencyStaffId: show('agencyStaffId') ? agent?.id ?? null : null,
        customerName: show('customerName') ? customerName.trim() : null,
        projectId: show('projectId') ? project?.id ?? null : null,
        unitNo: show('unitNo') ? unitNo.trim() || null : null,
        discussionTopics: topics,
        note: note.trim() || null,
        feedback: feedback.trim() || null,
        nextAction: nextAction.trim() || null,
        nextVisitDate: nextVisitDate || null,
        photos,
      });
      toast.success('Visit saved');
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
        <Typography variant="caption" color="text.secondary">Visit Type *</Typography>
        <ToggleButtonGroup
          exclusive size="small" value={visitType} sx={{ display: 'block', mt: 0.5, mb: 2 }}
          onChange={(_, v) => v && changeType(v as VisitType)}
        >
          {VISIT_TYPES.map((t) => <ToggleButton key={t} value={t}>{VISIT_TYPE_LABEL[t]}</ToggleButton>)}
        </ToggleButtonGroup>

        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <TextField
              required fullWidth size="small" type="datetime-local" label="Date & time"
              value={visitAt} onChange={(e) => setVisitAt(e.target.value)} InputLabelProps={{ shrink: true }}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" label="Sales person" value={saleId} onChange={(e) => setSaleId(e.target.value)}>
              <MenuItem value="">Me</MenuItem>
              {users.map((u) => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
            </TextField>
          </Grid>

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
              label={visitType === 'agency_visit' ? 'Agency feedback' : 'Customer feedback'}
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
            {VISIT_TYPE_LABEL[visitType]} needs {missing.map((f) => FIELD_LABEL[f]).join(' and ')}.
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
        <Button variant="contained" onClick={save} disabled={saving || !!missing.length || !visitAt}>
          {saving ? 'Saving…' : 'Save Visit'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
