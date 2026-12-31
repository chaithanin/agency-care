import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Alert, Avatar, Badge, Box, Button, ButtonBase, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControlLabel, Grid, IconButton, LinearProgress, MenuItem, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import EventAvailableRoundedIcon from '@mui/icons-material/EventAvailableRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import { useAuth } from '../../auth/AuthContext';
import { can as hasRole } from '../../auth/roleAccess';
import { businessToday } from '../../utils/today';
import RecordChat from '../RecordChat';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import VisibilityIcon from '@mui/icons-material/Visibility';
import LockIcon from '@mui/icons-material/Lock';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AddTaskIcon from '@mui/icons-material/AddTask';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import AddTaskDialog from '../AddTaskDialog';
import AddAgencyDialog from '../AddAgencyDialog';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { profileValue } from '../../utils/onboardingProfile';
import { api, errMsg } from '../../api/client';
import { usePageState } from '../../hooks/usePageState';
import { toast } from '../toast';
import { statusColor, statusLabel } from '../../utils/status';
import { formatDate as fmtDate, formatDateTime as fmtDateTime, formatMoney } from '../../utils/format';
import { openAuthedFile } from '../../utils/download';
import LoadError from '../LoadError';
import StaffName from '../StaffName';
import ReasonDialog from '../ReasonDialog';
import { errText } from './OnboardingDashboard';
import OnboardingParticipants from './OnboardingParticipants';
import OnboardingSellerDialog from './OnboardingSellerDialog';
import ChecklistTopicsDialog from './ChecklistTopicsDialog';
import OnboardingAgencyPanel, { GiveMaterialsPanel, OnboardingChatLinks } from './OnboardingAgencyPanel';
import {
  ACTIVITY_TYPES, AGREEMENT_STAGES, OnbActivity,
  OnbAuditRow, OnbChecklistItem, OnbDetail, statusBarColor, statusTextColor,
} from './types';

