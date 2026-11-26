import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Divider, FormControlLabel, Grid,
  IconButton, LinearProgress, MenuItem, Paper, Stack, Step, StepButton, Stepper, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import VisibilityIcon from '@mui/icons-material/Visibility';
import LockIcon from '@mui/icons-material/Lock';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AddTaskIcon from '@mui/icons-material/AddTask';
import AddTaskDialog from '../AddTaskDialog';
import { api, errMsg } from '../../api/client';
import { toast } from '../toast';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDate as fmtDate, formatDateTime as fmtDateTime, formatMoney } from '../../utils/format';
import { openAuthedFile } from '../../utils/download';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import ReasonDialog from '../ReasonDialog';
import { errText } from './OnboardingDashboard';
import OnboardingParticipants from './OnboardingParticipants';
import {
  ACTIVITY_TYPES, AGREEMENT_STAGES, OnbActivity,
  OnbAuditRow, OnbChecklistItem, OnbDetail, statusBarColor, statusTextColor,
} from './types';

export default function OnboardingDetail({ agencyId, onBack }: { agencyId: string; onBack: () => void }) {
  const [d, setD] = useState<OnbDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState(1);
  const [tab, setTab] = useState(0); // 0 = phases, 1 = audit log
  const [audit, setAudit] = useState<OnbAuditRow[]>([]);
  const [activities, setActivities] = useState<OnbActivity[]>([]);
  const [error, setError] = useState('');
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api.get<OnbDetail>(`/agency-onboarding/${agencyId}`)
      .then((r) => { setD(r.data); setPhase((p) => (p === 1 ? r.data.phase : p)); })
      .catch((e) => setError(errText(e)))
      .finally(() => setLoading(false));
  }, [agencyId]);

  useEffect(load, [load]);
  useEffect(() => {
    api.get<OnbAuditRow[]>(`/agency-onboarding/${agencyId}/audit`).then((r) => setAudit(r.data ?? [])).catch(() => {});
    api.get<OnbActivity[]>(`/agency-onboarding/${agencyId}/activities`).then((r) => setActivities(r.data ?? [])).catch(() => {});
  }, [agencyId, d?.mandatory.done]);

  /** ทุก action คืน detail ชุดใหม่กลับมา — sync สถานะ/ความคืบหน้าให้ทันทีในคำขอเดียว */
  const act = async (fn: () => Promise<{ data: OnbDetail }>) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      setD(r.data);
      api.get<OnbAuditRow[]>(`/agency-onboarding/${agencyId}/audit`).then((x) => setAudit(x.data ?? [])).catch(() => {});
    } catch (e) {
      setError(errText(e));
    } finally { setBusy(false); }
  };

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!d) return error
    ? <LoadError what="this onboarding record" error={error} onRetry={load} />
    : <Alert severity="error">Onboarding not found</Alert>;

  const agencyName = String(d.agency.name ?? '');
  const readiness = d.mandatory;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Tooltip title="Back to onboarding list">
          <IconButton onClick={onBack} size="small" aria-label="Back to onboarding list"><ArrowBackIcon /></IconButton>
        </Tooltip>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="h5" fontWeight={800}>{agencyName}</Typography>
          <Typography variant="caption" color="text.secondary">
            {/* `seller` is read from prisma.employee (agency-onboarding.service) - an EMPLOYEE id. */}
            {String(d.agency.code ?? '')} · Assigned: {d.seller?.name
              ? <StaffName name={d.seller.name} employeeId={d.seller.id} inline variant="caption" size={16} color="text.secondary" />
              : '—'} · Last activity {fmtDateTime(d.lastActivityAt)}
          </Typography>
          {/* FR13 — who else took part. Sits under the primary seller so the two read together. */}
          <OnboardingParticipants
            agencyId={agencyId}
            participants={d.participants ?? []}
            primarySellerId={d.seller?.id ?? null}
            canEdit={!!d.can?.reassign}
            onSaved={load}
          />
        </Box>
        <Chip color={statusColor(d.status)} label={statusLabel(d.status)} />
              {/* FR13 - "tasks have an explicit responsible assignee and due date". An onboarding had
            no way to raise one at all, so a request made during the session lived in the notes. */}
        <Button size="small" variant="outlined" startIcon={<AddTaskIcon />} onClick={() => setFollowUpOpen(true)}>
          Follow-up task
        </Button>
</Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {d.completedAt && (
        <Alert icon={<CheckCircleIcon />} severity="success" sx={{ mb: 2 }}>
          Agency successfully onboarded — completed {fmtDate(d.completedAt)}. It now moves to Relationship Maintenance.
        </Alert>
      )}

      <Paper sx={{ p: 2, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={2} alignItems="center" mb={1.5} flexWrap="wrap" useFlexGap>
          <Typography variant="h4" fontWeight={800} color={statusTextColor(d.status)}>{readiness.pct}%</Typography>
          <Box sx={{ flex: 1, minWidth: 220 }}>
            <LinearProgress variant="determinate" value={readiness.pct} color={statusBarColor(d.status)} sx={{ height: 8, borderRadius: 4 }} />
            <Typography variant="caption" color="text.secondary">
              {readiness.done} / {readiness.total} mandatory items · {readiness.outstanding.length} outstanding
            </Typography>
          </Box>
        </Stack>
        {/* Seven phases do not fit a phone or a half-width card (owner, 2026-11-26: the stepper was
            cut off). Each step keeps a minimum width and the row scrolls inside its own box, rather
            than squeezing labels until the first and last are clipped; labels wrap to two lines. */}
        <Box sx={{ overflowX: 'auto', pb: 1 }}>
          <Stepper nonLinear activeStep={phase - 1} alternativeLabel
            sx={{ minWidth: d.phases.length * 104, '& .MuiStep-root': { px: 0.5, minWidth: 104 } }}>
            {d.phases.map((p) => (
              <Step key={p.no} completed={p.no < d.phase}>
                <StepButton onClick={() => setPhase(p.no)} sx={{ py: 1 }}>
                  <Typography variant="caption" fontWeight={phase === p.no ? 800 : 500}
                    sx={{ display: 'block', lineHeight: 1.25, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    {p.no}. {p.name}
                  </Typography>
                </StepButton>
              </Step>
            ))}
          </Stepper>
        </Box>
      </Paper>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label={`Phase ${phase}`} />
        <Tab label="Audit Log" />
        <Tab label="Mandatory Items" />
      </Tabs>

      {tab === 0 && (
        <PhasePanel d={d} phase={phase} busy={busy} act={act} activities={activities}
          onActivities={setActivities} agencyId={agencyId} />
      )}
      {tab === 1 && <AuditPanel rows={audit} />}
      {tab === 2 && <MandatoryPanel d={d} />}
      <AddTaskDialog
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onCreated={load}
        onboardingId={agencyId}
        originLabel={agencyName}
        defaultTitle={`Onboarding follow-up: ${agencyName}`}
      />
    </Box>
  );
}

// ═══════════════════════════════════════════════════════════════
function PhasePanel(props: {
  d: OnbDetail; phase: number; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
  activities: OnbActivity[]; onActivities: (a: OnbActivity[]) => void;
}) {
  const { d, phase, busy, act, agencyId, activities, onActivities } = props;
  const locked = !!d.completedAt;

  const toggle = (key: string, done: boolean) =>
    act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/checklist`, { key, done }));

  const items = d.checklist.filter((i) => i.phase === phase);

  return (
    <Stack spacing={2}>
      {phase === 1 && <Phase1 d={d} busy={busy} act={act} agencyId={agencyId} />}
      {phase >= 2 && phase <= 6 && (
        <ChecklistSections items={items} disabled={busy || locked} onToggle={toggle} />
      )}
      {phase === 2 && <PhaseForm d={d} phase={2} busy={busy} act={act} agencyId={agencyId}
        fields={[['groupName', 'Group Name'], ['groupLink', 'LINE Group Link'], ['createdDate', 'Created Date']]} />}
      {phase === 3 && <PhaseForm d={d} phase={3} busy={busy} act={act} agencyId={agencyId}
        fields={[['venioAgencyId', 'Venio Agency ID'], ['meetingSummary', 'Meeting Summary'], ['agencyNeeds', 'Agency Needs'],
          ['opportunities', 'Opportunities'], ['potentialCustomers', 'Potential Customers']]} multiline={['meetingSummary', 'agencyNeeds', 'opportunities', 'potentialCustomers']} />}
      {phase === 4 && <PhaseForm d={d} phase={4} busy={busy} act={act} agencyId={agencyId}
        fields={[['sharedDate', 'Shared Date'], ['sharedBy', 'Shared By'], ['channel', 'Communication Channel']]} />}
      {phase === 5 && <AgreementPanel d={d} busy={busy} act={act} agencyId={agencyId} />}
      {phase === 6 && <PhaseForm d={d} phase={6} busy={busy} act={act} agencyId={agencyId}
        fields={[['visitDate', 'Visit Date'], ['visitedBy', 'Visited By'], ['officeLocation', 'Agency Office Location'],
          ['purpose', 'Purpose'], ['presentationQuality', 'Project Presentation Quality'], ['notes', 'Internal Notes']]}
        multiline={['purpose', 'notes']} />}
      {phase === 7 && (
        <>
          <RelationshipSchedule d={d} activities={activities} />
          <ActivityForm agencyId={agencyId} disabled={!d.can.editActivity || locked} onAdded={onActivities} />
          <ActivityList rows={activities} />
          <CompletionPanel d={d} busy={busy} act={act} agencyId={agencyId} />
        </>
      )}
    </Stack>
  );
}

// ── Phase 1 — profile + documents + bank ───────────────────────
function Phase1({ d, busy, act, agencyId }: {
  d: OnbDetail; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
}) {
  const profile = d.mandatory.items.filter((i) => i.group === 'A. Agency Profile');
  return (
    <>
      <Paper sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={1}>
          <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Section 1 — Agency Profile</Typography>
          <Chip size="small" label={`${profile.filter((i) => i.required && i.done).length} / ${profile.filter((i) => i.required).length}`} />
        </Stack>
        <Alert severity="info" sx={{ mb: 1.5 }}>
          These are the same fields as the Add Agency form. The mandatory rules come from{' '}
          <code>missingAgencyProfile()</code> on the API — onboarding reuses that one definition rather than
          keeping a second list. Edit them on the agency record.
        </Alert>
        <Grid container spacing={1}>
          {profile.map((i) => (
            <Grid item xs={12} sm={6} md={4} key={i.key}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip size="small" color={!i.required ? 'default' : i.done ? 'success' : 'error'}
                  label={!i.required ? 'n/a' : i.done ? 'OK' : 'Missing'} sx={{ minWidth: 68 }} />
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} noWrap>{i.label}</Typography>
                  {i.conditional && <Typography variant="caption" color="text.secondary">{i.conditional}</Typography>}
                </Box>
              </Stack>
            </Grid>
          ))}
        </Grid>
      </Paper>

      <DocumentsPanel d={d} busy={busy} act={act} agencyId={agencyId} />
      <BankPanel d={d} busy={busy} act={act} agencyId={agencyId} />
    </>
  );
}

function DocumentsPanel({ d, busy, act, agencyId }: {
  d: OnbDetail; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState('');
  const locked = !!d.completedAt;

  const pick = (docKey: string) => { setTarget(docKey); fileRef.current?.click(); };
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !target) return;
    const fd = new FormData();
    fd.append('file', f);
    act(() => api.post<OnbDetail>(`/agency-onboarding/${agencyId}/documents/${target}`, fd));
  };

  const [rejectKey, setRejectKey] = useState<string | null>(null);
  const send = (docKey: string, status: 'verified' | 'rejected', note: string) =>
    act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/documents/${docKey}/verify`, { status, note }));

  const verify = (docKey: string, status: 'verified' | 'rejected') => {
    // Rejecting needs a reason; the dialog's Cancel leaves the document as it was.
    if (status === 'rejected') { setRejectKey(docKey); return; }
    send(docKey, status, '');
  };

  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1}>Document Verification</Typography>
      <Alert severity="warning" sx={{ mb: 1.5 }}>
        The person who uploads a document cannot verify it — a second reviewer must confirm.
        Every verification records Verified By and Verified At in the audit log.
      </Alert>
      <input type="file" ref={fileRef} hidden onChange={onFile} accept=".pdf,.jpg,.jpeg,.png" />
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
            <TableCell>Document</TableCell><TableCell>Status</TableCell>
            <TableCell>File</TableCell><TableCell>Verified by</TableCell><TableCell align="right">Actions</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {d.documents.map((doc) => (
              <TableRow key={doc.key}>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{doc.label}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {doc.requirement === 'always' ? 'Mandatory'
                      : doc.requirement === 'owner_personal' ? 'Mandatory for a personal account' : 'Optional'}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Chip size="small" color={statusColor(doc.status)} label={statusLabel(doc.status)} />
                </TableCell>
                <TableCell>
                  {doc.hasFile ? (
                    <Button size="small" startIcon={<VisibilityIcon />}
                      onClick={() => openAuthedFile(`/agency-onboarding/${agencyId}/documents/${doc.key}/download`)}>
                      View
                    </Button>
                  ) : <Typography variant="caption" color="text.secondary">—</Typography>}
                </TableCell>
                <TableCell>
                  {doc.verifiedBy
                    ? <><Typography variant="body2">{doc.verifiedBy}</Typography>
                      <Typography variant="caption" color="text.secondary">{fmtDateTime(doc.verifiedAt)}</Typography>
                      {doc.verifyNote && <Typography variant="caption" color="error.main" display="block">{doc.verifyNote}</Typography>}</>
                    : <Typography variant="caption" color="text.secondary">—</Typography>}
                </TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    {d.can.uploadDocument && !locked && (
                      <Button size="small" startIcon={<UploadFileIcon />} disabled={busy} onClick={() => pick(doc.key)}>Upload</Button>
                    )}
                    {d.can.verifyDocument && !locked && doc.hasFile && (
                      <Tooltip title={doc.canVerify ? '' : 'You uploaded this document — a second reviewer must verify it'}>
                        <span>
                          <Button size="small" color="success" disabled={busy || !doc.canVerify} onClick={() => verify(doc.key, 'verified')}>Verify</Button>
                        </span>
                      </Tooltip>
                    )}
                    {d.can.verifyDocument && !locked && doc.hasFile && (
                      <Button size="small" color="error" disabled={busy || !doc.canVerify} onClick={() => verify(doc.key, 'rejected')}>Reject</Button>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>

      <ReasonDialog
        open={!!rejectKey}
        title="Reject this document?"
        label="Reason for rejection"
        description="The reason is kept in the audit log."
        required
        confirmLabel="Reject"
        destructive
        onCancel={() => setRejectKey(null)}
        onConfirm={(note) => { const key = rejectKey; setRejectKey(null); if (key) send(key, 'rejected', note); }}
      />
    </Paper>
  );
}

function BankPanel({ d, busy, act, agencyId }: {
  d: OnbDetail; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
}) {
  const [form, setForm] = useState({
    accountType: d.bank?.accountType ?? '',
    bankName: d.bank?.bankName ?? '',
    accountName: d.bank?.accountName ?? '',
    accountNumber: '',
  });
  const locked = !!d.completedAt;
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Bank Information</Typography>
        {d.bank?.verifiedAt && <Chip size="small" color="success" label={`Verified ${fmtDate(d.bank.verifiedAt)}`} />}
      </Stack>

      {!d.can.editBank && (
        <Alert severity="info" icon={<LockIcon />} sx={{ mb: 1.5 }}>
          Bank details can only be edited by a System Admin. The account number is masked for everyone else.
        </Alert>
      )}
      {form.accountType === 'owner_personal' && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          Personal account selected — an Authorization Letter becomes mandatory. Commission may only be paid
          into an owner&apos;s personal account with a signed letter authorising it.
        </Alert>
      )}

      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={6} md={3}>
          <TextField select fullWidth size="small" label="Account Type" value={form.accountType}
            disabled={!d.can.editBank || locked} onChange={set('accountType')}>
            <MenuItem value="">—</MenuItem>
            <MenuItem value="company">Company Account</MenuItem>
            <MenuItem value="owner_personal">Owner Personal Account</MenuItem>
          </TextField>
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <TextField fullWidth size="small" label="Bank" value={form.bankName} disabled={!d.can.editBank || locked} onChange={set('bankName')} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <TextField fullWidth size="small" label="Account Name" value={form.accountName} disabled={!d.can.editBank || locked} onChange={set('accountName')} />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <TextField fullWidth size="small" label="Account Number" value={form.accountNumber}
            placeholder={d.bank?.accountNumber ?? ''} disabled={!d.can.editBank || locked} onChange={set('accountNumber')}
            helperText={d.bank?.accountNumber ? `On file: ${d.bank.accountNumber}` : ' '} />
        </Grid>
      </Grid>

      <Stack direction="row" spacing={1} mt={1.5}>
        {d.can.editBank && !locked && (
          <Button variant="contained" size="small" disabled={busy}
            onClick={() => act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/bank`, {
              ...form, accountNumber: form.accountNumber || undefined,
            }))}>
            Save bank details
          </Button>
        )}
        {d.can.verifyBank && !locked && (
          <Button variant="outlined" size="small" color="success" disabled={busy}
            onClick={() => act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/bank/verify`, {}))}>
            Mark verified
          </Button>
        )}
      </Stack>
    </Paper>
  );
}

