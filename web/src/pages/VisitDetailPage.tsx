import { useEffect, useMemo, useRef, useState } from 'react';
import { mergeRoster, recordedAttendees, StaffRef } from '../utils/staffRoster';
import {
  Autocomplete,
  Box,
  Typography,
  Paper,
  Button,
  Stack,
  Chip,
  Alert,
  CircularProgress,
  Divider,
  TextField,
  MenuItem,
  FormGroup,
  FormControlLabel,
  FormControl,
  FormLabel,
  RadioGroup,
  Radio,
  Checkbox,
  ImageList,
  ImageListItem,
  Link as MuiLink,
  List,
  ListItem,
  ListItemText,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Tooltip,
  ButtonBase,
  Collapse,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import PhotoLibraryIcon from '@mui/icons-material/PhotoLibrary';
import LogoutIcon from '@mui/icons-material/Logout';
import AddTaskIcon from '@mui/icons-material/AddTask';
import EditIcon from '@mui/icons-material/Edit';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import EventBusyOutlinedIcon from '@mui/icons-material/EventBusyOutlined';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import AddAgencyDialog from '../components/AddAgencyDialog';
import VisitActivities from './VisitActivities';
import CameraCapture from '../components/CameraCapture';
import ConversationLogPanel from '../components/ConversationLogPanel';
import RequestHelpDialog from '../components/RequestHelpDialog';
import VisitWorkflowPanel, { WorkflowProgress } from '../components/VisitWorkflowPanel';
import WorkflowProgressBar from '../components/WorkflowProgressBar';
import VisitEntriesReview from '../components/VisitEntriesReview';
import WorkflowTemplateSelector from '../components/WorkflowTemplateSelector';
import NextActionSection, { nextActionVisible } from '../components/NextActionSection';
import RecordChat from '../components/RecordChat';
import FollowUpCard from '../components/FollowUpCard';
import FollowUpChip from '../components/FollowUpChip';
import FollowUpFields, { StillMissing } from '../components/FollowUpFields';
import FoldCard from '../components/FoldCard';
import VisitReportCard from '../components/VisitReportCard';
import { useFollowUpForm } from '../hooks/useFollowUpForm';
import { OPEN_PLAN_STATUSES, followUpWhen, type FollowUpView, type PlanFollowUps } from '../utils/followUp';
import { OFFICE_PURPOSES } from '../constants/purposes';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import ReasonDialog from '../components/ReasonDialog';
import Attachments from '../components/Attachments';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { can } from '../auth/roleAccess';
import StaffName from '../components/StaffName';
import CallOrTextChoice from '../components/CallOrTextChoice';
import { preselectCallOrText, type CallOrText } from '../utils/callOrText';
import { isReportOnly, planCategoryLabel, planTypeLabel } from '../utils/reportTypes';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

const fmtClock = (d: string) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

interface Photo { id: string; url: string; phase: string }
interface Checkin {
  id: string;
  checkinAt: string;
  checkOutAt?: string | null;
  durationMinutes?: number | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  gpsStatus: string;
  isMockGps?: boolean;
  contactName?: string | null;
  contactPosition?: string | null;
  contactPhone?: string | null;
  photos: Photo[];
}
interface Report { purposes: string[]; summary?: string; conversation?: string; problems?: string; actionPlan?: string; visitType?: string; newLeads?: number; nextVisitDate?: string; recipientName?: string }
interface RptStatus { enforced: boolean; complete: boolean; missing: string[]; items: { key: string; label: string; ok: boolean }[] }
interface WorkPhoto { id: string; url: string; caption?: string | null }
interface Plan {
  id: string;
  status: string;
  planDate?: string;
  planTime?: string | null;
  note?: string;
  /** What whoever made the plan asked the seller to do or talk about ("Task Details"). */
  requestDetails?: string | null;
  purpose?: string[];
  agency: { code: string; name: string; latitude?: number; longitude?: number; phone?: string };
  employee: { id: string; name: string };
  /** Who else was at this visit besides the salesperson (owner, 2026-10-05). */
  attendees?: { employeeId: string; role?: string | null; employee?: { id: string; name: string; code: string } }[];
  checkin?: Checkin | null;
  report?: Report | null;
  workPhotos?: WorkPhoto[];
  outcome?: string | null;
  nextActionType?: string | null;
  nextActionAt?: string | null;
  checkinSkippedReason?: string | null;
  communicationType?: string | null;
  /** Call or text chosen when the plan was made (2026-11-30). What was recorded above wins. */
  plannedCommunicationType?: string | null;
  communicationPlatform?: string | null;
  communicationPlatformOther?: string | null;
}
interface FollowUp { id: string; title: string; detail?: string; dueDate?: string; status: string }

const PURPOSES = [
  { key: 'visit', i18nKey: 'vd.purposeVisit' },
  { key: 'new_project', i18nKey: 'vd.purposeNewProject' },
  { key: 'give_material', i18nKey: 'vd.purposeGiveMaterial' },
  { key: 'training', i18nKey: 'vd.purposeTraining' },
  { key: 'install_posm', i18nKey: 'vd.purposeInstallPosm' },
  { key: 'follow_sales', i18nKey: 'vd.purposeFollowSales' },
  { key: 'solve_problem', i18nKey: 'vd.purposeSolveProblem' },
];
const PHOTO_CATS = [
  { key: 'office', i18nKey: 'vd.catOffice' },
  { key: 'activity', i18nKey: 'vd.catActivity' },
  { key: 'material', i18nKey: 'vd.catMaterial' },
  { key: 'selfie', i18nKey: 'vd.catSelfie' },
] as const;

// Add a watermark (date-time/coordinates/salesperson/agency) to the photo before upload
async function watermark(file: File, lines: string[]): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / img.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const fs = Math.max(13, canvas.width / 42);
  const lh = fs * 1.35;
  const boxH = lines.length * lh + 10;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(0, canvas.height - boxH, canvas.width, boxH);
  ctx.fillStyle = '#fff';
  ctx.font = `${fs}px sans-serif`;
  ctx.textBaseline = 'top';
  lines.forEach((t, i) => ctx.fillText(t, 8, canvas.height - boxH + 5 + i * lh));
  return new Promise((res) => canvas.toBlob((b) => res(b ?? file), 'image/jpeg', 0.85));
}

const gpsChipColor = (s: string) =>
  s === 'in_area' ? ('success' as const) : s === 'near' ? ('warning' as const) : s === 'no_gps' ? ('default' as const) : ('error' as const);
/**
 * FR22: `no_gps` used to borrow the "in area" label, so a check-in nobody could place read as one
 * that had been placed. It says what it is now, and the banner above it stops being green.
 */
const gpsChipI18nKey = (s: string) =>
  s === 'in_area' ? 'vd.gpsInArea' : s === 'near' ? 'vd.gpsNear' : s === 'no_gps' ? 'vd.gpsNoGps' : 'vd.gpsOut';