export default function OnboardingDetail({ agencyId, onBack }: { agencyId: string; onBack: () => void }) {
  const [d, setD] = useState<OnbDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState(1);
  const { hash } = useLocation();
  // 0 = phases, 1 = audit log, 2 = mandatory items, 3 = chat (a notification's link ends in #chat),
  // 4 = the agency: its info and activities (2026-12-15)
  const [tab, setTab] = usePageState('onboardingDetail.tab', hash === '#chat' ? 3 : 0); // kept for Back and Forward (owner, 2026-12-26)
  const { user } = useAuth();
  const [planOpen, setPlanOpen] = useState(false);
  const [sellerOpen, setSellerOpen] = useState(false);
  const [topicsOpen, setTopicsOpen] = useState(false);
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
  // the same, without the page going blank: after a chat message
  const refresh = useCallback(() => {
    api.get<OnbDetail>(`/agency-onboarding/${agencyId}`).then((r) => setD(r.data)).catch(() => {});
  }, [agencyId]);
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
  const refreshAudit = () => {
    api.get<OnbAuditRow[]>(`/agency-onboarding/${agencyId}/audit`).then((x) => setAudit(x.data ?? [])).catch(() => {});
  };

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!d) return error
    ? <LoadError what="this onboarding record" error={error} onRetry={load} />
    : <Alert severity="error">Onboarding not found</Alert>;

  const agencyName = String(d.agency.name ?? '');
  const readiness = d.mandatory;
  const mine = !!user?.id && user.id === d.sellerUserId;
  // POST /visits/plans: the seller for themselves; admins and closers for anybody (its @Roles)
  const mayPlan = !!d.seller && !d.completedAt && (mine || hasRole(user, ['admin', 'super_admin', 'closer']));
  const last = d.lastEvent;

  return (
    <Box>
      <Stack direction="row" alignItems="flex-start" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Tooltip title="Back to onboarding list">
          <IconButton onClick={onBack} size="small" aria-label="Back to onboarding list"><ArrowBackIcon /></IconButton>
        </Tooltip>
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="h5" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{agencyName}</Typography>
          <Typography variant="caption" color="text.secondary">{String(d.agency.code ?? '')}</Typography>
          {/* The seller and whoever put them there, with their faces, and the last thing that happened
              and by whom (owner, 2026-12-10). `seller` is an EMPLOYEE id; the others are logins. */}
          <Stack direction="row" spacing={2} rowGap={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 150 }}>
              <StaffName name={d.seller?.name ?? null} employeeId={d.seller?.id} size={36} bold sub="Seller" />
              {/* Managers only, the same `reassign` the server checks; kept in the History as Assigned Seller (2026-12-15). */}
              {d.can?.reassign && !d.completedAt && (
                <Tooltip title={d.seller ? 'Give this onboarding to another seller' : 'Give this onboarding a seller'}>
                  <Button size="small" startIcon={<SwapHorizRoundedIcon />} onClick={() => setSellerOpen(true)}>
                    {d.seller ? 'Reassign' : 'Assign'}
                  </Button>
                </Tooltip>
              )}
            </Stack>
            {d.assignedBy && (
              <Box sx={{ minWidth: 150 }}>
                <StaffName name={d.assignedBy.name} userId={d.assignedBy.userId} size={36} bold
                  sub={d.assignedBy.via === 'started' ? 'Started it' : 'Assigned by'} />
              </Box>
            )}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, maxWidth: 420 }}>
              {last?.by && <StaffName name={last.by.name} userId={last.by.userId} size={28} dense />}
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                  {last ? last.text : 'No activity yet'}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Last activity{last?.by?.name ? ` by ${last.by.name}` : ''} · {fmtDateTime(last?.at ?? d.lastActivityAt)}
                </Typography>
              </Box>
            </Stack>
          </Stack>
          {/* FR13 — who else took part. Sits under the primary seller so the two read together. */}
          <OnboardingParticipants
            agencyId={agencyId}
            participants={d.participants ?? []}
            primarySellerId={d.seller?.id ?? null}
            canEdit={!!d.can?.reassign}
            onSaved={load}
          />
          {/* the agency's LINE, WhatsApp and Inbox chats, one click each (2026-12-15) */}
          <OnboardingChatLinks agencyId={agencyId} d={d} />
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip color={statusColor(d.status)} label={statusLabel(d.status)} />
          {/* FR13 - "tasks have an explicit responsible assignee and due date". An onboarding had
              no way to raise one at all, so a request made during the session lived in the notes. */}
          <Button size="small" variant="outlined" startIcon={<AddTaskIcon />} onClick={() => setFollowUpOpen(true)}>
            Follow-up task
          </Button>
          {mayPlan && (
            <Tooltip title="Put this onboarding in the seller's plan of a day: it shows on their Agency Matrix and calendar">
              <Button size="small" variant="outlined" startIcon={<EventAvailableRoundedIcon />} onClick={() => setPlanOpen(true)}>
                Add to plan
              </Button>
            </Tooltip>
          )}
          <Badge color="error" badgeContent={d.openQuestions} invisible={!d.openQuestions}>
            <Button size="small" variant="contained" startIcon={<ForumRoundedIcon />} onClick={() => setTab(3)}>
              {mine || !d.seller ? 'Chat' : 'Message seller'}
            </Button>
          </Badge>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {d.completedAt && (
        <Alert icon={<CheckCircleIcon />} severity="success" sx={{ mb: 2 }}>
          Agency successfully onboarded — completed {fmtDate(d.completedAt)}. It now moves to Relationship Maintenance.
        </Alert>
      )}

      <Paper sx={{ p: 2, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={2} alignItems="center" mb={2} flexWrap="wrap" useFlexGap>
          <Typography variant="h4" fontWeight={800} color={statusTextColor(d.status)}>{readiness.pct}%</Typography>
          <Box sx={{ flex: 1, minWidth: 200 }}>
            <LinearProgress variant="determinate" value={readiness.pct} color={statusBarColor(d.status)} sx={{ height: 8, borderRadius: 4 }} />
            <Typography variant="caption" color="text.secondary">
              {readiness.done} / {readiness.total} mandatory items · {readiness.outstanding.length} outstanding
            </Typography>
          </Box>
        </Stack>
        <PhaseTracker d={d} current={phase} onPick={(n) => { setPhase(n); setTab(0); }} />
      </Paper>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab label={`Phase ${phase}`} />
        <Tab label="Audit Log" />
        <Tab label="Mandatory Items" />
        <Tab label={d.openQuestions ? `Chat (${d.openQuestions} waiting)` : 'Chat'} />
        <Tab label="Agency" />
      </Tabs>

      {tab === 0 && (
        <PhasePanel d={d} phase={phase} busy={busy} act={act} activities={activities}
          onActivities={setActivities} agencyId={agencyId}
          onEditTopics={d.can?.editChecklist ? () => setTopicsOpen(true) : undefined} />
      )}
      {tab === 1 && <AuditPanel rows={audit} />}
      {tab === 2 && <MandatoryPanel d={d} />}
      {tab === 3 && (
        // a message from anybody but the seller is a task of the seller until they answer it here
        <RecordChat type="agency_onboarding" id={agencyId} to={d.seller?.name ?? null} onChanged={refresh} />
      )}
      {tab === 4 && <OnboardingAgencyPanel d={d} />}
      {sellerOpen && (
        <OnboardingSellerDialog agencyId={agencyId} agencyName={agencyName} current={d.seller}
          onClose={() => setSellerOpen(false)}
          onSaved={(next) => { setSellerOpen(false); setD(next); refreshAudit(); toast.success(`${next.seller?.name ?? 'The seller'} now has this onboarding`); }} />
      )}
      <ChecklistTopicsDialog open={topicsOpen} startPhase={phase}
        onClose={(changed) => { setTopicsOpen(false); if (changed) refresh(); }} />
      {planOpen && d.seller && (
        <AddToPlanDialog agencyId={agencyId} agencyName={agencyName} d={d} onClose={() => setPlanOpen(false)} />
      )}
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
type PhaseState = 'done' | 'current' | 'started' | 'todo';
const PHASE_STATE: Record<PhaseState, { label: string; color: string }> = {
  done: { label: 'Done', color: 'success.main' },
  current: { label: 'Current', color: 'primary.main' },
  started: { label: 'Started', color: 'warning.main' },
  todo: { label: 'Not started', color: 'text.secondary' },
};

/**
 * The seven phases, each with its number, its whole name and its state (owner, 2026-12-10: "cannot see
 * the data information clearly"). This replaced an MUI Stepper with `alternativeLabel` inside a box
 * that scrolled sideways. StepButton pulls itself outwards with negative margins (-24px -16px), and a
 * box that scrolls on one axis clips on both, so the circles were cut off at the top, the labels at the
 * bottom, and the scrollbar sat across them as a grey bar.
 *
 * A grid that wraps instead: as many tiles to a row as fit (at least 120px each - seven on a desktop
 * with the side menu open, two on a phone), never sideways, no negative margins, no fixed heights.
 */
function PhaseTracker({ d, current, onPick }: { d: OnbDetail; current: number; onPick: (n: number) => void }) {
  return (
    <Box role="tablist" aria-label="Onboarding phases"
      sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
      {d.phases.map((p) => {
        const req = d.mandatory.items.filter((i) => i.required && i.phase === p.no);
        const done = req.filter((i) => i.done).length;
        const state: PhaseState = d.completedAt ? 'done'
          : req.length ? (done === req.length ? 'done' : p.no === d.phase ? 'current' : done ? 'started' : 'todo')
            : p.no < d.phase ? 'done' : p.no === d.phase ? 'current' : 'todo';
        const meta = PHASE_STATE[state];
        const picked = current === p.no;
        return (
          <ButtonBase key={p.no} role="tab" aria-selected={picked} onClick={() => onPick(p.no)}
            aria-label={`Phase ${p.no}, ${p.name}: ${meta.label}${req.length ? `, ${done} of ${req.length} mandatory items` : ''}`}
            sx={{
              display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 0.75,
              p: 1.25, borderRadius: 2, textAlign: 'left', minWidth: 0, height: '100%',
              border: '2px solid', borderColor: picked ? 'primary.main' : 'divider',
              bgcolor: picked ? 'action.selected' : 'background.paper',
              '&:hover': { bgcolor: 'action.hover' },
              '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }}>
            <Avatar sx={{
              width: 30, height: 30, fontSize: 14, fontWeight: 800,
              bgcolor: state === 'done' ? 'success.main' : state === 'current' ? 'primary.main' : 'grey.300',
              color: state === 'done' || state === 'current' ? '#fff' : 'text.primary',
            }}>
              {state === 'done' ? <CheckRoundedIcon fontSize="small" /> : p.no}
            </Avatar>
            <Typography variant="body2" fontWeight={picked ? 800 : 700}
              sx={{ lineHeight: 1.3, overflowWrap: 'break-word', hyphens: 'auto', maxWidth: '100%' }}>
              {p.no}. {p.name}
            </Typography>
            <Typography variant="caption" fontWeight={700} sx={{ color: meta.color }}>
              {meta.label}{req.length ? ` · ${done}/${req.length}` : ''}
            </Typography>
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/**
 * Put the onboarding in the seller's plan of a day (owner, 2026-12-10: "to add to his plan of the day").
 * Through the ordinary plan route, as Add Visit does: a Visit Agency plan when they go to the office, a
 * New Agency report (Plan, Report, Next Action, no check-in) when the work is done from the desk. It is
 * marked as onboarding by its purpose and note, and shows on the Agency Matrix, the calendar and My Day.
 */
function AddToPlanDialog({ agencyId, agencyName, d, onClose }: { agencyId: string; agencyName: string; d: OnbDetail; onClose: () => void }) {
  const [day, setDay] = useState(businessToday());
  const [how, setHow] = useState<'visit' | 'desk'>('desk');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const phaseName = d.phases.find((p) => p.no === d.phase)?.name ?? '';
  const next = d.mandatory.outstanding[0]?.label ?? null;
  const note = `Onboarding · Phase ${d.phase} ${phaseName}${next ? ` · Next: ${next}` : ''}`;
  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.post('/visits/plans', {
        agencyId, employeeId: d.seller!.id, planDate: day, note, purpose: ['onboarding'],
        workflowTemplate: how === 'visit' ? 'routine_visit' : 'new_agency',
        actionType: how === 'visit' ? 'visit' : 'other',
      });
      toast.success(`Added to the plan of ${fmtDate(day)}. It shows on the Agency Matrix.`);
      onClose();
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle fontWeight={800}>Add to {d.seller?.name ?? 'the seller'}&apos;s plan</DialogTitle>
      <DialogContent>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Typography variant="body2" sx={{ mb: 1.5 }}>{agencyName}: {note}</Typography>
        <TextField type="date" label="Day" value={day} onChange={(e) => setDay(e.target.value)} fullWidth size="small"
          InputLabelProps={{ shrink: true }} sx={{ mb: 1.5 }} />
        <ToggleButtonGroup exclusive fullWidth size="small" value={how} onChange={(_, v) => v && setHow(v)}>
          <ToggleButton value="desk">From the desk</ToggleButton>
          <ToggleButton value="visit">Visit the office</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {how === 'visit' ? 'A Visit Agency plan: check-in with GPS and photo at the office.' : 'A New Agency report: plan, report and next action, no check-in.'}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !day} onClick={() => void save()}>Add to plan</Button>
      </DialogActions>
    </Dialog>
  );
}

function PhasePanel(props: {
  d: OnbDetail; phase: number; busy: boolean; agencyId: string;
  act: (fn: () => Promise<{ data: OnbDetail }>) => Promise<void>;
  activities: OnbActivity[]; onActivities: (a: OnbActivity[]) => void;
  /** Managers: the checklist topics editor (2026-12-15). */
  onEditTopics?: () => void;
}) {
  const { d, phase, busy, act, agencyId, activities, onActivities, onEditTopics } = props;
  const locked = !!d.completedAt;

  const toggle = (key: string, done: boolean) =>
    act(() => api.patch<OnbDetail>(`/agency-onboarding/${agencyId}/checklist`, { key, done }));

  // the topics managers keep: phases 2-6 always show theirs, 1 and 7 when a manager gave them some
  const items = d.checklist.filter((i) => i.phase === phase);
  const showChecklist = (phase >= 2 && phase <= 6) || items.length > 0;

  return (
    <Stack spacing={2}>
      {phase === 1 && <Phase1 d={d} busy={busy} act={act} agencyId={agencyId} />}
      {onEditTopics && (
        <Stack direction="row" justifyContent="flex-end">
          <Button size="small" startIcon={<TuneRoundedIcon />} onClick={onEditTopics}>Edit checklist topics</Button>
        </Stack>
      )}
      {showChecklist && (
        <ChecklistSections items={items} disabled={busy || locked} onToggle={toggle} />
      )}
      {/* Giving the agency its marketing package (Phase 4) and sales materials (Phase 6): the existing request flow. */}
      {phase === 4 && <GiveMaterialsPanel d={d} purpose="Onboarding: marketing package" />}
      {phase === 6 && <GiveMaterialsPanel d={d} purpose="Onboarding: sales materials" />}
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
  // Seen and changed here (owner, 2026-12-28: "update the data and the details of the agency from here …
  // everything is sync"): each item shows what the agency record holds, and Edit opens the agency's own
  // Add Agency form on its own route (PATCH /agencies/:id), so the agency page, the lists and this
  // checklist read the one record. A form box is plain state: Back leaves it (back-forward skill).
  const canEdit = !!d.can?.editProfile;
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [opening, setOpening] = useState(false);
  const openEditor = () => {
    setOpening(true);
    api.get(`/agencies/${agencyId}`)
      .then((r) => setEditing(r.data))
      .catch((e) => toast.error(`The agency could not be opened: ${errText(e)}`))
      .finally(() => setOpening(false));
  };
  const saved = () => {
    toast.success('Agency details saved on the agency record');
    void act(() => api.get<OnbDetail>(`/agency-onboarding/${agencyId}`));
  };
  return (
    <>
      <Paper sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={1} flexWrap="wrap" useFlexGap>
          <Typography variant="subtitle1" fontWeight={800} sx={{ flex: 1 }}>Section 1 — Agency Profile</Typography>
          <Chip size="small" label={`${profile.filter((i) => i.required && i.done).length} / ${profile.filter((i) => i.required).length}`} />
          {canEdit && (
            <Button size="small" variant="contained" startIcon={opening ? <CircularProgress size={14} color="inherit" /> : <EditRoundedIcon />}
              disabled={busy || opening} onClick={openEditor}>
              Edit agency details
            </Button>
          )}
        </Stack>
        <Alert severity="info" sx={{ mb: 1.5 }}>
          These are the agency&apos;s own details, the same fields as the Add Agency form.{' '}
          {canEdit
            ? 'Press Edit agency details (or a Missing item) to add or change them: they are saved on the agency record, so the agency page and this checklist always show the same.'
            : 'They are kept on the agency record; the agency’s seller, agency support or a manager can change them.'}
        </Alert>
        <Grid container spacing={1.5}>
          {profile.map((i) => {
            const value = profileValue(i.key, d.agency, (iso) => fmtDate(iso));
            const missing = i.required && !i.done;
            return (
              <Grid item xs={12} sm={6} md={4} key={i.key}>
                <Stack direction="row" spacing={1} alignItems="flex-start">
                  <Chip size="small" color={!i.required ? 'default' : i.done ? 'success' : 'error'}
                    label={!i.required ? 'n/a' : i.done ? 'OK' : 'Missing'} sx={{ minWidth: 68, mt: 0.25 }}
                    {...(missing && canEdit ? { onClick: openEditor, clickable: true } : {})} />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>{i.label}</Typography>
                    <Typography variant="body2" sx={{ wordBreak: 'break-word' }}
                      color={value ? 'text.primary' : missing ? 'error.main' : 'text.secondary'}>
                      {value ?? (missing ? 'Not filled in' : '—')}
                    </Typography>
                    {i.conditional && <Typography variant="caption" color="text.secondary" display="block">{i.conditional}</Typography>}
                  </Box>
                </Stack>
              </Grid>
            );
          })}
        </Grid>
      </Paper>
      {editing && (
        <AddAgencyDialog open editFor={editing as never} onClose={() => setEditing(null)} onSaved={saved} />
      )}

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

  if (!items.length) {
    return <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>No checklist topics on this phase.</Typography>;
  }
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
        The divisor is not fixed — it is calculated per agency, from its profile, its documents and the
        required checklist topics managers keep. New Agency removes 3, a Non-Physical office removes 2,
        &quot;No Have&quot; relationship removes 1, and a company bank account removes 1. This agency needs <b>{d.mandatory.total}</b>.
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