// ── checklist ──────────────────────────────────────────────────
function ChecklistSections({ items, disabled, onToggle }: {
  items: OnbChecklistItem[]; disabled: boolean; onToggle: (key: string, done: boolean) => void;
}) {
  const sections = useMemo(() => {
    const m = new Map<string, OnbChecklistItem[]>();
    for (const it of items) {
      const s = it.section ?? 'Checklist';
      m.set(s, [...(m.get(s) ?? []), it]);
    }
    return [...m.entries()];
  }, [items]);

  return (
    <>
      {sections.map(([section, list]) => {
        const req = list.filter((i) => i.mandatory);
        return (
          <Paper key={section} sx={{ p: 2, borderRadius: 3 }}>
            <Stack direction="row" alignItems="center" spacing={1} mb={0.5}>
              <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>{section}</Typography>
              {req.length > 0 && <Chip size="small" label={`${req.filter((i) => i.done).length} / ${req.length} required`} />}
            </Stack>
            <Grid container>
              {list.map((it) => (
                <Grid item xs={12} sm={6} key={it.key}>
                  <FormControlLabel
                    control={<Checkbox size="small" checked={it.done} disabled={disabled}
                      onChange={(e) => onToggle(it.key, e.target.checked)} />}
                    label={
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Typography variant="body2" sx={{ color: it.done ? 'text.disabled' : 'text.primary' }}>{it.label}</Typography>
                        {it.mandatory && <Chip size="small" color="primary" variant="outlined" label="required" sx={{ height: 18, fontSize: 10 }} />}
                      </Stack>
                    }
                  />
                </Grid>
              ))}
            </Grid>
          </Paper>
        );
      })}
    </>
  );
}

