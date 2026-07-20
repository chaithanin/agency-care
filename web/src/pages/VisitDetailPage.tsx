import { useEffect, useRef, useState } from 'react';
import {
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
} from '@mui/material';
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
import { useParams } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import AddAgencyDialog from '../components/AddAgencyDialog';
import VisitActivities from './VisitActivities';
import CameraCapture from '../components/CameraCapture';
import ConversationLogPanel from '../components/ConversationLogPanel';
import RequestHelpDialog from '../components/RequestHelpDialog';
import VisitWorkflowPanel from '../components/VisitWorkflowPanel';

interface Photo { id: string; url: string; phase: string }
interface Checkin {
  id: string;
  checkinAt: string;
  checkOutAt?: string | null;
  durationMinutes?: number | null;
  latitude: number;
  longitude: number;
  distanceMeters: number;
  gpsStatus: string;
  isMockGps?: boolean;
  contactName?: string | null;
  contactPosition?: string | null;
  contactPhone?: string | null;
  photos: Photo[];
}
interface Report { purposes: string[]; summary?: string; conversation?: string; problems?: string; actionPlan?: string; visitType?: string; newLeads?: number; nextVisitDate?: string }
interface RptStatus { enforced: boolean; complete: boolean; missing: string[]; items: { key: string; label: string; ok: boolean }[] }
interface WorkPhoto { id: string; url: string; caption?: string | null }
interface Plan {
  id: string;
  status: string;
  note?: string;
  agency: { code: string; name: string; latitude?: number; longitude?: number; phone?: string };
  employee: { name: string };
  checkin?: Checkin | null;
  report?: Report | null;
  workPhotos?: WorkPhoto[];
  outcome?: string | null;
  nextActionType?: string | null;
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
  s === 'in_area' ? ('success' as const) : s === 'near' ? ('warning' as const) : ('error' as const);
const gpsChipI18nKey = (s: string) =>
  s === 'in_area' ? 'vd.gpsInArea' : s === 'near' ? 'vd.gpsNear' : 'vd.gpsOut';

export default function VisitDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { t } = useT();
  // Who can act on this page: sales/closer (task owner) + manager/admin (acting on behalf/reviewing)
  const isSales = ['sales', 'closer', 'manager', 'admin', 'super_admin'].includes(user?.activeRole ?? user?.role ?? '');
  const [plan, setPlan] = useState<Plan | null>(null);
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

