import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stepper, Step, StepLabel,
  Stack, TextField, MenuItem, Box, Typography, Chip, Autocomplete, CircularProgress, Alert, InputAdornment, Paper,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import PersonIcon from '@mui/icons-material/PersonRounded';
import StorefrontIcon from '@mui/icons-material/StorefrontRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import StaffName from './StaffName';

const VISIT_TYPES = ['Office Visit', 'Agency Visit', 'Customer Visit', 'Orientation', 'Training', 'Meeting', 'Site Visit', 'Marketing Visit', 'Collection Visit', 'Other'];
const RESULTS = ['Interested', 'Not Interested', 'Follow-up needed', 'Booking soon', 'Closed Won', 'No Answer', 'Postponed'];
const STATUSES = ['completed', 'follow_up', 'no_answer', 'cancelled'];
const INTEREST = ['High', 'Medium', 'Low'];
const TAG_OPTIONS = ['VIP', 'Hot Lead', 'Cold Lead', 'Investor', 'Walk-in', 'Agency', 'Call Back', 'Interested', 'Need Quotation', 'Negotiation', 'Booking Soon', 'No Response'];
const STEPS = ['Visit Type', 'Search Customer', 'Visit Result', 'Next & Tags'];

interface LeadHit { id: string; name: string; agencyName?: string | null; ownerName?: string | null; phone?: string | null; }
interface Emp { id: string; name: string; code: string }