// ── generic per-phase form ─────────────────────────────────────
function PhaseForm({ d, phase, busy, act, agencyId, fields, multiline = [] }: {
  d: OnbDetail; phase: number; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
  fields: [string, string][]; multiline?: string[];
}) {
  const saved = (d.data?.[`phase${phase}`] ?? {}) as Record<string, string>;
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map(([k]) => [k, String(saved[k] ?? '')])));
  const locked = !!d.completedAt;

  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1.5}>Phase {phase} details</Typography>
      <Grid container spacing={1.5}>
        {fields.map(([k, label]) => (
          <Grid item xs={12} md={multiline.includes(k) ? 6 : 4} key={k}>
            <TextField fullWidth size="small" label={label} value={form[k] ?? ''} disabled={locked}
              multiline={multiline.includes(k)} minRows={multiline.includes(k) ? 3 : undefined}
              onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
          </Grid>
        ))}
      </Grid>
      {!locked && (
        <Button variant="contained" size="small" sx={{ mt: 1.5 }} disabled={busy}
          onClick={() => act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/phase/${phase}`, form))}>
          Save
        </Button>
      )}
      <Typography variant="caption" color="text.secondary" display="block" mt={1}>
        Editing these notes does not reset the Waiting Agency counter — only uploading a document or
        ticking a checklist item counts as progress.
      </Typography>
    </Paper>
  );
}

// ── Phase 5 — agreement ────────────────────────────────────────
function AgreementPanel({ d, busy, act, agencyId }: {
  d: OnbDetail; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const stage = d.agreement?.stage ?? 'not_started';
  const idx = AGREEMENT_STAGES.findIndex((s) => s.key === stage);
  const locked = !!d.completedAt;

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    act(() => api.post<OnbDetail>(`/agency-onboarding/${agencyId}/agreement/file`, fd));
  };

  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1.5}>Agreement Status</Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={2}>
        {AGREEMENT_STAGES.map((s, i) => (
          <Chip key={s.key} label={s.label} size="small"
            color={i < idx ? 'success' : i === idx ? 'warning' : 'default'}
            variant={i <= idx ? 'filled' : 'outlined'}
            onClick={d.can.editAgreement && !locked && !busy
              ? () => act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/agreement`, { stage: s.key }))
              : undefined} />
        ))}
      </Stack>

      <input type="file" ref={fileRef} hidden onChange={onFile} accept=".pdf,.jpg,.jpeg,.png" />
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        {d.agreement?.fileName && (
          <Button size="small" startIcon={<VisibilityIcon />}
            onClick={() => openAuthedFile(`/agency-onboarding/${agencyId}/documents/signed_agreement/download`)}>
            {d.agreement.fileName}
          </Button>
        )}
        {d.can.editAgreement && !locked && (
          <Button size="small" startIcon={<UploadFileIcon />} disabled={busy} onClick={() => fileRef.current?.click()}>
            Upload signed agreement
          </Button>
        )}
        {d.can.verifyAgreement && !locked && (
          <Button size="small" color="success" variant="outlined" disabled={busy}
            onClick={() => act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/agreement/verify`, {}))}>
            Verify agreement
          </Button>
        )}
        {d.agreement?.verifiedAt && <Chip size="small" color="success" label={`Verified ${fmtDate(d.agreement.verifiedAt)}`} />}
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" mt={1}>
        Verified By and Verified At are recorded on every status change and kept in the audit log.
      </Typography>
    </Paper>
  );
}

// ── Phase 7 ────────────────────────────────────────────────────
const SCHEDULE = [
  { key: 'Visit', label: 'Agency Visit', target: 2 },
  { key: 'Call', label: 'Agency Call', target: 4 },
  { key: 'Material Update', label: 'Material Update', target: 4 },
];

function RelationshipSchedule({ d, activities }: { d: OnbDetail; activities: OnbActivity[] }) {
  const month = new Date().getMonth();
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of activities) {
      if (new Date(a.createdAt).getMonth() !== month) continue;
      m[a.type] = (m[a.type] ?? 0) + 1;
    }
    return m;
  }, [activities, month]);

  return (
    <Paper sx={{ p: 2, borderRadius: 3, overflowX: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Relationship Schedule</Typography>
        <Typography variant="caption" color="text.secondary">
          {d.completedAt ? 'Active' : 'Starts once onboarding completes'}
        </Typography>
      </Stack>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
          <TableCell>Activity</TableCell><TableCell>Target</TableCell>
          <TableCell>Completed</TableCell><TableCell sx={{ width: 200 }}>Progress</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {SCHEDULE.map((s) => {
            const done = counts[s.key] ?? 0;
            const pct = Math.min(100, Math.round((done / s.target) * 100));
            return (
              <TableRow key={s.key}>
                <TableCell sx={{ fontWeight: 600 }}>{s.label}</TableCell>
                <TableCell>{s.target}</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>{done}</TableCell>
                <TableCell>
                  <LinearProgress variant="determinate" value={pct} color={done >= s.target ? 'success' : 'warning'}
                    sx={{ height: 7, borderRadius: 4 }} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <Typography variant="caption" color="text.secondary" display="block" mt={1}>
        Standing rule: 2 agency visits and 4 calls per month, materials weekly.
      </Typography>
    </Paper>
  );
}

function ActivityForm({ agencyId, disabled, onAdded }: {
  agencyId: string; disabled: boolean; onAdded: (a: OnbActivity[]) => void;
}) {
  const [form, setForm] = useState({ type: 'Visit', notes: '', customerName: '', value: '', nextFollowUp: '' });
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (form.value && Number(form.value) < 0) { toast.error('Opportunity Value cannot be negative'); return; }
    setBusy(true);
    try {
      const r = await api.post<OnbActivity[]>(`/agency-onboarding/${agencyId}/activities`, {
        ...form, value: form.value ? Number(form.value) : undefined,
        nextFollowUp: form.nextFollowUp || undefined,
      });
      onAdded(r.data ?? []);
      setForm({ type: 'Visit', notes: '', customerName: '', value: '', nextFollowUp: '' });
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1.5}>Add Agency Activity</Typography>
      <Grid container spacing={1.5}>
        <Grid item xs={12} sm={4}>
          <TextField select fullWidth size="small" label="Activity Type" value={form.type} disabled={disabled}
            onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {ACTIVITY_TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
          </TextField>
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField fullWidth size="small" label="Related Customer" value={form.customerName} disabled={disabled}
            onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
        </Grid>
        <Grid item xs={6} sm={2}>
          <TextField fullWidth size="small" label="Opportunity Value" type="number" inputProps={{ min: 0 }} value={form.value} disabled={disabled}
            onChange={(e) => setForm({ ...form, value: e.target.value })} />
        </Grid>
        <Grid item xs={6} sm={2}>
          <TextField fullWidth size="small" label="Next Follow-up" type="date" InputLabelProps={{ shrink: true }}
            value={form.nextFollowUp} disabled={disabled} onChange={(e) => setForm({ ...form, nextFollowUp: e.target.value })} />
        </Grid>
        <Grid item xs={12}>
          <TextField fullWidth size="small" label="Notes" multiline minRows={2} value={form.notes} disabled={disabled}
            onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Grid>
      </Grid>
      <Button variant="contained" size="small" sx={{ mt: 1.5 }} disabled={disabled || busy} onClick={submit}>Add Activity</Button>
    </Paper>
  );
}

function ActivityList({ rows }: { rows: OnbActivity[] }) {
  if (!rows.length) return null;
  return (
    <Paper sx={{ p: 2, borderRadius: 3, overflowX: 'auto' }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1}>Activity History</Typography>
      <Table size="small">
        <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
          <TableCell>When</TableCell><TableCell>Type</TableCell><TableCell>Customer</TableCell>
          <TableCell>Value</TableCell><TableCell>Notes</TableCell><TableCell>By</TableCell>
        </TableRow></TableHead>
        <TableBody>
          {rows.map((a) => (
            <TableRow key={a.id}>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(a.createdAt)}</TableCell>
              <TableCell><Chip size="small" label={a.type} /></TableCell>
              <TableCell>{a.customerName || '—'}</TableCell>
              <TableCell>{a.value ? formatMoney(a.value) : '—'}</TableCell>
              <TableCell>{a.notes || '—'}</TableCell>
              {/* createdById is a USER id (agency-onboarding.service `activities` names it from prisma.user). */}
              <TableCell><StaffName name={a.createdByName} userId={(a as { createdById?: string | null }).createdById} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Paper>
  );
}

function CompletionPanel({ d, busy, act, agencyId }: {
  d: OnbDetail; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
}) {
  const out = d.mandatory.outstanding;
  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="subtitle1" fontWeight={800} mb={1}>Completion</Typography>
      <Stack direction="row" spacing={2} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
        <Typography variant="h4" fontWeight={800} color={out.length ? 'warning.main' : 'success.main'}>{d.mandatory.pct}%</Typography>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <LinearProgress variant="determinate" value={d.mandatory.pct} color={out.length ? 'warning' : 'success'} sx={{ height: 8, borderRadius: 4 }} />
          <Typography variant="caption" color="text.secondary">
            {out.length
              ? `${out.length} required item(s) remaining before this agency can be completed`
              : 'All mandatory items are complete'}
          </Typography>
        </Box>
      </Stack>

      {out.slice(0, 8).map((i) => (
        <Alert key={i.key} severity="error" sx={{ mb: 0.5, py: 0 }}>{i.label}</Alert>
      ))}
      {out.length > 8 && <Typography variant="caption" color="text.secondary">…and {out.length - 8} more</Typography>}

      <Divider sx={{ my: 2 }} />
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
        <Button variant="contained" color="success" disabled={!d.canComplete || busy}
          onClick={() => act(() => api.post<OnbDetail>(`/agency-onboarding/${agencyId}/complete`, {}))}>
          Complete Onboarding
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 460 }}>
          Stays disabled until every mandatory item is verified — completion is calculated, never set by hand,
          and only a Manager or above can press it. The server checks both again on the click.
        </Typography>
      </Stack>
    </Paper>
  );
}

// ── audit + mandatory tabs ─────────────────────────────────────
function AuditPanel({ rows }: { rows: OnbAuditRow[] }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3, overflowX: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} mb={1}>
        <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Audit Log</Typography>
        <Typography variant="caption" color="text.secondary">{rows.length} entries · permanent, cannot be edited or deleted</Typography>
      </Stack>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No activity recorded yet</Typography>
      ) : (
        <Table size="small">
          <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
            <TableCell>When</TableCell><TableCell>Who</TableCell><TableCell>Action</TableCell>
            <TableCell>Field</TableCell><TableCell>Before</TableCell><TableCell>After</TableCell>
          </TableRow></TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.at)}</TableCell>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>{r.who}</Typography>
                  <Typography variant="caption" color="text.secondary">{r.role.replace(/_/g, ' ')}</Typography>
                </TableCell>
                <TableCell><Chip size="small" color={statusColor(r.kind)} label={statusLabel(r.kind)} /></TableCell>
                <TableCell>{r.field}</TableCell>
                <TableCell><Typography variant="caption" color="text.secondary">{String(r.before ?? '—')}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontWeight={600}>{String(r.after ?? '—')}</Typography></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Paper>
  );
}

function MandatoryPanel({ d }: { d: OnbDetail }) {
  const groups = useMemo(() => {
    const m = new Map<string, typeof d.mandatory.items>();
    for (const i of d.mandatory.items) m.set(i.group, [...(m.get(i.group) ?? []), i]);
    return [...m.entries()];
  }, [d.mandatory.items]);

  return (
    <Stack spacing={2}>
      <Alert severity="info">
        The divisor is not fixed — it is calculated per agency, between 34 and 41 items.
        New Agency removes 3, a Non-Physical office removes 2, &quot;No Have&quot; relationship removes 1,
        and a company bank account removes 1. This agency needs <b>{d.mandatory.total}</b>.
      </Alert>
      {groups.map(([group, list]) => (
        <Paper key={group} sx={{ p: 2, borderRadius: 3, overflowX: 'auto' }}>
          <Stack direction="row" alignItems="center" spacing={1} mb={1}>
            <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>{group}</Typography>
            <Chip size="small" label={`${list.filter((i) => i.required && i.done).length} / ${list.filter((i) => i.required).length}`} />
          </Stack>
          <Table size="small">
            <TableBody>
              {list.map((i) => (
                <TableRow key={i.key}>
                  <TableCell sx={{ fontWeight: 600 }}>{i.label}</TableCell>
                  <TableCell sx={{ width: 120 }}>
                    <Chip size="small" color={!i.required ? 'default' : i.done ? 'success' : 'error'}
                      label={!i.required ? 'Not required' : i.done ? 'Done' : 'Missing'} />
                  </TableCell>
                  <TableCell sx={{ width: 320 }}>
                    <Typography variant="caption" color={i.conditional ? 'warning.main' : 'text.secondary'}>
                      {i.conditional ?? 'Always mandatory'}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      ))}
    </Stack>
  );
}