  const load = () => api.get(`/visits/plans/${id}`).then((r) => setPlan(r.data));
  useEffect(() => {
    load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ขอพิกัดแบบ Promise — คืน coords หรือ throw GeolocationPositionError
  const getPosition = (opts: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, opts),
    );

  const geoErrMsg = (err: GeolocationPositionError): string => {
    if (err.code === err.PERMISSION_DENIED)
      return 'Location permission denied. Please allow location access for this site in your browser/phone settings, then try again.';
    if (err.code === err.POSITION_UNAVAILABLE)
      return 'Cannot determine your location. Turn on GPS/Location and make sure you have a signal, then try again.';
    if (err.code === err.TIMEOUT)
      return 'Getting your location timed out. Move to an open area and try again.';
    return `Failed to read GPS: ${err.message}`;
  };

  const checkin = async () => {
    setError('');
    if (!window.isSecureContext) return setError('GPS requires a secure (HTTPS) connection.');
    if (!navigator.geolocation) return setError(t('vd.noGpsDevice'));
    setBusy(true);
    try {
      // 1) ลองความแม่นยำสูงก่อน (12s) → 2) ถ้า timeout/ไม่ได้ ลอง low-accuracy (10s, cache 60s)
      let pos: GeolocationPosition;
      try {
        pos = await getPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
      } catch (e1) {
        const err = e1 as GeolocationPositionError;
        if (err.code === err.PERMISSION_DENIED) { setError(geoErrMsg(err)); setBusy(false); return; }
        pos = await getPosition({ enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
      }
      await api.post(`/visits/plans/${id}/checkin`, {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      });
      await load();
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e && 'PERMISSION_DENIED' in e) {
        setError(geoErrMsg(e as GeolocationPositionError));
      } else {
        setError(errMsg(e));
      }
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
    if (!reason.trim()) return;
    setError('');
    try {
      await api.post(`/visits/plans/${id}/reschedule`, { reason, newDate: newDate || undefined });
      setRsOpen(false); setReason(''); setNewDate('');
      await load();
    } catch (e) { setError(errMsg(e)); }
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

  if (!plan) return <CircularProgress />;

  return (
    <Box>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-start' }} spacing={1}>
          <Box>
            <Typography variant="h5" fontWeight={700}>{plan.agency.name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {plan.agency.code} · {t('c.seller')}: {plan.employee.name}
            </Typography>
            {plan.agency.phone && <Typography variant="body2">{t('c.phone')}: {plan.agency.phone}</Typography>}
            <Stack direction="row" spacing={1} mt={1} flexWrap="wrap" useFlexGap>
              <Chip size="small" label={`${t('vd.statusLbl')}: ${plan.status}`} color={plan.status === 'done' ? 'success' : 'default'} />
              {plan.agency.latitude != null ? (
                <Chip size="small" color="success" clickable component="a"
                  href={`https://www.google.com/maps/search/?api=1&query=${plan.agency.latitude},${plan.agency.longitude}`}
                  target="_blank" label={t('vd.openMap')} />
              ) : (
                <Chip size="small" color="warning" label={t('vd.noGps')} />
              )}
            </Stack>
          </Box>
          {isSales && (
            <Stack direction="row" spacing={1} flexShrink={0}>
              <Button variant="outlined" size="small" color="warning" startIcon={<HelpOutlineIcon />} onClick={() => setHelpOpen(true)}>
                Request Help
              </Button>
              <Button variant="outlined" size="small" startIcon={<EditIcon />} onClick={() => setEditOpen(true)}>Edit</Button>
              {plan.status !== 'done' && (
                <Button variant="contained" size="small" color="success" startIcon={<CheckCircleIcon />}
                  disabled={completing} onClick={complete}>Complete</Button>
              )}
            </Stack>
          )}
        </Stack>
      </Paper>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* Guided workflow: stepper + checklist + outcome + next action */}
      <VisitWorkflowPanel planId={plan.id} isSales={isSales} />

      {!plan.checkin ? (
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
              onClick={() => { setError(''); setRsOpen(true); }}>
              {t('vd.reschedule')}
            </Button>
          </Paper>
        ) : (
          <Alert severity="info" sx={{ mb: 2 }}>{t('vd.noCheckin')}</Alert>
        )
      ) : (
        <CheckedInSection plan={plan} isSales={isSales} reload={load} salesName={plan.employee.name} agencyName={plan.agency.name} />
      )}

      {/* ---- Work photos (can upload anytime) ---- */}
      <Paper sx={{ p: 2, mt: 2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
          <Typography variant="h6" fontWeight={700}>{t('vd.workPhotos')}</Typography>
          {isSales && (
            <Stack direction="row" spacing={1}>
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
        </Stack>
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
      </Paper>

      {/* ---- Reschedule dialog ---- */}
      <Dialog open={rsOpen} onClose={() => setRsOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('vd.reschedule')} — {plan.agency.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <TextField label={t('vd.reason')} multiline minRows={2} value={reason}
              onChange={(e) => setReason(e.target.value)} required autoFocus />
            <TextField label={t('vd.newDate')} type="date" value={newDate}
              onChange={(e) => setNewDate(e.target.value)} InputLabelProps={{ shrink: true }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRsOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" color="warning" onClick={doReschedule} disabled={!reason.trim()}>{t('vd.confirmResched')}</Button>
        </DialogActions>
      </Dialog>

      <CameraCapture open={camOpen} onClose={() => setCamOpen(false)} onCapture={uploadWork} />

      {/* Request Help — pre-linked to this visit + agency */}
      <RequestHelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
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
  plan, isSales, reload, salesName, agencyName,
}: { plan: Plan; isSales: boolean; reload: () => Promise<void>; salesName: string; agencyName: string }) {
  const { t } = useT();
  const checkin = plan.checkin!;
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<string>('office');
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');

  const [purposes, setPurposes] = useState<string[]>(plan.report?.purposes ?? []);
  const [visitType, setVisitType] = useState<string>(plan.report?.visitType ?? 'visit_agency');
  const [newLeads, setNewLeads] = useState<string>(plan.report?.newLeads != null ? String(plan.report.newLeads) : '');
  const [summary, setSummary] = useState(plan.report?.summary ?? '');
  const [conversation, setConversation] = useState(plan.report?.conversation ?? '');
  const [problems, setProblems] = useState(plan.report?.problems ?? '');
  const [actionPlan, setActionPlan] = useState(plan.report?.actionPlan ?? '');
  const [nextVisitDate, setNextVisitDate] = useState(plan.report?.nextVisitDate ? plan.report.nextVisitDate.slice(0, 10) : '');
  const [savingReport, setSavingReport] = useState(false);

  // contact (person met)
  const [cName, setCName] = useState(checkin.contactName ?? '');
  const [cPos, setCPos] = useState(checkin.contactPosition ?? '');
  const [cPhone, setCPhone] = useState(checkin.contactPhone ?? '');

  // follow-up
  const [tasks, setTasks] = useState<FollowUp[]>([]);
  const [ftTitle, setFtTitle] = useState('');
  const [ftDue, setFtDue] = useState('');
  const loadTasks = () => api.get(`/visits/plans/${plan.id}/followups`).then((r) => setTasks(r.data));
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
    setErr('');
    try { await api.patch(`/visits/checkins/${checkin.id}/contact`, { contactName: cName, contactPosition: cPos, contactPhone: cPhone }); await reload(); }
    catch (e) { setErr(errMsg(e)); }
  };
  const saveReport = async () => {
    setSavingReport(true); setErr('');
    try {
      await api.post(`/visits/plans/${plan.id}/report`, {
        purposes, visitType,
        newLeads: newLeads !== '' ? Number(newLeads) : undefined,
        summary: summary || undefined, conversation: conversation || undefined,
        problems: problems || undefined, actionPlan: actionPlan || undefined,
        nextVisitDate: nextVisitDate || undefined,
      });
      await reload(); await loadRpt();
    } catch (e) { setErr(errMsg(e)); } finally { setSavingReport(false); }
  };
  const addTask = async () => {
    if (!ftTitle.trim()) return;
    try {
      await api.post(`/visits/plans/${plan.id}/followups`, { title: ftTitle, dueDate: ftDue || undefined });
      setFtTitle(''); setFtDue(''); await loadTasks();
    } catch (e) { setErr(errMsg(e)); }
  };
  const toggleTask = async (tid: string) => { await api.patch(`/visits/followups/${tid}/toggle`); await loadTasks(); };
  const togglePurpose = (k: string) => setPurposes((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  const dur = checkin.durationMinutes;

  return (
    <Box>
      <Alert severity={checkin.gpsStatus === 'in_area' ? 'success' : 'warning'} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Chip size="small" color={gpsChipColor(checkin.gpsStatus)} label={t(gpsChipI18nKey(checkin.gpsStatus))} />
          <span>{t('vd.distanceAway')} {checkin.distanceMeters} {t('vd.meters')} · {t('vd.checkinTime')} {new Date(checkin.checkinAt).toLocaleTimeString('th-TH')}</span>
          {checkin.checkOutAt && <span>· {t('vd.checkoutTime')} {new Date(checkin.checkOutAt).toLocaleTimeString('th-TH')}</span>}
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

      {/* Person met */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="subtitle1" fontWeight={700} mb={1}>{t('vd.contact')}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField label={t('vd.contactName')} size="small" value={cName} onChange={(e) => setCName(e.target.value)} disabled={!isSales} fullWidth />
          <TextField label={t('vd.contactPos')} size="small" value={cPos} onChange={(e) => setCPos(e.target.value)} disabled={!isSales} fullWidth />
          <TextField label={t('c.phone')} size="small" value={cPhone} onChange={(e) => setCPhone(e.target.value)} disabled={!isSales} fullWidth />
          {isSales && <Button onClick={saveContact} variant="contained">{t('common.save')}</Button>}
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

      {/* POSM + sales */}
      <VisitActivities visitPlanId={plan.id} isSales={isSales} />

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
          <TextField label="Conversation *" placeholder="สิ่งที่คุยกับ agency วันนี้" multiline minRows={2} value={conversation} onChange={(e) => setConversation(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.problems')} multiline minRows={2} value={problems} onChange={(e) => setProblems(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.followNext')} multiline minRows={2} value={actionPlan} onChange={(e) => setActionPlan(e.target.value)} disabled={!isSales} />
          <TextField label={t('vd.nextVisitDate')} type="date" value={nextVisitDate} onChange={(e) => setNextVisitDate(e.target.value)} disabled={!isSales} InputLabelProps={{ shrink: true }} sx={{ width: 220 }} />
          {isSales && <Button variant="contained" onClick={saveReport} disabled={savingReport}>{savingReport ? t('vd.savingReport') : t('vd.saveReport')}</Button>}
        </Stack>
      </Paper>

      {/* Conversation log (editable + version history) — add/edit after check-out */}
      <ConversationLogPanel visitPlanId={plan.id} />

      {/* Follow-up tasks */}
      <Paper sx={{ p: 2 }}>
        <Typography variant="h6" fontWeight={700} mb={1}>{t('vd.followup')}</Typography>
        {isSales && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} mb={1}>
            <TextField label={t('vd.task')} size="small" value={ftTitle} onChange={(e) => setFtTitle(e.target.value)} fullWidth />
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
                  <IconButton edge="end" onClick={() => toggleTask(task.id)} title={t('vd.toggleStatus')}>
                    <Checkbox checked={task.status === 'done'} />
                  </IconButton>
                }>
                <ListItemText
                  primary={<span style={{ textDecoration: task.status === 'done' ? 'line-through' : 'none' }}>{task.title}</span>}
                  secondary={task.dueDate ? `${t('vd.dueDate')} ${new Date(task.dueDate).toLocaleDateString('th-TH')}` : undefined}
                />
              </ListItem>
            ))}
          </List>
        )}
      </Paper>
    </Box>
  );
}