export default function VisitWizard({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [visitType, setVisitType] = useState('');
  // step 2 — unified search
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<LeadHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [lead, setLead] = useState<LeadHit | null>(null);
  // step 3 — result
  const [result, setResult] = useState('');
  const [note, setNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const [interest, setInterest] = useState('');
  const [status, setStatus] = useState('completed');
  // step 4 — next + tags
  const [apptDate, setApptDate] = useState('');
  const [apptTime, setApptTime] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const [employees, setEmployees] = useState<Emp[]>([]);

  // Unsaved-changes guard + draft (Sales Owner is auto-filled, so it doesn't count as a change)
  const draftValue = { visitType, lead, result, note, feedback, interest, status, apptDate, apptTime, followUp, tags };
  const dirty = !!(visitType || lead || result || note || feedback || interest || status !== 'completed' || apptDate || apptTime || followUp || tags.length);
  const guard = useUnsavedGuard(dirty);
  const draft = useDraft<typeof draftValue>('visit-wizard-new', draftValue, dirty);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = !draftHandled && !!draft.saved;
  const restoreDraft = (d: typeof draftValue) => {
    setVisitType(d.visitType ?? ''); setLead(d.lead ?? null); setResult(d.result ?? ''); setNote(d.note ?? '');
    setFeedback(d.feedback ?? ''); setInterest(d.interest ?? ''); setStatus(d.status || 'completed');
    setApptDate(d.apptDate ?? ''); setApptTime(d.apptTime ?? ''); setFollowUp(d.followUp ?? ''); setTags(d.tags ?? []);
  };

  // `/employees` is admin/closer; this wizard only needs id/name/code to label an owner
  // dropdown, which is exactly what `/employees/options` returns to any signed-in user.
  useEffect(() => { api.get<Emp[]>('/employees/options').then((r) => setEmployees(r.data ?? [])).catch(() => {}); }, []);
  // prefill Sales Owner = ผู้ใช้ปัจจุบัน (ถ้าผูก employee)
  useEffect(() => { const eid = user?.employee?.id; if (eid) setOwnerId((o) => o || eid); }, [user]);

  // debounced unified search over customer leads (name / phone / email / agency)
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let alive = true; setSearching(true);
    const t = setTimeout(() => {
      api.get<LeadHit[]>('/customer-leads', { params: { search: q.trim(), limit: 10 } })
        .then((r) => { if (alive) setHits(Array.isArray(r.data) ? r.data : []); })
        .catch(() => { if (alive) setHits([]); })
        .finally(() => { if (alive) setSearching(false); });
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  const missing = useMemo(() => {
    const m: string[] = [];
    if (!visitType) m.push('Visit Type');
    if (!lead) m.push('Customer');
    if (!result) m.push('Visit Result');
    if (!status) m.push('Visit Status');
    if (!followUp) m.push('Next Follow-up Date');
    if (!tags.length) m.push('at least 1 Tag');
    if (!ownerId) m.push('Sales Owner');
    return m;
  }, [visitType, lead, result, status, followUp, tags, ownerId]);

  const canNext = (s: number) => (s === 0 ? !!visitType : s === 1 ? !!lead : s === 2 ? !!result && !!status : true);

  const save = async () => {
    if (missing.length) { setErr(`Please complete: ${missing.join(', ')}`); setStep(missing.includes('Visit Result') ? 2 : 3); return; }
    setBusy(true); setErr('');
    try {
      await api.post(`/customer-leads/${lead!.id}/records`, {
        kind: 'conversation',
        status,
        dueDate: followUp,
        data: {
          conversationType: visitType,
          callOutcome: result,
          description: note,
          feedback,
          interestLevel: interest,
          status,
          nextAppointment: apptDate ? `${apptDate}${apptTime ? `T${apptTime}` : ''}` : undefined,
          followUpDate: followUp,
          tags,
          salesOwnerId: ownerId,
        },
      });
      draft.clear();
      onSaved?.(); onClose();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>Log Visit</DialogTitle>
      <DialogContent dividers>
        <Stepper activeStep={step} alternativeLabel sx={{ mb: 2.5 }}>
          {STEPS.map((s) => <Step key={s}><StepLabel>{s}</StepLabel></Step>)}
        </Stepper>
        {showRestore && (
          <Alert severity="info" sx={{ mb: 2 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) restoreDraft(draft.saved); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved visit log draft from before.
          </Alert>
        )}
        {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

        {/* Step 1 — Visit Type */}
        {step === 0 && (
          <TextField select label="Visit Type *" value={visitType} onChange={(e) => setVisitType(e.target.value)} fullWidth size="small" autoFocus>
            {VISIT_TYPES.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
          </TextField>
        )}

        {/* Step 2 — Unified search */}
        {step === 1 && (
          <Stack spacing={1.5}>
            <TextField autoFocus fullWidth size="small" placeholder="Search customer / agency / phone / email"
              value={q} onChange={(e) => setQ(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
                endAdornment: searching ? <CircularProgress size={16} /> : null }} />
            {lead ? (
              <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
                  <PersonIcon color="primary" />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography fontWeight={700} noWrap>{lead.name}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap>
                      {[lead.agencyName, lead.phone].filter(Boolean).join(' · ') || (lead.ownerName ? '' : '—')}
                      {/* The owner may arrive as several comma-joined names, with no ids — one face each, by name. */}
                      {lead.ownerName && <>{lead.agencyName || lead.phone ? ' · ' : ''}Owner: {lead.ownerName.split(',').map((n) => n.trim()).filter(Boolean)
                        .map((n, i) => <Fragment key={`${n}-${i}`}>{i > 0 && ', '}<StaffName name={n} inline variant="caption" size={16} /></Fragment>)}</>}
                    </Typography>
                  </Box>
                  <Button size="small" onClick={() => setLead(null)}>Change</Button>
                </Stack>
              </Paper>
            ) : (
              <Stack spacing={0.5} sx={{ maxHeight: 260, overflow: 'auto' }}>
                {hits.map((h) => (
                  <Paper key={h.id} variant="outlined" sx={{ p: 1, cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } }}
                    onClick={() => { setLead(h); if (!ownerId) { const e = employees.find((x) => x.name === h.ownerName); if (e) setOwnerId(e.id); } }}>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      {h.agencyName ? <StorefrontIcon fontSize="small" color="action" /> : <PersonIcon fontSize="small" color="action" />}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>{h.name}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>{[h.agencyName, h.phone].filter(Boolean).join(' · ')}</Typography>
                      </Box>
                    </Stack>
                  </Paper>
                ))}
                {q.trim().length >= 2 && !searching && !hits.length && <Typography variant="caption" color="text.secondary">No matches</Typography>}
              </Stack>
            )}
          </Stack>
        )}

        {/* Step 3 — Visit Result */}
        {step === 2 && (
          <Stack spacing={1.5}>
            <TextField select label="Visit Result *" value={result} onChange={(e) => setResult(e.target.value)} fullWidth size="small" autoFocus>
              {RESULTS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={1}>
              <TextField select label="Interest Level" value={interest} onChange={(e) => setInterest(e.target.value)} fullWidth size="small">
                <MenuItem value=""><em>—</em></MenuItem>
                {INTEREST.map((i) => <MenuItem key={i} value={i}>{i}</MenuItem>)}
              </TextField>
              <TextField select label="Status *" value={status} onChange={(e) => setStatus(e.target.value)} fullWidth size="small">
                {STATUSES.map((s) => <MenuItem key={s} value={s}>{s.replace('_', ' ')}</MenuItem>)}
              </TextField>
            </Stack>
            <TextField label="Visit Note" value={note} onChange={(e) => setNote(e.target.value)} fullWidth size="small" multiline minRows={2} />
            <TextField label="Customer Feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} fullWidth size="small" multiline minRows={2} />
          </Stack>
        )}

        {/* Step 4 — Next appointment + follow-up + tags + owner */}
        {step === 3 && (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1}>
              <TextField label="Next Appointment Date" type="date" value={apptDate} onChange={(e) => setApptDate(e.target.value)} fullWidth size="small" InputLabelProps={{ shrink: true }} />
              <TextField label="Time" type="time" value={apptTime} onChange={(e) => setApptTime(e.target.value)} fullWidth size="small" InputLabelProps={{ shrink: true }} />
            </Stack>
            <TextField label="Next Follow-up Date *" type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} fullWidth size="small" InputLabelProps={{ shrink: true }} />
            <Autocomplete multiple freeSolo options={TAG_OPTIONS} value={tags} onChange={(_, v) => setTags(v)}
              renderTags={(val, getTagProps) => val.map((o, i) => <Chip {...getTagProps({ index: i })} key={o} label={o} size="small" color="secondary" />)}
              renderInput={(p) => <TextField {...p} label="Tags * (at least 1)" size="small" placeholder="Add tag" />} />
            <TextField select label="Sales Owner *" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth size="small">
              <MenuItem value=""><em>— Select —</em></MenuItem>
              {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
            </TextField>
            {missing.length > 0 && <Alert severity="info" sx={{ py: 0.3 }}>Still required: {missing.join(', ')}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 3 }}>
        <Button onClick={guard(onClose)}>Cancel</Button>
        <Stack direction="row" spacing={1}>
          {step > 0 && <Button onClick={() => setStep((s) => s - 1)}>Back</Button>}
          {step < 3 ? (
            <Button variant="contained" disabled={!canNext(step)} onClick={() => setStep((s) => s + 1)}>Next</Button>
          ) : (
            <Button variant="contained" disabled={busy || missing.length > 0} onClick={save}>{busy ? 'Saving…' : 'Save Visit'}</Button>
          )}
        </Stack>
      </DialogActions>
    </Dialog>
  );
}