export default function VisitDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { t } = useT();
  /**
   * FR14 - read a stored purpose key through PURPOSES, the list the editor already uses, so the
   * header and the Plan stage cannot end up calling the same purpose two different things.
   */
  const purposeLabel = (k: string) => {
    const hit = PURPOSES.find((pp) => pp.key === k);
    return hit ? t(hit.i18nKey) : k.replace(/_/g, ' ');
  };
  // Who can act on this page: sales/closer (task owner) + manager/admin (acting on behalf/reviewing)
  const isSales = can(user, ['sales', 'closer', 'manager', 'admin', 'super_admin']);
  const [plan, setPlan] = useState<Plan | null>(null);
  // #routine-visit-redesign — lifted from VisitWorkflowPanel so this page can branch on template.
  const [wf, setWf] = useState<WorkflowProgress | null>(null);
  const [wfRefreshKey, setWfRefreshKey] = useState(0);
  const bumpWf = () => setWfRefreshKey((k) => k + 1);
  const isRoutineVisit = wf?.template === 'routine_visit';
  const isCallText = wf?.template === 'call_appointment'; // #call-text-redesign — user-facing "Call / Text"
  // New Customer by Agency, Old Customer, Agency Visit, Orientation, New Agency (owner, 2026-12-08):
  // the report and the next action are the whole work - no check-in, no call, no Complete button.
  const reportOnly = isReportOnly(wf?.template);
  // A changed type can change what the plan itself says (call or text), so both are read again.
  const onTypeChanged = (next: WorkflowProgress) => {
    const changed = !!wf && (wf.template !== next.template || wf.callOrText !== next.callOrText || wf.nextActionType !== next.nextActionType);
    setWf(next);
    if (changed) load();
  };
  // #call-text-redesign — Call / Text has its own bespoke UI (no generic stepper / GPS / photos), so
  // fetch the workflow progress directly here (the generic panel is hidden for this template below).
  const loadWf = () => api.get<WorkflowProgress>(`/visits/plans/${id}/workflow`).then((r) => setWf(r.data)).catch(() => {});
  useEffect(() => { loadWf(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id, wfRefreshKey]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Reschedule
  const [rsOpen, setRsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [newDate, setNewDate] = useState('');
  // Work photos (camera + gallery)
  const [camOpen, setCamOpen] = useState(false);
  const [uploadingWork, setUploadingWork] = useState(false);
  const workGalleryRef = useRef<HTMLInputElement>(null);
  // Edit agency + close task
  const [editOpen, setEditOpen] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rsSaving, setRsSaving] = useState(false);
  const [rsErr, setRsErr] = useState('');
  /**
   * FR07 - the Complete button has to say what is missing BEFORE it is pressed.
   *
   * The server now refuses `done` for these templates until the report is in, and its refusal does
   * name the missing fields. But a button that looks available and then fails teaches people the
   * page is broken. The same `report-status` the checked-in view already uses answers it here too,
   * for the templates that have no check-in at all and so never reached that view.
   */
  const [planRpt, setPlanRpt] = useState<RptStatus | null>(null);
  // FR07 — only hold the button when the server told us it WILL refuse. A failed report-status
  // read leaves `planRpt` null and the button usable; the server is the gate either way.
  const reportBlocked = !!planRpt?.enforced && !planRpt.complete;

  // The follow-up this report set and the one this activity is (owner, 2026-12-08). Read with the plan,
  // because everything that changes the one can change the other.
  const [followUps, setFollowUps] = useState<PlanFollowUps | null>(null);
  const [followErr, setFollowErr] = useState('');
  const loadFollowUps = () => api.get<PlanFollowUps>(`/visits/plans/${id}/follow-up`)
    .then((r) => { setFollowUps(r.data); setFollowErr(''); }).catch((e) => setFollowErr(errMsg(e)));
  // The forms of a finished report are folded away; Edit on the report opens them.
  const [formsOpen, setFormsOpen] = useState(false);
  const formsRef = useRef<HTMLDivElement>(null);
  const scrollToForm = useRef(false);

  const load = async () => {
    setLoadError(null);
    await Promise.all([
      api.get(`/visits/plans/${id}`).then((r) => setPlan(r.data)).catch((e) => setLoadError(errMsg(e))),
      loadFollowUps(),
    ]);
  };
  useEffect(() => {
    load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  /**
   * Opened from the Update button on an agency's History (owner, 2026-12-26: "easy for seller so they
   * can update their activities from here"): straight to the step the plan needs - the check-in, the
   * call or text, or the report - which is what `formsRef` holds. Once: the address loses `update`,
   * so a reload or coming Back to this page does not jump again. A finished report's forms are folded,
   * so they are opened first and scrolled to when open, as its Edit does.
   */
  const [params, setParams] = useSearchParams();
  const toStep = params.get('update') === '1';
  useEffect(() => {
    if (!toStep || !plan) return;
    const rest = new URLSearchParams(params);
    rest.delete('update');
    setParams(rest, { replace: true });
    const written = [plan.report?.summary, plan.report?.conversation, plan.report?.problems, plan.report?.actionPlan].some((v) => !!v?.trim());
    if (written && plan.status === 'done') { scrollToForm.current = true; setFormsOpen(true); }
    else requestAnimationFrame(() => formsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toStep, !!plan]);
  useEffect(() => {
    if (!plan) return;
    api.get<RptStatus>(`/visits/plans/${id}/report-status`)
      .then((r) => setPlanRpt(r.data))
      .catch(() => setPlanRpt(null)); // the button stays usable; the server is still the gate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, plan?.status, plan?.outcome, plan?.nextActionType, plan?.report?.summary, plan?.report?.conversation]);

  // ขอพิกัดแบบ Promise — คืน coords หรือ throw GeolocationPositionError
  const getPosition = (opts: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, opts),
    );


  const checkin = async () => {
    setError('');
    setBusy(true);
    try {
      // GPS ไม่บังคับแล้ว — เก็บพิกัดถ้าได้ (มือถือ), ถ้าไม่ได้ (คอมพิวเตอร์/ไม่อนุญาต) เช็คอินได้เลย
      let coords: { latitude: number; longitude: number; accuracy?: number } | null = null;
      if (window.isSecureContext && navigator.geolocation) {
        try {
          const pos = await getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
          coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
        } catch {
          try {
            const pos = await getPosition({ enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
            coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
          } catch { coords = null; } // ไม่There are GPS ก็เช็คอินต่อได้
        }
      }
      await api.post(`/visits/plans/${id}/checkin`, coords ?? {});
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const complete = async () => {
    setError(''); setCompleting(true);
    try { await api.patch(`/visits/plans/${id}/status`, { status: 'done' }); await load(); }
    catch (e) { setError(errMsg(e)); }
    finally { setCompleting(false); }
  };

  const doReschedule = async () => {
    if (!reason.trim()) { setRsErr('Enter the reason for rescheduling'); return; }
    setError(''); setRsErr(''); setRsSaving(true);
    try {
      await api.post(`/visits/plans/${id}/reschedule`, { reason, newDate: newDate || undefined });
      setRsOpen(false); setReason(''); setNewDate('');
      await load();
    } catch (e) { setRsErr(errMsg(e)); } finally { setRsSaving(false); }
  };

  const uploadWork = async (blob: Blob) => {
    setError(''); setUploadingWork(true);
    try {
      const loc = await new Promise<GeolocationCoordinates | null>((res) => {
        if (!navigator.geolocation) return res(null);
        navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { timeout: 8000 });
      });
      const fd = new FormData();
      fd.append('photo', blob, 'work.jpg');
      if (loc) { fd.append('latitude', String(loc.latitude)); fd.append('longitude', String(loc.longitude)); }
      await api.post(`/visits/plans/${id}/work-photos`, fd);
      await load();
    } catch (e) { setError(errMsg(e)); } finally { setUploadingWork(false); }
  };

  // Upload one or more photos from the gallery to the work-photos set
  const onWorkGallery = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setError(''); setUploadingWork(true);
    try {
      const loc = await new Promise<GeolocationCoordinates | null>((res) => {
        if (!navigator.geolocation) return res(null);
        navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { timeout: 8000 });
      });
      for (const file of files) {
        const fd = new FormData();
        fd.append('photo', file, file.name || 'work.jpg');
        if (loc) { fd.append('latitude', String(loc.latitude)); fd.append('longitude', String(loc.longitude)); }
        await api.post(`/visits/plans/${id}/work-photos`, fd);
      }
      await load();
    } catch (e) { setError(errMsg(e)); } finally { setUploadingWork(false); }
  };

  if (!plan) return loadError ? <LoadError what="this visit" error={loadError} onRetry={load} /> : <CircularProgress />;

  const type = wf ? planCategoryLabel({ workflowTemplate: wf.template, communicationType: wf.callOrText }) || wf.templateLabel : '';
  const reported = [plan.report?.summary, plan.report?.conversation, plan.report?.problems, plan.report?.actionPlan].some((v) => !!v?.trim());
  const finished = reported && plan.status === 'done';
  const pendingFollowUp = [followUps?.of, followUps?.next].some((f) => f?.state === 'pending');
  const toForm = () => formsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // a folded form is scrolled to once it is open: before that the page is too short to get there
  const editReport = () => {
    if (finished && !formsOpen) { scrollToForm.current = true; setFormsOpen(true); } else toForm();
  };

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Activity Plan', to: '/plans' }, { label: plan.agency.name }]} />
      {/* Who, which agency, what kind and where it stands: first, and large (owner, 2026-12-08) */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'flex-start' }} spacing={1.5}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h4" component="h1" fontWeight={800} sx={{ overflowWrap: 'anywhere' }}>{plan.agency.name}</Typography>
            <Stack direction="row" columnGap={1.5} rowGap={0.5} alignItems="center" flexWrap="wrap" sx={{ mt: 1 }}>
              <StaffName name={plan.employee.name} employeeId={plan.employee.id} size={36} />
              <Typography variant="body1" color="text.secondary">
                {[plan.planDate && `${formatDate(plan.planDate)}${plan.planTime ? `, ${plan.planTime}` : ''}`, plan.agency.code, plan.agency.phone && `${t('c.phone')}: ${plan.agency.phone}`].filter(Boolean).join(' · ')}
              </Typography>
            </Stack>
            <Stack direction="row" spacing={1} mt={1.25} flexWrap="wrap" useFlexGap>
              {type && <Chip color="primary" variant="outlined" label={type} sx={{ fontWeight: 700 }} />}
              <Chip label={`${t('vd.statusLbl')}: ${statusLabel(plan.status)}`} color={statusColor(plan.status, 'plan')} sx={{ fontWeight: 700 }} />
              {pendingFollowUp && <FollowUpChip state="pending" />}
              {plan.agency.latitude != null ? (
                <Chip color="success" variant="outlined" clickable component="a"
                  href={`https://www.google.com/maps/search/?api=1&query=${plan.agency.latitude},${plan.agency.longitude}`}
                  target="_blank" label={t('vd.openMap')} />
              ) : (
                <Chip color="warning" variant="outlined" label={t('vd.noGps')} />
              )}
            </Stack>
            {/**
              * FR14 - the planned purpose, before the visit, for EVERY template.
              *
              * It used to appear only inside RoutineVisitPlanSection, which renders for
              * `routine_visit` alone - so on the other five templates the seller's stated reason
              * for going was stored and never shown anywhere. Read-only here on purpose: the
              * editable Plan stage is still the one place it is set.
              *
              * Planned and reported are labelled separately because they are different claims,
              * and the outcome is a third thing again.
              */}
            {(plan.purpose?.length ?? 0) > 0 && (
              <Typography variant="body2" color="text.secondary" display="block" mt={1}>
                Planned purpose: {plan.purpose!.map(purposeLabel).join(', ')}
              </Typography>
            )}
            {(plan.report?.purposes?.length ?? 0) > 0 && (
              <Typography variant="body2" color="text.secondary" display="block">
                Reported: {plan.report!.purposes.map(purposeLabel).join(', ')}
              </Typography>
            )}
            {plan.outcome && (
              <Typography variant="body2" color="text.secondary" display="block">
                Outcome: {plan.outcome.replace(/_/g, ' ')}
              </Typography>
            )}
          </Box>
          {isSales && (
            <Stack direction="row" spacing={1} flexShrink={0} alignItems="center" flexWrap="wrap" useFlexGap>
              <PageHistoryButton />
              <Button variant="outlined" size="small" color="warning" startIcon={<HelpOutlineIcon />} onClick={() => setHelpOpen(true)}>
                {/* the owner's wording (2026-11-18): from a visit this asks the team for a task, not for "help" */}
                Request Task Plan
              </Button>
              <Button variant="outlined" size="small" startIcon={<EditIcon />} onClick={() => setEditOpen(true)}>Edit agency</Button>
              {/* #routine-visit-redesign — this shortcut bypasses the staged workflow (Plan/Check-in/
                  Activity/Check-out/Report/Next Action); hidden for Routine Visit (backend also blocks
                  it — see VisitService.updateStatus()). Unaffected for every other template. */}
              {plan.status !== 'done' && !isRoutineVisit && !isCallText && !reportOnly && (
                <Tooltip title={reportBlocked ? `Missing: ${planRpt?.missing.join(', ')}` : ''}>
                  <span>
                    <Button variant="contained" size="small" color={reportBlocked ? 'inherit' : 'success'}
                      startIcon={<CheckCircleIcon />}
                      disabled={completing || reportBlocked} onClick={complete}>
                      {reportBlocked ? 'Report required' : 'Complete'}
                    </Button>
                  </span>
                </Tooltip>
              )}
            </Stack>
          )}
        </Stack>
      </Paper>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* What the person who planned it asked the seller to talk about (owner, 2026-12-12: "comments
          to guide the seller to tallk about something when we visit them"). Read here, on the visit,
          not only in the plan list where it was the only place it showed. */}
      {plan.requestDetails?.trim() && (
        <Alert severity="info" icon={false} sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={700} sx={{ mb: 0.25 }}>Guidance for this visit</Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{plan.requestDetails}</Typography>
        </Alert>
      )}

      {/* FR07 — said on the page, not only in the button's tooltip: a tooltip does not open on a
          phone, which is where this work is actually done. */}
      {isSales && plan.status !== 'done' && !isRoutineVisit && !isCallText && !reportOnly && reportBlocked && (
        <Alert severity="warning" icon={false} sx={{ mb: 2 }}>
          <Typography variant="body1" fontWeight={700} sx={{ mb: 0.5 }}>Report required before Complete</Typography>
          <Stack spacing={0.25}>
            {(planRpt?.items ?? []).map((i) => (
              <Stack key={i.key} direction="row" alignItems="center" spacing={1}>
                {i.ok ? <CheckCircleIcon sx={{ fontSize: 16, color: 'success.main' }} /> : <RadioButtonUncheckedIcon sx={{ fontSize: 16, color: 'text.disabled' }} />}
                <Typography variant="body2" color={i.ok ? 'text.secondary' : 'text.primary'}>{i.label}{i.ok ? '' : ' *'}</Typography>
              </Stack>
            ))}
          </Stack>
        </Alert>
      )}

      {/*
        The rest in the order it is read (owner, 2026-12-08: "fix the interface of how its looks"): the
        report, the follow-up, the chat beside them, then the work itself, then what is seldom needed. On a
        phone it is one column, and the chat comes after the report, or after the form while there is none.
      */}
      <Box sx={{
        display: 'grid', columnGap: 2.5,
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 400px' },
        gridTemplateRows: { lg: 'auto auto 1fr' },
      }}>
      <Box sx={{ gridColumn: 1, gridRow: { lg: 1 }, order: 1 }}>
        <VisitReportCard
          title={`Report by ${plan.employee.name}`}
          onEdit={isSales ? editReport : undefined}
          note={plan.status === 'done' ? 'No report was written on this activity.' : null}
          parts={reported ? [
            { label: t('vd.summary'), text: plan.report?.summary },
            { label: 'Result / Next Action', text: plan.report?.conversation },
            { label: t('vd.problems'), text: plan.report?.problems },
            { label: t('vd.nextPlan'), text: plan.report?.actionPlan },
            { label: 'Person', text: plan.report?.recipientName },
            { label: 'Customers brought', text: plan.report?.newLeads || null },
            { label: 'Who else attended', text: (plan.attendees ?? []).map((a) => a.employee?.name).filter(Boolean).join(', ') },
          ] : []}
        />
        <FollowUpCard followUps={followUps} error={followErr} onRetry={() => void loadFollowUps()} old={{ type: plan.nextActionType, at: plan.nextActionAt }} />
      </Box>

      <Box sx={{ gridColumn: { xs: 1, lg: 2 }, gridRow: { lg: '1 / span 3' }, order: { xs: reported ? 2 : 3 }, mb: 2 }}>
        <Box sx={{ position: { lg: 'sticky' }, top: { lg: 80 } }}>
          <RecordChat type="visit_plan" id={plan.id} to={plan.employee.id === user?.employee?.id ? null : plan.employee.name} showFollowUp={false} />
        </Box>
      </Box>

      <Box ref={formsRef} sx={{ gridColumn: 1, gridRow: { lg: 2 }, order: { xs: reported ? 3 : 2 }, scrollMarginTop: '80px' }}>
      {finished && (
        <ButtonBase onClick={() => setFormsOpen((o) => !o)} aria-expanded={formsOpen}
          sx={{ width: '100%', justifyContent: 'space-between', p: 2, mb: 2, borderRadius: 2, border: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
          <Typography variant="subtitle1" component="h2" fontWeight={800}>Report form and steps</Typography>
          <ExpandMoreIcon sx={{ transform: formsOpen ? 'rotate(180deg)' : 'none' }} />
        </ButtonBase>
      )}
      <Collapse in={!finished || formsOpen} onEntered={() => { if (scrollToForm.current) { scrollToForm.current = false; toForm(); } }}>
      {/* Guided workflow: stepper + checklist + outcome + next action.
          #call-text-redesign — hidden for Call / Text, which renders its own 4-stage UI below. */}
      {!isCallText && (
        <VisitWorkflowPanel planId={plan.id} isSales={isSales} onChanged={onTypeChanged} refreshKey={wfRefreshKey} askNextAction={!plan.checkin} />
      )}

      {isCallText ? (
        <>
          {/* #my-day-progress-persist — Call / Text hides the generic VisitWorkflowPanel and keeps its progress
              bar, with the type of report in the same card (#template-availability, Req 1A). */}
          <WorkflowProgressBar wf={wf} action={<WorkflowTemplateSelector wf={wf} isSales={isSales} onChanged={onTypeChanged} />} />
          <CallTextFlow plan={plan} wf={wf} isSales={isSales} reload={load} bumpWf={bumpWf} followUp={followUps?.next} />
        </>
      ) : isRoutineVisit ? (
        <RoutineVisitFlow plan={plan} wf={wf} isSales={isSales} reload={load} bumpWf={bumpWf} salesName={plan.employee.name} agencyName={plan.agency.name} followUp={followUps?.next} />
      ) : reportOnly ? (
        <ReportOnlyFlow plan={plan} wf={wf} isSales={isSales} reload={load} bumpWf={bumpWf} followUp={followUps?.next} />
      ) : !plan.checkin ? (
        isSales ? (
          <Paper sx={{ p: 3, mb: 2, textAlign: 'center' }}>
            <Typography variant="h6" mb={1}>{t('vd.startVisit')}</Typography>
            <Typography variant="body2" color="text.secondary" mb={2}>
              {t('vd.gpsHint')}
            </Typography>
            <Button variant="contained" size="large" fullWidth disabled={busy}
              startIcon={busy ? <CircularProgress size={20} color="inherit" /> : <MyLocationIcon />}
              onClick={checkin}>
              {busy ? t('vd.reading') : t('vd.checkinHere')}
            </Button>
            <Button variant="text" color="warning" startIcon={<EventBusyIcon />} sx={{ mt: 1 }}
              onClick={() => { setError(''); setRsErr(''); setRsOpen(true); }}>
              {t('vd.reschedule')}
            </Button>
          </Paper>
        ) : (
          <Alert severity="info" sx={{ mb: 2 }}>{t('vd.noCheckin')}</Alert>
        )
      ) : (
        <CheckedInSection plan={plan} isSales={isSales} reload={load} salesName={plan.employee.name} agencyName={plan.agency.name} followUp={followUps?.next} />
      )}
      </Collapse>
      </Box>

      <Box sx={{ gridColumn: 1, gridRow: { lg: 3 }, order: 4 }}>
      {/* Read-only recap of everything entered so far — persists across stages so a completed section's
          notes never disappear; the rep can re-open it to recheck. (#my-day-entries-persist) */}
      <VisitEntriesReview plan={plan} />

      {/* ---- Work photos (can upload anytime) ---- */}
      {/* #routine-visit-redesign — removed from the Routine Visit UI; #call-text-redesign — and from
          Call / Text (no photos at all). Unaffected for every other template. */}
      {!isRoutineVisit && !isCallText && (
      <FoldCard title={t('vd.workPhotos')} hint={String(plan.workPhotos?.length ?? 0)}>
          {isSales && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mb={1.5}>
              <Button variant="outlined" size="small" startIcon={<PhotoCameraIcon />}
                disabled={uploadingWork} onClick={() => { setError(''); setCamOpen(true); }}>
                {uploadingWork ? t('vd.uploading') : t('vd.takePhoto')}
              </Button>
              <Button variant="contained" size="small" color="secondary" startIcon={<PhotoLibraryIcon />}
                disabled={uploadingWork} onClick={() => { setError(''); workGalleryRef.current?.click(); }}>
                {t('vd.fromGallery')}
              </Button>
              <input ref={workGalleryRef} type="file" accept="image/*" multiple hidden onChange={onWorkGallery} />
            </Stack>
          )}
        {!plan.workPhotos?.length ? (
          <Typography variant="body2" color="text.secondary">{t('vd.noPhoto')}</Typography>
        ) : (
          <ImageList cols={3} gap={8} sx={{ m: 0 }}>
            {plan.workPhotos.map((ph) => (
              <ImageListItem key={ph.id}>
                <MuiLink href={ph.url} target="_blank">
                  <img src={ph.url} alt={ph.caption ?? 'work'} loading="lazy" style={{ borderRadius: 8 }} />
                </MuiLink>
              </ImageListItem>
            ))}
          </ImageList>
        )}
      </FoldCard>
      )}

      {/*
        Documents on the plan's report (owner, 2026-10-05). The work photos above cover a camera;
        this covers everything else a report needs to carry — a quote, a signed letter, a PDF the
        agency handed over. It sits on the plan, which is what the report belongs to, so a file
        added here is the same file the plan shows everywhere else rather than a second copy.
        Shown for every kind of plan, including routine visits and call/text, which have no photo
        section at all above.
      */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Attachments entity="visit_plan" id={plan.id} label="Documents on this report" />
      </Paper>
      </Box>
      </Box>

      {/* ---- Reschedule dialog ---- */}
      <Dialog open={rsOpen} onClose={() => !rsSaving && setRsOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('vd.reschedule')} — {plan.agency.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {rsErr && <Alert severity="error">{rsErr}</Alert>}
            <TextField label={t('vd.reason')} multiline minRows={2} value={reason}
              onChange={(e) => setReason(e.target.value)} required autoFocus />
            <TextField label={t('vd.newDate')} type="date" value={newDate}
              onChange={(e) => setNewDate(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRsOpen(false)} disabled={rsSaving}>{t('common.cancel')}</Button>
          <Button variant="contained" color="warning" onClick={doReschedule} disabled={!reason.trim() || rsSaving}>{t('vd.confirmResched')}</Button>
        </DialogActions>
      </Dialog>

      <CameraCapture open={camOpen} onClose={() => setCamOpen(false)} onCapture={uploadWork} />

      {/* Request Help — pre-linked to this visit + agency */}
      <RequestHelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="Request Task Plan"
        context={{ agencyId: (plan.agency as { id?: string }).id, visitPlanId: plan.id, agencyName: plan.agency.name }}
      />

      {editOpen && (
        <AddAgencyDialog
          open={editOpen}
          editFor={plan.agency as never}
          onClose={() => setEditOpen(false)}
          onSaved={() => { setEditOpen(false); load(); }}
        />
      )}
    </Box>
  );
}

function CheckedInSection({
  plan, isSales, reload, salesName, agencyName, followUp,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; salesName: string; agencyName: string; followUp?: FollowUpView | null }) {
  const { t } = useT();
  const checkin = plan.checkin!;
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<string>('office');
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');

  const [purposes, setPurposes] = useState<string[]>(plan.report?.purposes ?? []);
  const [visitType, setVisitType] = useState<string>(plan.report?.visitType ?? 'visit_agency');
  /**
   * Who else was at this visit (owner, 2026-10-05). A visit recorded one salesperson and nobody
   * else, so "how many times did the agency meet our manager" could not be answered at all.
   * The visit stays ONE visit — it simply appears in each of these people's reports too.
   */
  const [attendees, setAttendees] = useState<string[]>((plan.attendees ?? []).map((a: { employeeId: string }) => a.employeeId));
  /**
   * `/employees` is admin/closer-only, so every salesperson writing a report was refused it and
   * got an empty attendee picker. `options` answers for anyone signed in, but it leaves out
   * resigned staff -- and this list is the Autocomplete's `value`, not just its `options`. Seeding
   * it from the attendees the report already names means somebody who has since left cannot
   * disappear from the field and be dropped by the next save. See `mergeRoster`.
   */
  const alreadyNamed = useMemo(() => recordedAttendees(plan.attendees), [plan.attendees]);
  const [staff, setStaff] = useState<StaffRef[]>(alreadyNamed);
  useEffect(() => {
    api.get<StaffRef[]>('/employees/options')
      .then((r) => setStaff(mergeRoster(alreadyNamed, r.data ?? [])))
      .catch(() => setStaff(alreadyNamed));   // keep the recorded attendees; never erase them
  }, [alreadyNamed]);
  const [newLeads, setNewLeads] = useState<string>(plan.report?.newLeads != null ? String(plan.report.newLeads) : '');
  const [summary, setSummary] = useState(plan.report?.summary ?? '');
  const [conversation, setConversation] = useState(plan.report?.conversation ?? '');
  const [problems, setProblems] = useState(plan.report?.problems ?? '');
  const [actionPlan, setActionPlan] = useState(plan.report?.actionPlan ?? '');
  // the follow-up took the place of "Next appointment date" here: its day is that date (2026-12-08)
  const next = useFollowUpForm(followUp, OPEN_PLAN_STATUSES.includes(plan.status));
  const [savingReport, setSavingReport] = useState(false);
  const [savingContact, setSavingContact] = useState(false);
  const reportDirty = next.dirty || JSON.stringify([purposes, visitType, newLeads, summary, conversation, problems, actionPlan]) !== JSON.stringify([
    plan.report?.purposes ?? [], plan.report?.visitType ?? 'visit_agency',
    plan.report?.newLeads != null ? String(plan.report.newLeads) : '',
    plan.report?.summary ?? '', plan.report?.conversation ?? '', plan.report?.problems ?? '', plan.report?.actionPlan ?? '',
  ]);
  useUnsavedGuard(isSales && reportDirty, { page: true });

  // contact (person met)
  const [cName, setCName] = useState(checkin.contactName ?? '');
  const [cPos, setCPos] = useState(checkin.contactPosition ?? '');
  const [cPhone, setCPhone] = useState(checkin.contactPhone ?? '');

  // follow-up
  const [tasks, setTasks] = useState<FollowUp[]>([]);
  const [ftTitle, setFtTitle] = useState('');
  const [ftDue, setFtDue] = useState('');
  const loadTasks = () => api.get(`/visits/plans/${plan.id}/followups`).then((r) => setTasks(r.data)).catch((e) => setErr(errMsg(e)));
  useEffect(() => { loadTasks(); /* eslint-disable-next-line */ }, [plan.id]);

  // Mandatory report gate (เฟส 1) — โชว์ว่าขาดอะไรก่อน Complete
  const [rpt, setRpt] = useState<RptStatus | null>(null);
  const loadRpt = () => api.get<RptStatus>(`/visits/plans/${plan.id}/report-status`).then((r) => setRpt(r.data)).catch(() => {});
  useEffect(() => { loadRpt(); /* eslint-disable-next-line */ }, [plan.id, plan.outcome, plan.nextActionType, plan.report?.summary, plan.report?.conversation]);

  const pickPhoto = (p: string) => { setPhase(p); fileRef.current?.click(); };
  const pickGallery = (p: string) => { setPhase(p); galleryRef.current?.click(); };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    setErr(''); setUploading(true);
    try {
      const loc = await new Promise<GeolocationCoordinates | null>((res) => {
        if (!navigator.geolocation) return res(null);
        navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { timeout: 8000 });
      });
      // Upload each selected photo (supports multiple from gallery), watermarked, tied to this check-in
      for (const file of files) {
        const now = new Date().toLocaleString('th-TH');
        const stamp = [
          `${now}`,
          loc ? `GPS: ${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}` : 'GPS: -',
          `${t('c.seller')}: ${salesName}`,
          `Agency: ${agencyName}`,
        ];
        const blob = await watermark(file, stamp);
        const fd = new FormData();
        fd.append('photo', blob, 'photo.jpg');
        fd.append('phase', phase);
        if (loc) { fd.append('latitude', String(loc.latitude)); fd.append('longitude', String(loc.longitude)); }
        await api.post(`/visits/checkins/${checkin.id}/photos`, fd);
      }
      await reload(); await loadRpt();
    } catch (e) { setErr(errMsg(e)); } finally { setUploading(false); }
  };

  const doCheckout = async () => {
    setErr('');
    try { await api.post(`/visits/checkins/${checkin.id}/checkout`); await reload(); await loadRpt(); }
    catch (e: any) {
      const data = e?.response?.data;
      if (data?.code === 'REPORT_INCOMPLETE') { setErr(data.message); await loadRpt(); }
      else setErr(errMsg(e));
    }
  };
  const saveContact = async () => {
    setErr(''); setSavingContact(true);
    try { await api.patch(`/visits/checkins/${checkin.id}/contact`, { contactName: cName, contactPosition: cPos, contactPhone: cPhone }); await reload(); }
    catch (e) { setErr(errMsg(e)); } finally { setSavingContact(false); }
  };
  const saveReport = async () => {
    if (newLeads !== '' && !(Number(newLeads) >= 0)) { setErr('Enter the number of customers brought as 0 or more'); return; }
    setSavingReport(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/report`, {
        purposes, visitType,
        newLeads: newLeads !== '' ? Number(newLeads) : undefined,
        summary: summary || undefined, conversation: conversation || undefined,
        problems: problems || undefined, actionPlan: actionPlan || undefined,
        followUp: next.sent,
        // Who else was there (owner, 2026-10-05). Always sent from this form, including as an
        // empty list, because here an empty list means "nobody else" rather than "do not touch".
        attendees: attendees.map((id) => ({ employeeId: id })),
      });
      await reload(); await Promise.all([loadRpt(), loadTasks()]);
      next.reset();
    } catch (e) { setErr(errMsg(e)); } finally { setSavingReport(false); }
  };
  const addTask = async () => {
    if (!ftTitle.trim()) { setErr('Enter the follow-up task title'); return; }
    try {
      await api.post(`/visits/plans/${plan.id}/followups`, { title: ftTitle, dueDate: ftDue || undefined });
      setFtTitle(''); setFtDue(''); await loadTasks();
    } catch (e) { setErr(errMsg(e)); }
  };
  const toggleTask = async (tid: string) => {
    try { await api.patch(`/visits/followups/${tid}/toggle`); await loadTasks(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const togglePurpose = (k: string) => setPurposes((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const dur = checkin.durationMinutes;

  return (
    <Box>
      <Alert severity={checkin.gpsStatus === 'in_area' ? 'success' : checkin.gpsStatus === 'no_gps' ? 'info' : 'warning'} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip size="small" color={gpsChipColor(checkin.gpsStatus)} label={t(gpsChipI18nKey(checkin.gpsStatus))} />
          <span>{checkin.distanceMeters != null ? `${t('vd.distanceAway')} ${checkin.distanceMeters} ${t('vd.meters')} · ` : ''}{t('vd.checkinTime')} {fmtClock(checkin.checkinAt)}</span>
          {checkin.checkOutAt && <span>· {t('vd.checkoutTime')} {fmtClock(checkin.checkOutAt)}</span>}
          {dur != null && <Chip size="small" label={`${t('vd.totalDur')} ${Math.floor(dur / 60)} ${t('vd.hours')} ${dur % 60} ${t('vd.minutes')}`} />}
          {checkin.isMockGps && <Chip size="small" color="error" label="⚠️ Fake GPS" />}
        </Stack>
      </Alert>

      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}

      {/* Mandatory report checklist (เฟส 1) — ต้องครบก่อน Complete/Check-out */}
      {isSales && !checkin.checkOutAt && rpt?.enforced && !rpt.complete && (
        <Alert severity="warning" icon={false} sx={{ mb: 2 }}>
          <Typography fontWeight={700} fontSize={14} sx={{ mb: 0.5 }}>⭐ Report required before Complete</Typography>
          <Stack spacing={0.25}>
            {rpt.items.map((i) => (
              <Stack key={i.key} direction="row" alignItems="center" spacing={1}>
                {i.ok ? <CheckCircleIcon sx={{ fontSize: 16, color: 'success.main' }} /> : <RadioButtonUncheckedIcon sx={{ fontSize: 16, color: 'text.disabled' }} />}
                <Typography fontSize={13} color={i.ok ? 'text.secondary' : 'text.primary'}>{i.label}{i.ok ? '' : ' *'}</Typography>
              </Stack>
            ))}
          </Stack>
        </Alert>
      )}

      {/* check-out = Complete Activity */}
      {isSales && !checkin.checkOutAt && (
        <Button
          variant="contained" color={rpt?.enforced && !rpt.complete ? 'inherit' : 'warning'}
          startIcon={<LogoutIcon />} onClick={doCheckout} sx={{ mb: 2 }}
          disabled={!!(rpt?.enforced && !rpt.complete)}
        >
          {rpt?.enforced && !rpt.complete ? 'Complete a report first' : t('vd.checkout')}
        </Button>
      )}

      {/* Report */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="h6" fontWeight={700} mb={1}>{t('vd.report')}</Typography>

        {/* Activity type (visitType) — important for how it appears in the report */}
        <FormControl sx={{ mb: 1 }}>
          <FormLabel sx={{ fontSize: 14, fontWeight: 600 }}>Activity Type *</FormLabel>
          <RadioGroup row value={visitType} onChange={(e) => setVisitType(e.target.value)}>
            <FormControlLabel value="visit_agency" control={<Radio disabled={!isSales} />} label={t('svr.visitTypeVisitAgency')} />
            <FormControlLabel value="agency_brings_client" control={<Radio disabled={!isSales} />} label={t('svr.visitTypeAgencyBringsClient')} />
          </RadioGroup>
        </FormControl>

        {/* Number of customers the agency brought (shown when AG Bring Customer is selected) */}
        {visitType === 'agency_brings_client' && (
          <TextField label="Customers brought by agency (count)" type="number" size="small" value={newLeads}
            onChange={(e) => setNewLeads(e.target.value)} disabled={!isSales} sx={{ mb: 1, width: 220 }} InputProps={{ inputProps: { min: 0 } }} />
        )}

        {/*
          Who else was at this visit (owner, 2026-10-05). It stays ONE visit — it simply appears in
          each of these people's reports as well as the salesperson's, which is what makes "how many
          times did they meet our manager" answerable at all. The salesperson who owns the plan is
          not in this list: they are the visit's owner, not somebody who also came.
        */}
        <Typography variant="subtitle2" color="text.secondary" mt={1}>Who else attended</Typography>
        <Autocomplete
          multiple
          size="small"
          disabled={!isSales}
          options={staff.filter((e) => e.id !== plan.employee.id)}
          getOptionLabel={(o) => `${o.name} (${o.code})`}
          value={staff.filter((e) => attendees.includes(e.id))}
          onChange={(_, v) => setAttendees(v.map((e) => e.id))}
          sx={{ mb: 1, maxWidth: 520 }}
          renderInput={(p) => (
            <TextField {...p}
              placeholder={attendees.length ? '' : 'Nobody else — just the salesperson'}
              helperText="The visit still counts once. It appears in their reports as well." />
          )}
        />

        <Typography variant="subtitle2" color="text.secondary" mt={1}>{t('vd.purpose')}</Typography>
        <FormGroup row>
          {PURPOSES.map((p) => (
            <FormControlLabel key={p.key}
              control={<Checkbox checked={purposes.includes(p.key)} onChange={() => togglePurpose(p.key)} disabled={!isSales} />}
              label={t(p.i18nKey)} />
          ))}
        </FormGroup>
        <Divider sx={{ my: 2 }} />
        <Stack spacing={2}>
          <TextField label={`${t('vd.summary')} *`} multiline minRows={2} value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!isSales} />
          <TextField label="Conversation *" placeholder="What you discussed with the agency today" multiline minRows={2} value={conversation} onChange={(e) => setConversation(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.problems')} multiline minRows={2} value={problems} onChange={(e) => setProblems(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.followNext')} multiline minRows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} disabled={!isSales} />
          <FollowUpFields form={next} disabled={!isSales} />
          {isSales && <StillMissing items={next.missing} />}
          {isSales && <Button variant="contained" size="large" onClick={saveReport} disabled={savingReport || next.missing.length > 0}>{savingReport ? t('vd.savingReport') : t('vd.saveReport')}</Button>}
        </Stack>
      </Paper>

      {/* Photos (auto-watermarked) */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="h6" fontWeight={700} mb={1}>{t('vd.photos')}</Typography>
        {isSales && (
          <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
            {PHOTO_CATS.map((c) => (
              <Button key={c.key} variant="outlined" size="small" startIcon={<PhotoCameraIcon />}
                onClick={() => pickPhoto(c.key)} disabled={uploading}>{t(c.i18nKey)}</Button>
            ))}
            <Button variant="contained" size="small" color="secondary" startIcon={<PhotoLibraryIcon />}
              onClick={() => pickGallery('activity')} disabled={uploading}>{t('vd.fromGallery')}</Button>
            {uploading && <CircularProgress size={24} />}
            {/* camera capture (single) */}
            <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
            {/* gallery upload (multiple, no forced camera) */}
            <input ref={galleryRef} type="file" accept="image/*" multiple hidden onChange={onFile} />
          </Stack>
        )}
        {checkin.photos.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t('vd.noPhoto')}</Typography>
        ) : (
          <ImageList cols={3} gap={8} sx={{ m: 0 }}>
            {checkin.photos.map((ph) => (
              <ImageListItem key={ph.id}>
                <MuiLink href={ph.url} target="_blank">
                  <img src={ph.url} alt={ph.phase} loading="lazy" style={{ borderRadius: 8 }} />
                </MuiLink>
                <Chip size="small" label={ph.phase} sx={{ position: 'absolute', bottom: 4, left: 4, bgcolor: 'rgba(0,0,0,0.6)', color: 'white' }} />
              </ImageListItem>
            ))}
          </ImageList>
        )}
      </Paper>

      {/* Person met */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={1}>{t('vd.contact')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField label={t('vd.contactName')} size="small" value={cName} onChange={(e) => setCName(e.target.value)} disabled={!isSales} fullWidth />
          <TextField label={t('vd.contactPos')} size="small" value={cPos} onChange={(e) => setCPos(e.target.value)} disabled={!isSales} fullWidth />
          <TextField label={t('c.phone')} size="small" value={cPhone} onChange={(e) => setCPhone(e.target.value)} disabled={!isSales} fullWidth />
          {isSales && <Button onClick={saveContact} variant="contained" disabled={savingContact}>{t('common.save')}</Button>}
        </Stack>
      </Paper>

      {/* POSM + sales */}
      <FoldCard title="Materials and sales"><VisitActivities visitPlanId={plan.id} isSales={isSales} /></FoldCard>

      {/* Conversation log (editable + version history) — add/edit after check-out */}
      <ConversationLogPanel visitPlanId={plan.id} />

      {/* Follow-up tasks */}
      <FoldCard title={t('vd.followup')} hint={String(tasks.filter((x) => x.status !== 'done').length)}>
        {isSales && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mb={1}>
            <TextField label={t('vd.task')} required size="small" value={ftTitle} onChange={(e) => setFtTitle(e.target.value)} fullWidth />
            <TextField label={t('vd.due')} type="date" size="small" value={ftDue} onChange={(e) => setFtDue(e.target.value)} InputLabelProps={{ shrink: true }} />
            <Button variant="contained" startIcon={<AddTaskIcon />} onClick={addTask}>{t('common.add')}</Button>
          </Stack>
        )}
        {tasks.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t('vd.noFollow')}</Typography>
        ) : (
          <List dense>
            {tasks.map((task) => (
              <ListItem key={task.id} divider
                secondaryAction={
                  <IconButton edge="end" aria-label={t('vd.toggleStatus')} onClick={() => toggleTask(task.id)} title={t('vd.toggleStatus')}>
                    <Checkbox checked={task.status === 'done'} />
                  </IconButton>
                }>
                <ListItemText
                  primary={<span style={{ textDecoration: task.status === 'done' ? 'line-through' : 'none' }}>{task.title}</span>}
                  secondary={task.dueDate ? `${t('vd.dueDate')} ${formatDate(task.dueDate)}` : undefined}
                />
              </ListItem>
            ))}
          </List>
        )}
      </FoldCard>
    </Box>
  );
}

// ============================================================
// #routine-visit-redesign — Routine Visit's own simplified 6-stage flow:
// Plan → Check-in → Activity → Check-out → Report → Next Action (Next Action is the follow-up the report
// form ends with since 2026-12-08). Every other template continues to use CheckedInSection/the original flow, unchanged.
// ============================================================

function RoutineVisitFlow({
  plan, wf, isSales, reload, bumpWf, salesName, agencyName, followUp,
}: {
  plan: Plan; wf: WorkflowProgress | null; isSales: boolean;
  reload: () => Promise<void>; bumpWf: () => void; salesName: string; agencyName: string; followUp?: FollowUpView | null;
}) {
  const planDone = !!wf?.steps.find((s) => s.key === 'plan')?.done;
  const stage = !plan.checkin
    ? (planDone
        ? <RoutineVisitCheckinPrompt plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} />
        : <RoutineVisitPlanSection plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} />)
    : <RoutineVisitCheckedInSection plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} salesName={salesName} agencyName={agencyName} followUp={followUp} />;
  // "Unable to Check-in" has no report, so its follow-up is asked here; every other visit's is in the report form.
  const unable = !!plan.checkinSkippedReason && !plan.checkin && plan.status !== 'cancelled';
  return (
    <>
      {stage}
      {/* #visit-agency-redesign (Option A) — at the END of the Visit Agency content, AFTER the current
          stage, not in the header VisitWorkflowPanel above it. */}
      {isSales && unable && !wf?.nextActionType && nextActionVisible(wf) && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <NextActionSection wf={wf} isSales={isSales} onChanged={() => { void reload(); bumpWf(); }} />
        </Paper>
      )}
    </>
  );
}

// ---- Stage 1: Plan — Purpose + Planning Notes + Checklist (>=1 of 6) ----
function RoutineVisitPlanSection({
  plan, isSales, reload, bumpWf, proceedLabel = 'Proceed to Visit', askCallOrText = false,
}: {
  plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; proceedLabel?: string;
  /** A Call / Text plan: ask call or text here too (owner, 2026-11-30) - a plan made by an old client has neither. */
  askCallOrText?: boolean;
}) {
  const [purpose, setPurpose] = useState<string[]>(plan.purpose ?? []);
  const [callOrText, setCallOrText] = useState<CallOrText | ''>(preselectCallOrText({ plannedCommunicationType: plan.plannedCommunicationType }));
  const [note, setNote] = useState(plan.note ?? '');
  const [checklist, setChecklist] = useState<{ key: string; label: string; done: boolean }[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const loadChecklist = () =>
    api.get(`/visits/plans/${plan.id}/workflow`).then((r) => setChecklist(r.data.checklist.items)).catch((e) => setErr(errMsg(e)));
  useEffect(() => { loadChecklist(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [plan.id]);

  const togglePurpose = (p: string) => setPurpose((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const toggleChecklistItem = async (key: string, done: boolean) => {
    const next: Record<string, boolean> = {};
    for (const i of checklist) next[i.key] = i.key === key ? done : i.done;
    try {
      const { data } = await api.patch(`/visits/plans/${plan.id}/workflow/checklist`, next);
      setChecklist(data.checklist.items);
      bumpWf();
    } catch (e) { setErr(errMsg(e)); }
  };

  const checkedCount = checklist.filter((i) => i.done).length;
  // Mirrors the backend's exact Plan-stage completeness rule (visit-workflow.service.ts computeProgress()).
  // A Call / Text plan also needs Call or Text chosen - required here like Purpose and Notes.
  const ready = purpose.length >= 1 && !!note.trim() && checkedCount >= 1 && (!askCallOrText || !!callOrText);

  const proceedToVisit = async () => {
    setSaving(true); setErr('');
    try {
      // Proceed to Visit does NOT check in — it only commits Purpose/Notes and advances the
      // page to the Check-in stage once the workflow confirms Plan is complete (via bumpWf()).
      await api.patch(`/visits/plans/${plan.id}/plan-info`, {
        purpose, note,
        ...(askCallOrText && callOrText ? { plannedCommunicationType: callOrText } : {}),
      });
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Typography variant="h6" fontWeight={700} mb={1}>Plan</Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {askCallOrText && (
        <Box sx={{ mb: 2 }}>
          <CallOrTextChoice label="Plan to call or text? *" value={callOrText} onChange={setCallOrText} disabled={!isSales} />
        </Box>
      )}

      <Typography variant="subtitle2" color="text.secondary">Purpose of Visit *</Typography>
      <FormGroup row>
        {OFFICE_PURPOSES.map((p) => (
          <FormControlLabel key={p}
            control={<Checkbox checked={purpose.includes(p)} onChange={() => togglePurpose(p)} disabled={!isSales} />}
            label={<Typography variant="body2">{p}</Typography>} />
        ))}
      </FormGroup>

      <TextField
        label="Planning Notes *" multiline minRows={2} fullWidth value={note}
        onChange={(e) => setNote(e.target.value)} disabled={!isSales} sx={{ mt: 2 }}
      />

      <Divider sx={{ my: 2 }}>
        <Typography variant="caption" color="text.secondary">Visit Checklist — {checkedCount}/6 checked (at least 1 required)</Typography>
      </Divider>
      <Stack direction="row" flexWrap="wrap" useFlexGap>
        {checklist.map((i) => (
          <FormControlLabel key={i.key} sx={{ width: { xs: '100%', sm: '48%' } }}
            control={<Checkbox size="small" checked={i.done} disabled={!isSales} onChange={(e) => toggleChecklistItem(i.key, e.target.checked)} />}
            label={<Typography variant="body2">{i.label}</Typography>} />
        ))}
      </Stack>

      {isSales && (
        <Stack spacing={1} mt={2}>
          <Button variant="contained" size="large" fullWidth disabled={!ready || saving} onClick={proceedToVisit}>
            {saving ? 'Saving...' : proceedLabel}
          </Button>
          {!ready && (
            <Typography variant="caption" color="text.secondary">
              {askCallOrText ? 'Choose Call or Text, select' : 'Select'} at least 1 purpose, enter planning notes, and check at least 1 checklist item.
            </Typography>
          )}
        </Stack>
      )}
    </Paper>
  );
}

// ---- Stage 2: Check-in — GPS check-in, or the Unable-to-Check-in branch ----
function RoutineVisitCheckinPrompt({
  plan, isSales, reload, bumpWf,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [utcOpen, setUtcOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [savingReason, setSavingReason] = useState(false);

  const getPosition = (opts: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, opts));

  const checkin = async () => {
    setErr(''); setBusy(true);
    try {
      let coords: { latitude: number; longitude: number; accuracy?: number } | null = null;
      if (window.isSecureContext && navigator.geolocation) {
        try {
          const pos = await getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
          coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
        } catch {
          try {
            const pos = await getPosition({ enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 });
            coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy };
          } catch { coords = null; }
        }
      }
      await api.post(`/visits/plans/${plan.id}/checkin`, coords ?? {});
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  const saveUnableToCheckin = async () => {
    if (!reason.trim()) return;
    setSavingReason(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/unable-to-checkin`, { reason });
      setUtcOpen(false); setReason('');
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setSavingReason(false); }
  };

  // #visit-agency-redesign — Cancel Plan: cancel the planned visit BEFORE check-in, with a
  // mandatory reason and a confirmation. Distinct from Unable-to-Check-in (which routes via Next
  // Action). Preserves the record (status=cancelled) and marks the Matrix Plan cell ✕.
  const saveCancelPlan = async () => {
    if (!reason.trim()) return;
    setSavingReason(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/cancel-plan`, { reason });
      setCancelOpen(false); setReason('');
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setSavingReason(false); }
  };

  // Terminal state: the plan was cancelled (via Cancel Plan, or Unable-to-Check-in after Next Action).
  if (plan.status === 'cancelled') {
    return (
      <Alert severity="error" sx={{ mb: 2 }}>
        This visit was cancelled{plan.checkinSkippedReason ? ` — reason: "${plan.checkinSkippedReason}"` : ''}.
        The record is kept for history; you can still plan a new visit for this agency on another date.
      </Alert>
    );
  }

  // Unable-to-Check-in recorded but not yet finalized — Next Action still required.
  if (plan.checkinSkippedReason) {
    return (
      <Alert severity="warning" sx={{ mb: 2 }}>
        Unable to visit — reason: &quot;{plan.checkinSkippedReason}&quot;. Complete Next Action to finish (the visit will be marked Cancelled).
      </Alert>
    );
  }

  return (
    <Paper sx={{ p: 3, mb: 2, textAlign: 'center' }}>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      <Typography variant="h6" mb={1}>{t('vd.startVisit')}</Typography>
      <Typography variant="body2" color="text.secondary" mb={2}>{t('vd.gpsHint')}</Typography>
      {isSales && (
        <>
          <Button variant="contained" size="large" fullWidth disabled={busy}
            startIcon={busy ? <CircularProgress size={20} color="inherit" /> : <MyLocationIcon />}
            onClick={checkin}>
            {busy ? t('vd.reading') : t('vd.checkinHere')}
          </Button>
          <Button variant="outlined" color="warning" size="large" fullWidth startIcon={<EventBusyOutlinedIcon />} sx={{ mt: 1 }}
            onClick={() => { setReason(''); setErr(''); setUtcOpen(true); }}>
            Unable to Check-in
          </Button>
          <Button variant="text" color="error" size="small" sx={{ mt: 1 }}
            onClick={() => { setReason(''); setErr(''); setCancelOpen(true); }}>
            Cancel Plan
          </Button>
        </>
      )}

      <Dialog open={utcOpen} onClose={() => !savingReason && setUtcOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Unable to Check-in</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1 }}>
            You proceeded to the visit but could not check in. Enter a reason — you&apos;ll then record a Next Action, and the visit will be marked Cancelled.
          </Typography>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          <TextField
            label="Reason *" multiline minRows={3} fullWidth autoFocus
            placeholder="e.g. Agency office closed, agency unreachable, ..."
            value={reason} onChange={(e) => setReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUtcOpen(false)} disabled={savingReason}>{t('common.cancel')}</Button>
          <Button variant="contained" color="warning" onClick={saveUnableToCheckin} disabled={!reason.trim() || savingReason}>
            {savingReason ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={cancelOpen} onClose={() => !savingReason && setCancelOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Cancel this planned visit?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1 }}>
            This cancels the planned visit before check-in. The record is kept (marked Cancelled) and a reason is required. A future plan for this agency on another date stays possible.
          </Typography>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          <TextField
            label="Cancellation reason *" multiline minRows={3} fullWidth autoFocus
            placeholder="e.g. Plan no longer needed, agency requested to reschedule, ..."
            value={reason} onChange={(e) => setReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelOpen(false)} disabled={savingReason}>Keep plan</Button>
          <Button variant="contained" color="error" onClick={saveCancelPlan} disabled={!reason.trim() || savingReason}>
            {savingReason ? 'Cancelling...' : 'Cancel Plan'}
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

// ---- Stages 3-5: Activity (mandatory watermarked photo) → Check-out → Report ----
function RoutineVisitCheckedInSection({
  plan, isSales, reload, bumpWf, salesName, agencyName, followUp,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; salesName: string; agencyName: string; followUp?: FollowUpView | null }) {
  const { t } = useT();
  const checkin = plan.checkin!;
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  const activityPhotos = checkin.photos.filter((p) => p.phase === 'activity');
  const hasActivityPhoto = activityPhotos.length > 0;

  // Reuses the module-level watermark() function above (same one CheckedInSection uses) —
  // both camera and gallery paths go through it, so neither can bypass the watermark.
  const uploadActivityPhotos = async (files: File[]) => {
    if (!files.length) return;
    setErr(''); setUploading(true);
    try {
      const loc = await new Promise<GeolocationCoordinates | null>((res) => {
        if (!navigator.geolocation) return res(null);
        navigator.geolocation.getCurrentPosition((p) => res(p.coords), () => res(null), { timeout: 8000 });
      });
      for (const file of files) {
        const now = new Date().toLocaleString('th-TH');
        const stamp = [
          `${now}`,
          loc ? `GPS: ${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}` : 'GPS: -',
          `${t('c.seller')}: ${salesName}`,
          `Agency: ${agencyName}`,
        ];
        const blob = await watermark(file, stamp);
        const fd = new FormData();
        fd.append('photo', blob, 'photo.jpg');
        fd.append('phase', 'activity');
        if (loc) { fd.append('latitude', String(loc.latitude)); fd.append('longitude', String(loc.longitude)); }
        await api.post(`/visits/checkins/${checkin.id}/photos`, fd);
      }
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setUploading(false); }
  };

  const onCamera = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    uploadActivityPhotos(files);
  };
  const onGallery = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []); e.target.value = '';
    uploadActivityPhotos(files);
  };

  const doCheckout = async () => {
    setErr(''); setCheckingOut(true);
    try {
      await api.post(`/visits/checkins/${checkin.id}/checkout`);
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setCheckingOut(false); }
  };

  return (
    <Box>
      <Alert severity={checkin.gpsStatus === 'in_area' ? 'success' : checkin.gpsStatus === 'no_gps' ? 'info' : 'warning'} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip size="small" color={gpsChipColor(checkin.gpsStatus)} label={t(gpsChipI18nKey(checkin.gpsStatus))} />
          <span>{t('vd.checkinTime')} {fmtClock(checkin.checkinAt)}</span>
          {checkin.checkOutAt && <span>· {t('vd.checkoutTime')} {fmtClock(checkin.checkOutAt)}</span>}
        </Stack>
      </Alert>

      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {!checkin.checkOutAt && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Typography variant="h6" fontWeight={700} mb={1}>Activity</Typography>
          <Typography variant="body2" color="text.secondary" mb={2}>
            {t('vd.photos')}{hasActivityPhoto ? '' : ' — at least 1 required'}
          </Typography>
          {isSales && (
            <Stack direction="row" spacing={1} mb={2}>
              <Button variant="contained" size="large" fullWidth startIcon={<PhotoCameraIcon />}
                disabled={uploading} onClick={() => camRef.current?.click()}>
                Take a Picture
              </Button>
              <Button variant="outlined" size="large" fullWidth startIcon={<PhotoLibraryIcon />}
                disabled={uploading} onClick={() => galRef.current?.click()}>
                Add from Gallery
              </Button>
              {uploading && <CircularProgress size={24} />}
              <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onCamera} />
              <input ref={galRef} type="file" accept="image/*" multiple hidden onChange={onGallery} />
            </Stack>
          )}
          {activityPhotos.length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t('vd.noPhoto')}</Typography>
          ) : (
            <ImageList cols={3} gap={8} sx={{ m: 0 }}>
              {activityPhotos.map((ph) => (
                <ImageListItem key={ph.id}>
                  <MuiLink href={ph.url} target="_blank">
                    <img src={ph.url} alt="activity" loading="lazy" style={{ borderRadius: 8 }} />
                  </MuiLink>
                </ImageListItem>
              ))}
            </ImageList>
          )}
        </Paper>
      )}

      {isSales && !checkin.checkOutAt && (
        <Button variant="contained" color="warning" startIcon={<LogoutIcon />} fullWidth size="large"
          onClick={doCheckout} disabled={!hasActivityPhoto || checkingOut} sx={{ mb: 2 }}>
          {checkingOut ? 'Checking out...' : !hasActivityPhoto ? 'Add an Activity photo first' : t('vd.checkout')}
        </Button>
      )}

      {checkin.checkOutAt && (
        <RoutineVisitReportSection plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} followUp={followUp} />
      )}
    </Box>
  );
}

// #report-saved-dialog — shared confirmation shown after a SUCCESSFUL report save (Visit Agency and
// Call / Text). Stays on the current page; OK dismisses; the report remains editable/reviewable.
function ReportSavedDialog({ open, onClose, followUp }: { open: boolean; onClose: () => void; followUp?: FollowUpView | null }) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs">
      <DialogTitle>Report Saved</DialogTitle>
      {followUp && ['waiting', 'pending'].includes(followUp.state) && (
        <DialogContent>
          <Typography variant="body1" fontWeight={700}>{followUp.label} · {followUpWhen(followUp)}</Typography>
          <Typography variant="body1">The follow-up is in the plan and in the tasks, and the phone rings at its time.</Typography>
        </DialogContent>
      )}
      <DialogActions>
        <Button variant="contained" onClick={onClose}>OK</Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- Stage 5 (continued): Report — simplified per spec §12/§13, with POSM/Sales integrated (§14/§15) ----
function RoutineVisitReportSection({
  plan, isSales, reload, bumpWf, followUp,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; followUp?: FollowUpView | null }) {
  const { t } = useT();
  const next = useFollowUpForm(followUp, OPEN_PLAN_STATUSES.includes(plan.status));
  const [purposes, setPurposes] = useState<string[]>(plan.report?.purposes ?? []);
  const [summary, setSummary] = useState(plan.report?.summary ?? '');
  const [result, setResult] = useState(plan.report?.conversation ?? '');
  const [problems, setProblems] = useState(plan.report?.problems ?? '');
  // The plan for next time, kept apart from "Result / Next Action" — that one records what came
  // of today, this one is what the salesperson intends to do, and reading them as one field lost
  // the second half of every report.
  const [actionPlan, setActionPlan] = useState(plan.report?.actionPlan ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [reportSavedOpen, setReportSavedOpen] = useState(false);
  const missing = [...(summary.trim() ? [] : ['Discussion / Summary']), ...(result.trim() ? [] : ['Result / Next Action']), ...next.missing];
  const reportDirty = next.dirty || JSON.stringify([purposes, summary, result, problems, actionPlan]) !== JSON.stringify([
    plan.report?.purposes ?? [], plan.report?.summary ?? '', plan.report?.conversation ?? '',
    plan.report?.problems ?? '', plan.report?.actionPlan ?? '',
  ]);
  useUnsavedGuard(isSales && reportDirty, { page: true });

  const togglePurpose = (k: string) => setPurposes((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const saveReport = async () => {
    setSaving(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/report`, {
        purposes, summary: summary || undefined, conversation: result || undefined,
        problems: problems || undefined, actionPlan: actionPlan || undefined,
        followUp: next.sent,
      });
      await reload(); bumpWf(); next.reset();
      // #report-saved-dialog — confirm only after successful persistence + refresh (never on failure).
      setReportSavedOpen(true);
    } catch (e: unknown) {
      const data = (e as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
      if (data?.code === 'REPORT_INCOMPLETE' && data.message) setErr(data.message);
      else setErr(errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <ReportSavedDialog open={reportSavedOpen} onClose={() => setReportSavedOpen(false)} followUp={followUp} />
      <Typography variant="h6" fontWeight={700} mb={1}>{t('vd.report')}</Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* Report Purpose — independent of the Plan stage's Purpose of Visit, never auto-copied */}
      <Typography variant="subtitle2" color="text.secondary">{t('vd.purpose')}</Typography>
      <FormGroup row>
        {PURPOSES.map((p) => (
          <FormControlLabel key={p.key}
            control={<Checkbox checked={purposes.includes(p.key)} onChange={() => togglePurpose(p.key)} disabled={!isSales} />}
            label={t(p.i18nKey)} />
        ))}
      </FormGroup>
      <Divider sx={{ my: 2 }} />
      <Stack spacing={2}>
        <TextField label="Discussion / Summary *" multiline minRows={2} value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!isSales} />
        <TextField label="Result / Next Action *" placeholder="The result of today's visit / general conclusion" multiline minRows={2} value={result} onChange={(e) => setResult(e.target.value)} disabled={!isSales} />
        <TextField label={t('vd.problems')} placeholder="What went wrong, or what you need help with"
          multiline minRows={2} value={problems} onChange={(e) => setProblems(e.target.value)} disabled={!isSales} />
        <TextField label={t('vd.nextPlan')} placeholder="What you plan to do with this agency next"
          multiline minRows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} disabled={!isSales} />
        <FollowUpFields form={next} disabled={!isSales} />
        {isSales && <StillMissing items={missing} />}
        {isSales && <Button variant="contained" size="large" onClick={saveReport} disabled={saving || missing.length > 0}>{saving ? t('vd.savingReport') : t('vd.saveReport')}</Button>}
      </Stack>

      <Box sx={{ mt: 2 }}>
        <FoldCard title="Materials and sales"><VisitActivities visitPlanId={plan.id} isSales={isSales} /></FoldCard>
      </Box>
    </Paper>
  );
}

// ============================================================
// Report-only types (owner, 2026-12-08): New Customer by Agency, Old Customer, Agency Visit,
// Orientation, New Agency. Plan -> Report -> Next Action. Nothing to check in to and no call to record;
// the plan is finished by the server when the report is saved with its follow-up.
// ============================================================

function ReportOnlyFlow({
  plan, wf, isSales, reload, bumpWf, followUp,
}: { plan: Plan; wf: WorkflowProgress | null; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; followUp?: FollowUpView | null }) {
  const { t } = useT();
  const next = useFollowUpForm(followUp, OPEN_PLAN_STATUSES.includes(plan.status));
  const type = planTypeLabel({ workflowTemplate: wf?.template });
  const [who, setWho] = useState(plan.report?.recipientName ?? '');
  const [summary, setSummary] = useState(plan.report?.summary ?? '');
  const [result, setResult] = useState(plan.report?.conversation ?? '');
  const [problems, setProblems] = useState(plan.report?.problems ?? '');
  const [actionPlan, setActionPlan] = useState(plan.report?.actionPlan ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [reportSavedOpen, setReportSavedOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const dirty = next.dirty || JSON.stringify([who, summary, result, problems, actionPlan]) !== JSON.stringify([
    plan.report?.recipientName ?? '', plan.report?.summary ?? '', plan.report?.conversation ?? '',
    plan.report?.problems ?? '', plan.report?.actionPlan ?? '',
  ]);
  useUnsavedGuard(isSales && dirty, { page: true });

  const missing = [...(summary.trim() ? [] : ['Discussion / Summary']), ...(result.trim() ? [] : ['Result / Next Action']), ...next.missing];
  const reportDone = !!wf?.steps.find((s) => s.key === 'report')?.done;
  const customer = wf?.template === 'new_customer_by_agency' || wf?.template === 'old_customer';
  // A call or text whose type was corrected keeps the name it was saved with: the person we contacted, not the customer.
  const whoLabel = plan.communicationType ? 'Person we called or texted' : customer ? 'Customer name' : 'Person met';

  const saveReport = async () => {
    setSaving(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/report`, {
        purposes: plan.report?.purposes ?? [],
        recipientName: who, summary, conversation: result, problems, actionPlan,
        followUp: next.sent,
      });
      await reload(); bumpWf(); next.reset();
      setReportSavedOpen(true);
    } catch (e: unknown) {
      const data = (e as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
      setErr(data?.code === 'REPORT_INCOMPLETE' && data.message ? data.message : errMsg(e));
    } finally { setSaving(false); }
  };

  const cancelPlan = async (reason: string) => {
    setCancelOpen(false); setErr('');
    try { await api.post(`/visits/plans/${plan.id}/cancel-plan`, { reason }); await reload(); bumpWf(); }
    catch (e) { setErr(errMsg(e)); }
  };

  if (plan.status === 'cancelled') {
    return (
      <Alert severity="error" sx={{ mb: 2 }}>
        This {type} was cancelled{plan.checkinSkippedReason ? ` — reason: "${plan.checkinSkippedReason}"` : ''}. The record is kept for history.
      </Alert>
    );
  }

  return (
    <>
      <Paper sx={{ p: 2, mb: 2 }}>
        <ReportSavedDialog open={reportSavedOpen} onClose={() => setReportSavedOpen(false)} followUp={followUp} />
        <Typography variant="h6" fontWeight={700} mb={1.5}>{type} Report</Typography>
        {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
        <Stack spacing={2}>
          <TextField label={whoLabel} value={who} onChange={(e) => setWho(e.target.value)} disabled={!isSales} />
          <TextField label="Discussion / Summary *" placeholder="What happened and what was discussed"
            multiline minRows={2} value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!isSales} />
          <TextField label="Result / Next Action *" placeholder="What came of it"
            multiline minRows={2} value={result} onChange={(e) => setResult(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.problems')} placeholder="What went wrong, or what you need help with"
            multiline minRows={2} value={problems} onChange={(e) => setProblems(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.nextPlan')} placeholder="What you plan to do next"
            multiline minRows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} disabled={!isSales} />
          <FollowUpFields form={next} disabled={!isSales} />
          {isSales && <StillMissing items={missing} />}
          {isSales && (
            <Button variant="contained" size="large" onClick={saveReport} disabled={missing.length > 0 || saving}>{saving ? 'Saving...' : 'Save Report'}</Button>
          )}
          {/* the server refuses to cancel work that was already recorded, so it is offered before that only */}
          {isSales && plan.status !== 'done' && !reportDone && !plan.checkin && !plan.communicationType && (
            <Button color="error" size="small" sx={{ alignSelf: 'center' }} onClick={() => { setErr(''); setCancelOpen(true); }}>Cancel Plan</Button>
          )}
        </Stack>
      </Paper>

      <ReasonDialog
        open={cancelOpen}
        title="Cancel this plan?"
        label="Cancellation reason"
        description="The record is kept and marked Cancelled."
        required
        confirmLabel="Cancel Plan"
        onCancel={() => setCancelOpen(false)}
        onConfirm={cancelPlan}
      />
    </>
  );
}

// ============================================================
// #call-text-redesign — Call / Text workflow: Plan → Call / Text → Report → Next Action.
// No GPS / check-in / check-out / photos. Its own bespoke UI (the generic panel is hidden above).
// ============================================================

const CT_CALL_PLATFORMS = ['Mobile', 'LINE', 'WhatsApp', 'WeChat', 'Viber', 'Messenger', 'Others'];
const CT_TEXT_PLATFORMS = ['SMS', 'LINE', 'WhatsApp', 'WeChat', 'Viber', 'Messenger', 'Others'];

function CallTextFlow({
  plan, wf, isSales, reload, bumpWf, followUp,
}: { plan: Plan; wf: WorkflowProgress | null; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; followUp?: FollowUpView | null }) {
  const done = (k: string) => !!wf?.steps.find((s) => s.key === k)?.done;
  const planDone = done('plan');
  const commDone = done('call_text');
  const unable = !!plan.checkinSkippedReason && plan.status !== 'cancelled';

  if (plan.status === 'cancelled') {
    return (
      <Alert severity="error" sx={{ mb: 2 }}>
        This Call / Text was cancelled{plan.checkinSkippedReason ? ` — reason: "${plan.checkinSkippedReason}"` : ''}.
        The record is kept for history; you can still plan a new Call / Text for this agency on another date.
      </Alert>
    );
  }
  if (!planDone) return <RoutineVisitPlanSection plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} proceedLabel="Proceed to Call / Text" askCallOrText />;
  if (unable) return <CallTextUnableFollowUp plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} />;
  if (!commDone) return <CallTextStage plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} />;
  // #callext-completed-report — the same form before and after the report is done: it ends with the
  // follow-up, and saving both finishes the activity (2026-12-08).
  return <CallTextReport plan={plan} isSales={isSales} reload={reload} bumpWf={bumpWf} followUp={followUp} />;
}

// ---- Stage 2: Call / Text — record method + platform; or Cancel Plan / Unable to Call/Text ----
function CallTextStage({
  plan, isSales, reload, bumpWf,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void }) {
  // Pre-selected from the plan (owner, 2026-11-30: chosen at plan time). The rep can still change
  // it - what actually happened is what gets recorded, and it wins everywhere the plan is shown.
  const planned = preselectCallOrText(plan);
  const [type, setType] = useState<'call' | 'text' | ''>(planned);
  const [platform, setPlatform] = useState('');
  const [platformOther, setPlatformOther] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [unableOpen, setUnableOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const platforms = type === 'call' ? CT_CALL_PLATFORMS : type === 'text' ? CT_TEXT_PLATFORMS : [];
  const ready = !!type && !!platform && (platform !== 'Others' || !!platformOther.trim());

  const record = async () => {
    if (!ready) return;
    setSaving(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/communication`, {
        communicationType: type, communicationPlatform: platform,
        communicationPlatformOther: platform === 'Others' ? platformOther.trim() : undefined,
      });
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };
  const doCancelPlan = async () => {
    if (!reason.trim()) return;
    setBusy(true); setErr('');
    try { await api.post(`/visits/plans/${plan.id}/cancel-plan`, { reason }); setCancelOpen(false); setReason(''); await reload(); bumpWf(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const doUnable = async () => {
    if (!reason.trim()) return;
    setBusy(true); setErr('');
    try { await api.post(`/visits/plans/${plan.id}/call-text-unable`, { reason }); setUnableOpen(false); setReason(''); await reload(); bumpWf(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Typography variant="h6" fontWeight={700} mb={1}>Call / Text</Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {isSales ? (
        <Stack spacing={2}>
          {planned && (
            <Typography variant="body2" color="text.secondary">
              Planned: {planned === 'call' ? 'Call' : 'Text'}{type && type !== planned ? ` — recording ${type === 'call' ? 'a call' : 'a text'} instead` : ''}
            </Typography>
          )}
          <Stack direction="row" spacing={1}>
            <Button fullWidth size="large" variant={type === 'call' ? 'contained' : 'outlined'} onClick={() => { setType('call'); setPlatform(''); }}>Call</Button>
            <Button fullWidth size="large" variant={type === 'text' ? 'contained' : 'outlined'} onClick={() => { setType('text'); setPlatform(''); }}>Text</Button>
          </Stack>

          {type && (
            <TextField select size="small" label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {platforms.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
          )}
          {platform === 'Others' && (
            <TextField size="small" label="Other platform *" value={platformOther} onChange={(e) => setPlatformOther(e.target.value)}
              placeholder="Specify the platform used" />
          )}

          <Button variant="contained" size="large" disabled={!ready || saving} onClick={record}>
            {saving ? 'Saving...' : 'Record Call / Text & Continue'}
          </Button>

          <Divider />
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button color="warning" size="small" onClick={() => { setReason(''); setErr(''); setUnableOpen(true); }}>Unable to Call / Text</Button>
            <Button color="error" size="small" onClick={() => { setReason(''); setErr(''); setCancelOpen(true); }}>Cancel Plan</Button>
          </Stack>
        </Stack>
      ) : <Typography variant="body2" color="text.secondary">Awaiting the Sales rep to record the Call / Text.</Typography>}

      <Dialog open={unableOpen} onClose={() => !busy && setUnableOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Unable to Call / Text</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1 }}>
            You could not complete the communication. Enter a reason — you&apos;ll then record a Next Action and the activity will be marked Cancelled (C ✕).
          </Typography>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          <TextField label="Reason *" multiline minRows={3} fullWidth autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUnableOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={doUnable} disabled={!reason.trim() || busy}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={cancelOpen} onClose={() => !busy && setCancelOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Cancel this planned Call / Text?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1 }}>
            This cancels the plan before the communication (Matrix P ✕). The record is kept and a reason is required. A future plan on another date stays possible.
          </Typography>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          <TextField label="Cancellation reason *" multiline minRows={3} fullWidth autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelOpen(false)} disabled={busy}>Keep plan</Button>
          <Button variant="contained" color="error" onClick={doCancelPlan} disabled={!reason.trim() || busy}>Cancel Plan</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

// ---- Stage 3: Call / Text Report ----
function CallTextReport({
  plan, isSales, reload, bumpWf, followUp,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void; followUp?: FollowUpView | null }) {
  const { t } = useT();
  const next = useFollowUpForm(followUp, OPEN_PLAN_STATUSES.includes(plan.status));
  const [recipientName, setRecipientName] = useState(plan.report?.recipientName ?? '');
  const [summary, setSummary] = useState(plan.report?.summary ?? '');
  const [result, setResult] = useState(plan.report?.conversation ?? '');
  const [problems, setProblems] = useState(plan.report?.problems ?? '');
  const [actionPlan, setActionPlan] = useState(plan.report?.actionPlan ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [reportSavedOpen, setReportSavedOpen] = useState(false);

  const missing = [
    ...(recipientName.trim() ? [] : ['Recipient Name']), ...(summary.trim() ? [] : ['Discussion / Summary']),
    ...(result.trim() ? [] : ['Result / Next Action']), ...next.missing,
  ];
  const dirty = next.dirty || JSON.stringify([recipientName, summary, result, problems, actionPlan]) !== JSON.stringify([
    plan.report?.recipientName ?? '', plan.report?.summary ?? '', plan.report?.conversation ?? '',
    plan.report?.problems ?? '', plan.report?.actionPlan ?? '',
  ]);
  useUnsavedGuard(isSales && dirty, { page: true });
  const saveReport = async () => {
    setSaving(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/report`, {
        purposes: plan.report?.purposes ?? [],
        recipientName: recipientName || undefined, summary: summary || undefined,
        conversation: result || undefined, problems: problems || undefined,
        actionPlan: actionPlan || undefined,
        followUp: next.sent,
      });
      await reload(); bumpWf(); next.reset();
      // #report-saved-dialog — confirm only after successful persistence + refresh (never on failure).
      setReportSavedOpen(true);
    } catch (e: unknown) {
      const data = (e as { response?: { data?: { code?: string; message?: string } } })?.response?.data;
      setErr(data?.code === 'REPORT_INCOMPLETE' && data.message ? data.message : errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <ReportSavedDialog open={reportSavedOpen} onClose={() => setReportSavedOpen(false)} followUp={followUp} />
      <Typography variant="h6" fontWeight={700} mb={1}>Call / Text Report</Typography>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      <Stack spacing={2}>
        <TextField label="Recipient Name *" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} disabled={!isSales} />
        <TextField label="Discussion / Summary *" placeholder="What happened during the communication" multiline minRows={2} value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!isSales} />
        <TextField label="Result / Next Action *" placeholder="The result of today's communication / general conclusion" multiline minRows={2} value={result} onChange={(e) => setResult(e.target.value)} disabled={!isSales} />
        <TextField label={t('vd.problems')} placeholder="What went wrong, or what you need help with"
          multiline minRows={2} value={problems} onChange={(e) => setProblems(e.target.value)} disabled={!isSales} />
        <TextField label={t('vd.nextPlan')} placeholder="What you plan to do with this agency next"
          multiline minRows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} disabled={!isSales} />
        <FollowUpFields form={next} disabled={!isSales} />
        {isSales && <StillMissing items={missing} />}
        {isSales && <Button variant="contained" size="large" onClick={saveReport} disabled={missing.length > 0 || saving}>{saving ? 'Saving...' : 'Save Report'}</Button>}
      </Stack>
    </Paper>
  );
}

// ---- "Unable to Call / Text": there is no report, so the follow-up is asked on its own and ends the activity ----
function CallTextUnableFollowUp({
  plan, isSales, reload, bumpWf,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; bumpWf: () => void }) {
  const next = useFollowUpForm(null, true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/call-text-next-action`, { type: next.value.type, at: next.value.date, time: next.value.time });
      await reload(); bumpWf();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Typography variant="h6" fontWeight={700} mb={1}>Next Action</Typography>
      <Alert severity="warning" sx={{ mb: 2 }}>
        Unable to Call / Text — reason: &quot;{plan.checkinSkippedReason}&quot;. Record the Next Action to finish; the activity will be marked Cancelled (C ✕).
      </Alert>
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}
      {isSales && (
        <Stack spacing={1.5}>
          <FollowUpFields form={next} />
          <StillMissing items={next.missing} />
          <Button variant="contained" size="large" onClick={save} disabled={next.missing.length > 0 || saving}>{saving ? 'Saving...' : 'Save & Cancel'}</Button>
        </Stack>
      )}
    </Paper>
  );
}
