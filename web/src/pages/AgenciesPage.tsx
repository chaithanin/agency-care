import { splitTags } from '../components/agency/AgencyTagsEditor';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams} from 'react-router-dom';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  InputAdornment,
  LinearProgress,
  MenuItem,
  Paper,
  Slide,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  ToggleButton,
  ToggleButtonGroup,
  Autocomplete,
  FormControlLabel,
} from '@mui/material';
import AddAgencyDialog from '../components/AddAgencyDialog';
import CreateWorkflowDialog from '../components/CreateWorkflowDialog';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import HistoryIcon from '@mui/icons-material/History';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import EditNoteIcon from '@mui/icons-material/EditNote';
import PersonAddIcon from '@mui/icons-material/PersonAdd';
import DirectionsWalkIcon from '@mui/icons-material/DirectionsWalk';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import MonetizationOnIcon from '@mui/icons-material/MonetizationOn';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { api, errMsg } from '../api/client';
import {
  PLAN_ACTIVITY_OPTIONS, type PlanActivity, type SpreadLayout, type SpreadRow,
  activityDefaults, attachFilesToPlans, layoutToRows, perDayFor, rowsMissingCallOrText, rowsToItems,
} from '../api/planSpread';
import PlanSpreadReview from '../components/PlanSpreadReview';
import PendingAttachments from '../components/PendingAttachments';
import { coordsFrom } from '../utils/coords';
import { AGENCY_TYPE_FILTERS, matchesAgencyType } from '../utils/agencyTypeFilter';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { useT } from '../i18n';
import { exportAgencyListPdf } from '../utils/exportAgencyPdf';
import { RowNoCell, RowNoHead, RowNoText } from '../components/RowNo';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import DownloadIcon from '@mui/icons-material/Download';
import AgencyQuickActions from '../components/agency/AgencyQuickActions';
import { useAuth } from '../auth/AuthContext';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { ASSIGNEE_POSITIONS, assigneeChoices, managesAssignments, mayAssignAgencies } from '../auth/assignmentAccess';
import { useRealtime } from '../realtime/realtime';
import { businessToday } from '../utils/today';
import { withUpcoming } from '../utils/timelineEvents';
import {
  LAST_ACTIVITY_FILTERS, LAST_KIND_COLOR, LAST_KIND_LABEL, matchesLastActivity, noteByline, sinceLabel,
  type LastActivity, type LatestNote,
} from '../utils/agencyLastActivity';

/** ค่าพิเศษของฟิลเตอร์ Seller = agency ที่ยังไม่ได้ assign ใครเลย */
const SELLER_NONE = '__none__';

/** คอลัมน์ที่คลิกหัวตารางเพื่อเรียงได้ */
type SortKey =
  | 'code' | 'name' | 'grade' | 'tags' | 'seller' | 'lastVisit'
  | 'visits' | 'calls' | 'clients' | 'commission' | 'tier' | 'zone'
  | 'units' | 'lastSale' | 'visitsMade' | 'callsMade' | 'customers'
  | 'lastVisitMade' | 'lastCall' | 'lastText' | 'lastActivity' | 'latestNote';

/**
 * One agency's figures on the Master Agency list (owner, 2026-12-10: "how many units they sold for
 * us, what is the last sales, which projects, how many time we visited them, call them, they bring
 * us customer"). From `GET /agencies/master-stats`, by the agency page's own definitions; an agency
 * the answer leaves out did nothing that is counted, and reads as zeros.
 */
interface MasterFigures {
  unitsSold: number; dealsWon: number; salesValue: number; projects: string[];
  lastSale: { date: string; basis: string; project: string | null; unit: string | null } | null;
  undatedWon: number;
  visitsWeMade: number; lastVisitWeMade: string | null;
  callsWeMade: number; theyVisitedUs: number; customersBrought: number;
  /**
   * The last visit, call and text, and the newest of those and the last sale (manager, 2026-12-12).
   * Read by one rule over every worked plan (api last-activity.rules), so a Matrix C is a call here.
   * Optional: an older answer has none and reads as never.
   */
  lastVisit?: string | null; lastCall?: string | null; lastText?: string | null;
  lastActivity?: LastActivity | null;
}
const NO_FIGURES: MasterFigures = {
  unitsSold: 0, dealsWon: 0, salesValue: 0, projects: [], lastSale: null, undatedWon: 0,
  visitsWeMade: 0, lastVisitWeMade: null, callsWeMade: 0, theyVisitedUs: 0, customersBrought: 0,
  lastVisit: null, lastCall: null, lastText: null, lastActivity: null,
};

/** A last day, compact: "3 days ago", the date itself on hover; "—" when never. */
function LastDay({ day, today, what }: { day?: string | null; today: string; what: string }) {
  if (!day) {
    return <Tooltip title={`No ${what} recorded`}><Typography variant="caption" color="text.disabled">—</Typography></Tooltip>;
  }
  return (
    <Tooltip title={`${what[0].toUpperCase()}${what.slice(1)}: ${formatDate(day)}`}>
      <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>{sinceLabel(day, today)}</Typography>
    </Tooltip>
  );
}

/** The newest activity and its kind, as a chip and a day. */
function LastActivityCell({ last, today }: { last?: LastActivity | null; today: string }) {
  if (!last) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Tooltip title={`${LAST_KIND_LABEL[last.kind]} on ${formatDate(last.date)}`}>
      <Stack direction="row" spacing={0.5} alignItems="center" sx={{ whiteSpace: 'nowrap' }}>
        <Chip size="small" color={LAST_KIND_COLOR[last.kind]} label={LAST_KIND_LABEL[last.kind]} sx={{ height: 18, fontSize: 10 }} />
        <Typography variant="caption">{sinceLabel(last.date, today)}</Typography>
      </Stack>
    </Tooltip>
  );
}

/** What the seller last wrote: one line here, the whole of it with who and when on hover. */
function NoteCell({ note, lines = 1 }: { note?: LatestNote | null; lines?: number }) {
  if (!note) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Tooltip title={(
      <Box sx={{ whiteSpace: 'pre-wrap' }}>
        <Typography variant="body2">{note.text}</Typography>
        <Typography variant="caption" sx={{ opacity: 0.8 }}>{noteByline(note, formatDateTime(note.date))}</Typography>
      </Box>
    )}>
      <Typography variant="caption" sx={{
        display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word',
      }}>
        {note.text}
      </Typography>
    </Tooltip>
  );
}

/** The agency page, opened on the tab that lists the rows behind a figure. */
const agencyTab = (id: string, tab: string) => `/agencies/${id}?tab=${encodeURIComponent(tab)}`;

/** A figure on the list that opens its rows on the agency's page. */
function FigureLink({ value, to, title, muted }: { value: string; to: string; title: string; muted?: boolean }) {
  const navigate = useNavigate();
  return (
    <Tooltip title={title}>
      <Typography variant="body2" role="link" tabIndex={0} aria-label={title}
        color={muted ? 'text.disabled' : undefined}
        sx={{ cursor: 'pointer', whiteSpace: 'nowrap', '&:hover': { textDecoration: 'underline' } }}
        onClick={() => navigate(to)}
        onKeyDown={(e) => { if (e.key === 'Enter') navigate(to); }}>
        {value}
      </Typography>
    </Tooltip>
  );
}

function SortHead({ k, label, minWidth, width, align, sortKey, sortDir, onSort }: {
  k: SortKey; label: string; minWidth: number; width?: number | string; align?: 'center' | 'right';
  sortKey: SortKey | ''; sortDir: 'asc' | 'desc'; onSort: (k: SortKey) => void;
}) {
  const active = sortKey === k;
  return (
    <TableCell align={align} sx={{ minWidth, width }} sortDirection={active ? sortDir : false}>
      <TableSortLabel active={active} direction={active ? sortDir : 'asc'} onClick={() => onSort(k)}>
        {label}
      </TableSortLabel>
    </TableCell>
  );
}

interface Agency {
  id: string;
  code: string;
  name: string;
  level: string;
  status: string;
  province?: string;
  zone?: string;
  address?: string;
  phone?: string;
  email?: string;
  ownerName?: string;
  managerName?: string;
  lineId?: string;
  website?: string;
  classification?: string;
  officeType?: string;
  gradeQuality?: string;
  gradeRelationship?: string;
  priority?: string;
  source?: string;
  tags?: string;
  remark?: string;
  latitude?: number;
  longitude?: number;
  geocodeSource?: string | null;
  tier?: string;
  pipelineStage?: string;
  automationPaused?: boolean;
  assignments: { employee: { id: string; name: string; code: string } }[];
  agreementActive?: boolean | null;
  agreementExpiry?: string | null;
  agreementStartDate?: string | null;
  /** company | freelance, unset until someone sets it; `isOnline` is its own flag beside it. */
  agencyType?: string | null;
  isOnline?: boolean;
  lastVisitDate?: string | null;
  completedVisits?: number;
  callCount?: number;
  appointmentCount?: number;
  totalCommission?: number;
  totalBonus?: number;
  logo?: string | null;
}

interface CommissionRecord {
  id: string;
  type: string;
  amount: number;
  periodDate: string;
  description?: string;
  createdAt: string;
}

function CommissionDialog({ agency, onClose }: { agency: Agency; onClose: () => void }) {
  const [records, setRecords] = useState<CommissionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ type: 'commission', amount: '', periodDate: new Date().toISOString().slice(0, 7) + '-01', description: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true); setLoadError(null);
    api.get(`/agencies/${agency.id}/commissions`)
      .then((r) => setRecords(r.data))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [agency.id]);

  const save = async () => {
    if (!form.amount) { setErr('Enter the amount'); return; }
    if (Number(form.amount) < 0) { setErr('Amount cannot be negative'); return; }
    if (!form.periodDate) { setErr('Enter the period'); return; }
    setSaving(true); setErr('');
    try {
      await api.post(`/agencies/${agency.id}/commissions`, {
        type: form.type,
        amount: Number(form.amount),
        periodDate: form.periodDate,
        description: form.description || undefined,
      });
      setForm({ type: 'commission', amount: '', periodDate: new Date().toISOString().slice(0, 7) + '-01', description: '' });
      load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  const del = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this entry?', message: "This can't be undone.", destructive: true }))) return;
    try {
      await api.delete(`/agencies/${agency.id}/commissions/${id}`);
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const totalComm = records.filter((r) => r.type === 'commission').reduce((s, r) => s + Number(r.amount), 0);
  const totalBonus = records.filter((r) => r.type === 'bonus').reduce((s, r) => s + Number(r.amount), 0);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Commission / Bonus — {agency.name}</DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={2} mb={2}>
          <Paper variant="outlined" sx={{ p: 1.5, flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" color="text.secondary">Total Commission</Typography>
            <Typography variant="h6" fontWeight={700} color="success.main">{formatMoney(totalComm)}</Typography>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.5, flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" color="text.secondary">Total Bonus</Typography>
            <Typography variant="h6" fontWeight={700} color="warning.main">{formatMoney(totalBonus)}</Typography>
          </Paper>
        </Stack>

        <Stack spacing={1.5} mb={2}>
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Type" value={form.type}
              onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} sx={{ minWidth: 130 }}>
              <MenuItem value="commission">Commission</MenuItem>
              <MenuItem value="bonus">Bonus</MenuItem>
            </TextField>
            <TextField size="small" label="Amount (THB)" type="number" required inputProps={{ min: 0 }} value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} sx={{ flex: 1 }} />
            <TextField size="small" type="date" label="Period" required value={form.periodDate}
              onChange={(e) => setForm((f) => ({ ...f, periodDate: e.target.value }))}
              InputLabelProps={{ shrink: true }} />
          </Stack>
          <TextField size="small" label="Remarks" value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
          {err && <Alert severity="error" sx={{ py: 0 }}>{err}</Alert>}
          <Button variant="contained" size="small" onClick={save} disabled={saving || !form.amount}>
            Save
          </Button>
        </Stack>

        <Divider sx={{ mb: 1 }} />
        {loading && records.length > 0 && <LinearProgress />}
        {loadError ? <LoadError what="commission entries" error={loadError} onRetry={load} compact /> : (
        <TableContainer sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Period</TableCell>
              <TableCell>Type</TableCell>
              <TableCell align="right">Amount</TableCell>
              <TableCell>Remarks</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && records.length === 0 && <TableSkeleton rows={3} cols={5} />}
            {records.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{formatDate(r.periodDate)}</TableCell>
                <TableCell><Chip size="small" label={r.type} color={r.type === 'commission' ? 'success' : 'warning'} /></TableCell>
                <TableCell align="right">{formatMoney(r.amount)}</TableCell>
                <TableCell>{r.description || '—'}</TableCell>
                <TableCell>
                  <Tooltip title="Delete entry">
                    <IconButton size="small" color="error" aria-label="Delete entry" onClick={() => del(r.id)}>
                      <Typography fontSize={12}>✕</Typography>
                    </IconButton>
                  </Tooltip>
                </TableCell>
              </TableRow>
            ))}
            {records.length === 0 && !loading && (
              <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                <EmptyState title="No commission or bonus entries yet" message="Add the first entry with the form above." />
              </TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        </TableContainer>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

const gradeColor = (g?: string): 'success' | 'info' | 'warning' | 'error' | 'default' => {
  if (!g) return 'default';
  const u = g.toUpperCase();
  if (u === 'S' || u === 'A') return 'success';
  if (u === 'B') return 'info';
  if (u === 'C') return 'warning';
  if (u === 'D' || u === 'F') return 'error';
  return 'default';
};


interface TimelineEvent {
  type: string; date: string; actor?: string; icon?: string;
  description: string;
  metadata?: {
    status?: string; visitType?: string; purposes?: string[];
    summary?: string; interestLevel?: string | null; newLeads?: number;
    checkinAt?: string; duration?: number; employee?: string;
    before?: Record<string, any>; after?: Record<string, any>; changes?: string[];
  };
}

// ── Agency Timeline Dialog ─────────────────────────────────────────────────

function TimelineDotIcon({ icon }: { icon?: string }) {
  const sx = { width: 32, height: 32, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 };
  if (icon === 'create') return <Box sx={{ ...sx, bgcolor: 'success.main' }}><AddCircleOutlineIcon sx={{ fontSize: 18, color: '#fff' }} /></Box>;
  if (icon === 'edit') return <Box sx={{ ...sx, bgcolor: 'primary.main' }}><EditNoteIcon sx={{ fontSize: 18, color: '#fff' }} /></Box>;
  if (icon === 'person') return <Box sx={{ ...sx, bgcolor: 'secondary.main' }}><PersonAddIcon sx={{ fontSize: 18, color: '#fff' }} /></Box>;
  return <Box sx={{ ...sx, bgcolor: 'info.main' }}><DirectionsWalkIcon sx={{ fontSize: 18, color: '#fff' }} /></Box>;
}

function AgencyTimelineDialog({ agencyId, agencyName, onClose, onEdit }: { agencyId: string; agencyName: string; onClose: () => void; onEdit: () => void }) {
  const { t } = useT();
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState<any>(null);
  const [enrich, setEnrich] = useState({ marketingMaterials: '', promotions: '', groupChatLink: '', agreementStartDate: '', agreementExpiry: '', agreementActive: false });
  const [savingEnrich, setSavingEnrich] = useState(false);
  const [agFiles, setAgFiles] = useState<{ name: string; path: string; type?: string; uploadedAt?: string }[]>([]);
  const [uploadingAg, setUploadingAg] = useState(false);

  const uploadAgreement = async (file: File) => {
    setUploadingAg(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const { data } = await api.post(`/agencies/${agencyId}/agreement-file`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setAgFiles(data.agreementFiles ?? []);
    } catch (e) { toast.error(errMsg(e)); } finally { setUploadingAg(false); }
  };
  const removeAgreement = async (path: string) => {
    if (!(await confirmAction({ title: 'Delete this agreement document?', message: "The file will be removed from this agency. This can't be undone.", destructive: true }))) return;
    try { const { data } = await api.delete(`/agencies/${agencyId}/agreement-file`, { data: { path } }); setAgFiles(data.agreementFiles ?? []); } catch (e) { toast.error(errMsg(e)); }
  };
  const openAgreement = async (path: string) => {
    // proxy-download (auth-gated) → open the private file as a blob
    try {
      const res = await api.get(`/agencies/${agencyId}/agreement-file/download`, { params: { path }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(errMsg(e)); }
  };

  const loadEvents = () => {
    setLoading(true); setErr('');
    api.get(`/agencies/${agencyId}/timeline`)
      // the plans ahead come apart from the history now (`upcoming`); this list shows both, as before
      .then((r) => setEvents(withUpcoming<TimelineEvent>(r.data)))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadEvents();
    api.get(`/agencies/${agencyId}`).then((r) => {
      setInfo(r.data);
      setEnrich({
        marketingMaterials: r.data.marketingMaterials ?? '', promotions: r.data.promotions ?? '', groupChatLink: r.data.groupChatLink ?? '',
        agreementStartDate: r.data.agreementStartDate ? String(r.data.agreementStartDate).slice(0, 10) : '',
        agreementExpiry: r.data.agreementExpiry ? String(r.data.agreementExpiry).slice(0, 10) : '',
        agreementActive: !!r.data.agreementActive,
      });
      setAgFiles(Array.isArray(r.data.agreementFiles) ? r.data.agreementFiles : []);
    }).catch(() => {});
  }, [agencyId]);

  const saveEnrich = async () => {
    setSavingEnrich(true);
    try {
      await api.patch(`/agencies/${agencyId}`, {
        marketingMaterials: enrich.marketingMaterials,
        promotions: enrich.promotions,
        groupChatLink: enrich.groupChatLink,
        agreementStartDate: enrich.agreementStartDate || undefined,
        agreementExpiry: enrich.agreementExpiry || undefined,
        // auto-activate the agreement when an expiry date is set
        agreementActive: enrich.agreementExpiry ? true : enrich.agreementActive,
      });
    } catch (e) { toast.error(errMsg(e)); } finally { setSavingEnrich(false); }
  };

  const mapLink = info?.latitude != null && info?.longitude != null
    ? `https://www.google.com/maps/search/?api=1&query=${info.latitude},${info.longitude}` : null;
  const socialLinks: [string, string | null][] = info ? [
    ['Website', info.website], ['Facebook', info.facebook], ['Instagram', info.instagram],
    ['TikTok', info.tiktok], ['LinkedIn', info.linkedin], ['Group Chat', enrich.groupChatLink], ['Map', mapLink],
  ] : [];

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <HistoryIcon /> {t('ag.history')} — {agencyName}
      </DialogTitle>
      <DialogContent dividers>
        {info && (
          <Box sx={{ mb: 2, p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Details & Links</Typography>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              {info.nationality && <Chip size="small" label={`Nationality: ${info.nationality}`} />}
              {info.phone && <Chip size="small" label={`📞 ${info.phone}`} />}
              {info.email && <Chip size="small" label={`✉ ${info.email}`} />}
              {info.managerName && <Chip size="small" label={`Manager: ${info.managerName}`} />}
              {info.totalUnitsSold != null && <Chip size="small" color="success" label={`Total sold: ${info.totalUnitsSold} units`} />}
              {info.paidAds && <Chip size="small" color="error" label="Paid Ads" />}
              {info.agreementActive && <Chip size="small" color="primary" label={`Agreement until ${formatDate(info.agreementExpiry)}`} />}
            </Stack>
            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              {socialLinks.filter(([, url]) => url).map(([label, url]) => (
                <Chip key={label} size="small" variant="outlined" color="info" clickable component="a" href={url as string} target="_blank" label={label} />
              ))}
            </Stack>
            <Stack spacing={1} sx={{ mt: 1 }}>
              <TextField size="small" label="Marketing materials provided" value={enrich.marketingMaterials} onChange={(e) => setEnrich({ ...enrich, marketingMaterials: e.target.value })} fullWidth multiline />
              <TextField size="small" label="Current promotions / offers" value={enrich.promotions} onChange={(e) => setEnrich({ ...enrich, promotions: e.target.value })} fullWidth multiline />
              <TextField size="small" label="Group chat link (LINE/WhatsApp)" value={enrich.groupChatLink} onChange={(e) => setEnrich({ ...enrich, groupChatLink: e.target.value })} fullWidth />
              <Divider textAlign="left"><Typography variant="caption">Agreement</Typography></Divider>
              <Stack direction="row" spacing={1}>
                <TextField size="small" type="date" label="Agreement Start Date" value={enrich.agreementStartDate} onChange={(e) => setEnrich({ ...enrich, agreementStartDate: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
                <TextField size="small" type="date" label="Agreement Expiry Date" value={enrich.agreementExpiry} onChange={(e) => setEnrich({ ...enrich, agreementExpiry: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1 }} />
              </Stack>
              {(() => {
                const cd = agreementCountdown(enrich.agreementExpiry, true);
                if (!cd) return enrich.agreementExpiry ? <Typography variant="caption" color="success.main">✓ Agreement not yet in warning period (more than 60 days left)</Typography> : null;
                const pct = Math.max(0, Math.min(100, (cd.days / 60) * 100));
                return (
                  <Box>
                    <Stack direction="row" justifyContent="space-between"><Typography variant="caption" color={`${cd.color}.main`} fontWeight={700}>{cd.label}</Typography><Typography variant="caption" color="text.secondary">Alert sales at 30/15/7 days</Typography></Stack>
                    <LinearProgress variant="determinate" value={pct} color={cd.color === 'default' ? 'info' : cd.color} sx={{ height: 8, borderRadius: 4, mt: 0.5 }} />
                  </Box>
                );
              })()}
              {/* Agreement documents (upload) */}
              <Box>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                  <Typography variant="caption" fontWeight={600}>Agreement Documents</Typography>
                  <Button component="label" size="small" variant="outlined" disabled={uploadingAg}>
                    {uploadingAg ? 'Uploading…' : '+ Upload File'}
                    <input hidden type="file" accept="application/pdf,image/*,.doc,.docx" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadAgreement(f); e.currentTarget.value = ''; }} />
                  </Button>
                </Stack>
                {agFiles.length === 0
                  ? <Typography variant="caption" color="text.disabled">No documents yet</Typography>
                  : (
                    <Stack spacing={0.5}>
                      {agFiles.map((f) => (
                        <Stack key={f.path} direction="row" alignItems="center" spacing={1} justifyContent="space-between">
                          <Chip size="small" variant="outlined" color="primary" clickable onClick={() => openAgreement(f.path)}
                            label={`📎 ${f.name}`} sx={{ maxWidth: 260 }} />
                          <Button size="small" color="error" onClick={() => removeAgreement(f.path)}>Delete</Button>
                        </Stack>
                      ))}
                    </Stack>
                  )}
              </Box>
              <Button size="small" variant="outlined" onClick={saveEnrich} disabled={savingEnrich} sx={{ alignSelf: 'flex-start' }}>{savingEnrich ? 'Saving…' : 'Save'}</Button>
            </Stack>
          </Box>
        )}
        {loading && <ListSkeleton rows={4} />}
        {err && !loading && <LoadError what="agency history" error={err} onRetry={loadEvents} compact />}
        {!loading && !err && events.length === 0 && (
          <EmptyState icon={<HistoryIcon />} title={t('ag.noHistory')} message="Visits, calls and changes for this agency are recorded here automatically." />
        )}
        {events.map((ev, i) => (
          <Box key={i} sx={{ display: 'flex', gap: 2, mb: 2 }}>
            {/* Dot + connector */}
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <TimelineDotIcon icon={ev.icon} />
              {i < events.length - 1 && (
                <Box sx={{ width: 2, flex: 1, bgcolor: 'divider', mt: 0.5, mb: 0.5, minHeight: 24 }} />
              )}
            </Box>
            {/* Content */}
            <Box sx={{ flex: 1, pb: 1 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                <Typography variant="body2" fontWeight={700}>{ev.description}</Typography>
                <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap', ml: 1 }}>
                  {formatDateTime(ev.date)}
                </Typography>
              </Stack>
              {ev.actor && (
                <Typography variant="caption" color="text.secondary">{t('ag.by')} {ev.actor}</Typography>
              )}
              {ev.type === 'visit' && ev.metadata && (
                <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
                  {ev.metadata.interestLevel && (
                    <Chip size="small" color={statusColor(ev.metadata.interestLevel, 'interest')}
                      label={`${t('ag.interest')}: ${ev.metadata.interestLevel}`} />
                  )}
                  {(ev.metadata.newLeads ?? 0) > 0 && (
                    <Chip size="small" color="success" label={`Lead: ${ev.metadata.newLeads}`} />
                  )}
                  {ev.metadata.duration != null && (
                    <Chip size="small" variant="outlined" label={`${ev.metadata.duration} ${t('ag.minutes')}`} />
                  )}
                  {ev.metadata.summary && (
                    <Typography variant="caption" color="text.secondary" display="block" mt={0.5} sx={{ whiteSpace: 'pre-line' }}>
                      {ev.metadata.summary}
                    </Typography>
                  )}
                </Stack>
              )}
              {ev.type === 'updated' && ev.metadata?.changes && (
                <Typography variant="caption" color="text.secondary">
                  {t('ag.changed')}: {ev.metadata.changes.join(', ')}
                </Typography>
              )}
              {i < events.length - 1 && <Divider sx={{ mt: 1.5 }} />}
            </Box>
          </Box>
        ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('common.close')}</Button>
        <Button variant="contained" startIcon={<EditNoteIcon />} onClick={onEdit}>{t('common.edit')}</Button>
      </DialogActions>
    </Dialog>
  );
}

// Office presence categorisation (Agency.officeType). null = not yet set.
const OFFICE_FILTERS: { value: string; label: string }[] = [
  { value: 'physical_office', label: 'Office' },
  { value: 'booth', label: 'Booth' },
  { value: 'non_physical', label: 'No Office' },
  { value: '__none__', label: 'Not set' },
];
const OFFICE_LABEL: Record<string, string> = { physical_office: 'Office', booth: 'Booth', non_physical: 'No Office' };
const officeChipColor = (v?: string): 'success' | 'warning' | 'default' =>
  v === 'physical_office' ? 'success' : v === 'booth' ? 'warning' : 'default';

// Agreement countdown — starts warning at 60 days; red <7, orange <15, warning <30.
function agreementCountdown(expiry?: string | null, active?: boolean | null):
  { days: number; color: 'error' | 'warning' | 'info' | 'default'; label: string } | null {
  if (!expiry || active === false) return null;
  const days = Math.ceil((new Date(expiry).getTime() - Date.now()) / 86400000);
  if (days < 0) return { days, color: 'error', label: `⚠ Agreement expired ${-days} days ago` };
  if (days > 60) return null;
  const color = days <= 7 ? 'error' : days <= 15 ? 'warning' : days <= 30 ? 'warning' : 'info';
  return { days, color, label: `📄 Agreement: ${days} days left` };
}

interface EmpOpt { id: string; code: string; name: string; }

export default function AgenciesPage() {
  const { t } = useT();
  const photos = useStaffPhotos();
  // The assigned seller's face. `assignments[].employee` is the Employee relation, so its id is an
  // EMPLOYEE id.
  const sellerFace = (e: { id: string; name: string }) =>
    <Avatar src={staffPhotoFor(photos, { employeeId: e.id, name: e.name })} alt="">{initialsOf(e.name)}</Avatar>;
  const isMobile = useMediaQuery('(max-width:600px)');
  const navigate = useNavigate();
  const { user } = useAuth();
  // Commission from the Mango reports imported on Mango Commission (owner, 2026-12-05: "in all
  // agency need to show the commission amount, connected to the Mango report"). Managers and
  // admins only, like the server.
  const seesMango = can(user, ['manager', 'super_admin', 'admin']);
  const [mango, setMango] = useState<Record<string, { total: number; month: number; lastDate: string | null }> | null>(null);
  useEffect(() => {
    if (!seesMango) return;
    api.get<{ agencies: Record<string, { total: number; month: number; lastDate: string | null }> }>('/mango-commission/by-agency')
      .then((r) => setMango(r.data?.agencies ?? {})).catch(() => setMango(null));
  }, [seesMango]);
  const mangoOf = (id: string) => mango?.[id];
  /**
   * The Master Agency list, its figures, its import and its export are management's (owner,
   * 2026-12-10). AgencyHub mounts this page for managers and admins only; the checks here keep the
   * import and the export closed if it is ever mounted somewhere else.
   */
  const seesMaster = can(user, ADMIN_ROLES);
  // Loaded beside the list, like the Mango figures: the list must draw even if this read fails.
  const [stats, setStats] = useState<Record<string, MasterFigures> | null>(null);
  const [statsBasis, setStatsBasis] = useState<Record<string, string>>({});
  // What a seller last wrote about each agency (2026-12-12) - one request for all of them.
  const [notes, setNotes] = useState<Record<string, LatestNote> | null>(null);
  const loadStats = () => {
    if (!seesMaster) return;
    api.get<{ agencies: Record<string, MasterFigures>; basis?: Record<string, string> }>('/agencies/master-stats')
      .then((r) => { setStats(r.data?.agencies ?? {}); setStatsBasis(r.data?.basis ?? {}); })
      .catch(() => setStats(null));
    api.get<{ notes: Record<string, LatestNote> }>('/agencies/latest-notes')
      .then((r) => setNotes(r.data?.notes ?? {}))
      .catch(() => setNotes(null));
  };
  // The Bangkok day the "3 days ago" are counted to.
  const today = useMemo(() => businessToday(), []);
  useEffect(loadStats, [seesMaster]);
  const figuresOf = (id: string): MasterFigures | null => (stats ? stats[id] ?? NO_FIGURES : null);
  const [rows, setRows] = useState<Agency[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [employees, setEmployees] = useState<EmpOpt[]>([]);
  const [open, setOpen] = useState(false);
  const [editFor, setEditFor] = useState<Agency | null>(null); // null = create new
  // เปิดฟอร์มสร้างจากเมนู + Create (?new=1)
  const [spNew, setSpNew] = useSearchParams();
  useEffect(() => {
    if (spNew.get('new') === '1') { setEditFor(null); setOpen(true); const n = new URLSearchParams(spNew); n.delete('new'); setSpNew(n, { replace: true }); }
  }, [spNew, setSpNew]);
  // assign dialog
  const [assignFor, setAssignFor] = useState<Agency | null>(null);
  const [assignEmp, setAssignEmp] = useState('');
  /**
   * Giving an agency to a seller and taking one off (owner, 2026-12-11 - auth/assignmentAccess.ts):
   * offered only to those the server lets assign. A non-manager picks from active sellers and never
   * themselves; the server refuses the rest - an agency that is not theirs - and says why.
   */
  const canAssign = mayAssignAgencies(user);
  const managesSellers = managesAssignments(user);
  const [sellerOpts, setSellerOpts] = useState<EmpOpt[]>([]);
  useEffect(() => {
    if (!canAssign || managesSellers) return;
    api.get<EmpOpt[]>('/employees/options', { params: { position: ASSIGNEE_POSITIONS } })
      .then((r) => setSellerOpts(r.data ?? [])).catch(() => {});
  }, [canAssign, managesSellers]);
  const assignPeople = managesSellers ? employees : assigneeChoices(user, sellerOpts);

  // GPS dialog
  const [gpsFor, setGpsFor] = useState<Agency | null>(null);
  const [gpsText, setGpsText] = useState('');
  const [gpsErr, setGpsErr] = useState('');

  // tier/stage dialog

  // timeline dialog
  const [timelineFor, setTimelineFor] = useState<Agency | null>(null);

  // commission dialog
  const [commissionFor, setCommissionFor] = useState<Agency | null>(null);
  const [workflowFor, setWorkflowFor] = useState<Agency | null>(null);

  const [geoResult, setGeoResult] = useState('');

  // ── Search / Filter ───────────────────────────────────────────────────────
  const [filterQ, setFilterQ] = useState('');
  const [filterGrade, setFilterGrade] = useState('');
  const [filterOffice, setFilterOffice] = useState('');
  const [filterSeller, setFilterSeller] = useState('');
  const [filterClassification, setFilterClassification] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  // ค้นในช่อง tag/note โดยเฉพาะ — คั่นด้วย , = ทุกคำต้องเจอ (สเปก: search by 1 tag or few tags)
  const [filterTags, setFilterTags] = useState('');
  // stage มาจาก URL ?stage= (คลิกจากหน้า Pipeline funnel)
  const [filterStage, setFilterStage] = useState(() => new URLSearchParams(window.location.search).get('stage') ?? '');
  // What the agency's most recent activity was, or how long it has been quiet (2026-12-12)
  const [filterLast, setFilterLast] = useState('');
  // Company / Freelance / Online / not set (2026-12-15) - utils/agencyTypeFilter.ts
  const [filterType, setFilterType] = useState('');

  const clearFilters = () => {
    setFilterQ(''); setFilterGrade(''); setFilterOffice(''); setFilterSeller(''); setFilterClassification(''); setFilterStatus(''); setFilterTags(''); setFilterStage('');
    setFilterLast(''); setFilterType('');
  };
  const selectFilterCount = [filterStatus, filterOffice, filterGrade, filterClassification, filterSeller, filterStage, filterLast, filterType].filter(Boolean).length;
  const clearSelectFilters = () => {
    setFilterStatus(''); setFilterOffice(''); setFilterGrade(''); setFilterClassification(''); setFilterSeller(''); setFilterStage(''); setFilterLast(''); setFilterType('');
  };
  const hasFilter = !!(filterQ || filterGrade || filterOffice || filterSeller || filterClassification || filterStatus || filterTags || filterStage || filterLast || filterType);

  // ── Sort (คลิกหัวคอลัมน์ → น้อยไปมาก / มากไปน้อย) ─────────────────────────
  const [sortKey, setSortKey] = useState<SortKey | ''>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      // asc → desc → ปิด sort (กลับไปลำดับเดิมจาก server)
      if (sortDir === 'asc') setSortDir('desc');
      else { setSortKey(''); setSortDir('asc'); }
    } else { setSortKey(key); setSortDir('asc'); }
  };

  // ส่งให้ <SortHead> ทุกตัว — นิยามไว้นอก component กัน remount ทุกครั้งที่พิมพ์ค้นหา
  const sortProps = { sortKey, sortDir, onSort: toggleSort };

  // unique grade values
  const gradeOptions = useMemo(
    () => [...new Set(rows.map((r) => r.gradeRelationship).filter(Boolean))].sort() as string[],
    [rows],
  );
  // unique classification values
  const classificationOptions = useMemo(
    () => [...new Set(rows.map((r) => r.classification).filter(Boolean))].sort() as string[],
    [rows],
  );

  // ค่าที่ใช้เรียงของแต่ละคอลัมน์ — ตรงกับที่แสดงในตาราง
  const sortValue = (a: Agency, key: SortKey): string | number => {
    switch (key) {
      case 'code': return a.code ?? '';
      case 'name': return a.name ?? '';
      case 'grade': return a.gradeRelationship ?? '';
      case 'tags': return (a.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean).join(', ');
      case 'seller': return (a.assignments ?? []).filter((x) => x.employee).map((x) => x.employee.name).sort().join(', ');
      case 'lastVisit': return a.lastVisitDate ?? '';
      case 'visits': return a.completedVisits ?? 0;
      case 'calls': return a.callCount ?? 0;
      case 'clients': return a.appointmentCount ?? 0;
      case 'commission': return (a.totalCommission ?? 0) + (a.totalBonus ?? 0);
      case 'tier': return `${a.tier ?? 'gold'} ${a.pipelineStage ?? 'active'}`;
      case 'zone': return a.zone ?? '';
      case 'units': return figuresOf(a.id)?.unitsSold ?? '';
      case 'lastSale': return figuresOf(a.id)?.lastSale?.date ?? '';
      case 'visitsMade': return figuresOf(a.id)?.visitsWeMade ?? '';
      case 'callsMade': return figuresOf(a.id)?.callsWeMade ?? '';
      case 'customers': return figuresOf(a.id)?.customersBrought ?? '';
      // days as yyyy-mm-dd sort as text; "never" is empty and goes last either way
      case 'lastVisitMade': return figuresOf(a.id)?.lastVisit ?? '';
      case 'lastCall': return figuresOf(a.id)?.lastCall ?? '';
      case 'lastText': return figuresOf(a.id)?.lastText ?? '';
      case 'lastActivity': return figuresOf(a.id)?.lastActivity?.date ?? '';
      case 'latestNote': return notes?.[a.id]?.date ?? '';
      default: return '';
    }
  };

  // Closer เห็นของทั้งทีม — ให้แยกดูได้ว่าอันไหนของตัวเอง อันไหนของลูกทีม
  const [ownerScope, setOwnerScope] = useState<'all' | 'mine' | 'team'>('all');
  const hasTeamRows = useMemo(
    () => rows.some((a) => (a as any).ownership === 'mine') && rows.some((a) => (a as any).ownership === 'team'),
    [rows],
  );

  // every tag already on an agency, for the Tag filter
  const tagOptions = useMemo(() => [...new Set(rows.flatMap((a) => splitTags(a.tags)))].sort((x, y) => x.localeCompare(y)), [rows]);

  const filtered = useMemo(() => {
    // Multi-word search (every word must match) across all fields + tags + assigned seller names
    const words = filterQ.toLowerCase().split(/\s+/).filter(Boolean);
    // ค้น tag/note หลายคำ คั่นด้วย , — ทุกคำต้องเจอในช่อง tags
    const tagWords = filterTags.toLowerCase().split(',').map((w) => w.trim()).filter(Boolean);
    return rows.filter((a) => {
      if (ownerScope !== 'all' && (a as any).ownership !== ownerScope) return false;
      if (words.length) {
        const hay = [
          a.name, a.code, a.tags, a.zone, a.province, a.address, a.phone, a.email,
          a.ownerName, a.managerName, a.gradeRelationship, a.gradeQuality, a.classification,
          a.tier, a.pipelineStage, a.source, a.remark, a.website, a.lineId,
          ...(a.assignments ?? []).map((x) => x.employee?.name),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      if (tagWords.length) {
        const tagHay = (a.tags ?? '').toLowerCase();
        if (!tagWords.every((w) => tagHay.includes(w))) return false;
      }
      if (filterStatus && a.status !== filterStatus) return false;
      if (filterGrade && a.gradeRelationship !== filterGrade) return false;
      if (filterOffice) { if (filterOffice === '__none__') { if (a.officeType) return false; } else if (a.officeType !== filterOffice) return false; }
      if (filterSeller === SELLER_NONE) {
        if ((a.assignments ?? []).some((x) => x.employee)) return false; // ยังไม่ได้ assign seller เท่านั้น
      } else if (filterSeller && !(a.assignments ?? []).some((x) => x.employee?.id === filterSeller)) return false;
      if (filterClassification && a.classification !== filterClassification) return false;
      if (filterStage && (a.pipelineStage ?? 'active') !== filterStage) return false;
      // only once the figures are in: before that every agency would read as "never"
      if (filterLast && stats && !matchesLastActivity((stats[a.id] ?? NO_FIGURES).lastActivity, filterLast, today)) return false;
      if (!matchesAgencyType(a, filterType)) return false;
      return true;
    });
  }, [rows, ownerScope, filterQ, filterGrade, filterOffice, filterSeller, filterClassification, filterStatus, filterTags, filterStage, filterLast, filterType, stats, today]);

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((x, y) => {
      const vx = sortValue(x, sortKey);
      const vy = sortValue(y, sortKey);
      // ค่าว่าง (— ในตาราง) ไปท้ายเสมอ ไม่ว่าจะเรียงทางไหน
      const ex = vx === '' || vx === null || vx === undefined;
      const ey = vy === '' || vy === null || vy === undefined;
      if (ex && ey) return 0;
      if (ex) return 1;
      if (ey) return -1;
      if (typeof vx === 'number' && typeof vy === 'number') return (vx - vy) * dir;
      return String(vx).localeCompare(String(vy), undefined, { numeric: true, sensitivity: 'base' }) * dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sortKey, sortDir, stats, notes]);
  // ─────────────────────────────────────────────────────────────────────────

  // ── Multi-select & Bulk Plan ───────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDate, setBulkDate] = useState('');
  const [bulkSeller, setBulkSeller] = useState('');
  const [bulkCreating, setBulkCreating] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');
  // Owner, 2026-12-12, on this dialog: how many a day, what to talk about, visit / call / text, files,
  // and somebody else who gets the same plans. `bulkRows` is the layout once it has been asked for:
  // null while the person is still choosing, an array while they review it.
  const [bulkPerDay, setBulkPerDay] = useState('');
  const [bulkSkipWeekends, setBulkSkipWeekends] = useState(true);
  const [bulkActivity, setBulkActivity] = useState<PlanActivity>('visit');
  const [bulkGuidance, setBulkGuidance] = useState('');
  const [bulkAlong, setBulkAlong] = useState<string[]>([]);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [bulkLayout, setBulkLayout] = useState<SpreadLayout | null>(null);
  const [bulkRows, setBulkRows] = useState<SpreadRow[] | null>(null);

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // ── Pagination (10/20/50/100/all) ──────────────────────────────────────────
  const [pageSize, setPageSize] = useState<number | 'all'>(20);
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [pageSize, filterQ, filtered.length]);
  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(sorted.length / pageSize));
  const paged = useMemo(
    () => (pageSize === 'all' ? sorted : sorted.slice(page * pageSize, (page + 1) * pageSize)),
    [sorted, page, pageSize],
  );
  /** The running number of the first row on this page; numbers go on over the pages. */
  const firstNo = pageSize === 'all' ? 1 : page * pageSize + 1;

  const handleExportPdf = () => {
    exportAgencyListPdf(
      sorted.map((a) => ({
        code: a.code,
        name: a.name,
        status: a.status === 'inactive' ? 'Inactive' : 'Active',
        language: a.classification ?? '',
        grade: a.gradeRelationship ?? '',
        province: a.province ?? '',
        phone: a.phone ?? '',
        email: a.email ?? '',
        contact: a.ownerName ?? '',
        office: a.officeType ? (OFFICE_LABEL[a.officeType] ?? a.officeType) : '',
        seller: (a.assignments ?? []).filter((x) => x.employee).map((x) => x.employee.name).join(', '),
      })),
      'agencies', 'Agency List', { showSeller: true },
    );
  };

  const allFilteredSelected = filtered.length > 0 && filtered.every((a) => selectedIds.has(a.id));
  const someFilteredSelected = filtered.some((a) => selectedIds.has(a.id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const n = new Set(prev);
      if (allFilteredSelected) filtered.forEach((a) => n.delete(a.id));
      else filtered.forEach((a) => n.add(a.id));
      return n;
    });
  };

  // In the order the list shows them, which is the order they are laid over the days; any chosen
  // under an earlier filter follow, in the order they were loaded.
  const selectedAgencies = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof rows = [];
    for (const a of [...sorted, ...rows]) if (selectedIds.has(a.id) && !seen.has(a.id)) { seen.add(a.id); out.push(a); }
    return out;
  }, [sorted, rows, selectedIds]);

  const openBulk = () => {
    // A salesperson plans for themselves (or the team they lead): start from their own name. The
    // server decides on the permanent role, so the same one is asked here.
    const mine = !(ADMIN_ROLES as readonly string[]).includes(user?.role ?? '') ? (user?.employee?.id ?? '') : '';
    setBulkDate(businessToday()); setBulkSeller(mine); setBulkMsg('');
    setBulkPerDay(''); setBulkSkipWeekends(true); setBulkActivity('visit'); setBulkGuidance('');
    setBulkAlong([]); setBulkFiles([]); setBulkLayout(null); setBulkRows(null);
    setBulkOpen(true);
  };

  /** Ask the server how the chosen agencies fall over the days - it knows the seller's days off. Nothing is created. */
  const reviewBulkPlans = async () => {
    if (!bulkSeller) { setBulkMsg('Choose the seller for these plans'); return; }
    if (!bulkDate) { setBulkMsg('Choose the first day of the plan'); return; }
    if (!selectedAgencies.length) { setBulkMsg('Select at least one agency'); return; }
    const perDay = perDayFor(bulkPerDay, selectedAgencies.length);
    if (perDay === null) { setBulkMsg('Agencies per day must be a whole number, 1 or more'); return; }
    setBulkCreating(true); setBulkMsg('');
    try {
      const { data } = await api.post<SpreadLayout>('/visits/plans/bulk/preview', {
        employeeId: bulkSeller, startDate: bulkDate, perDay,
        agencyIds: selectedAgencies.map((a) => a.id),
        // only when the plan runs over several days: one chosen date is the person's own choice
        skipWeekends: bulkPerDay.trim() !== '' && bulkSkipWeekends,
      });
      setBulkLayout(data);
      setBulkRows(layoutToRows(data, activityDefaults(bulkActivity)));
    } catch (e) { setBulkMsg(errMsg(e)); }
    finally { setBulkCreating(false); }
  };

  const createBulkPlans = async () => {
    if (!bulkRows?.length) return;
    if (rowsMissingCallOrText(bulkRows).length) { setBulkMsg('Choose Call or Text for every Call / Text plan'); return; }
    setBulkCreating(true); setBulkMsg('');
    try {
      const { data } = await api.post<{ created: number; skippedExisting?: number; planIds?: string[] }>('/visits/plans/bulk', {
        employeeId: bulkSeller,
        // each row carries its own day, category and content; rows already planned are skipped and counted
        items: rowsToItems(bulkRows),
        ...(bulkGuidance.trim() ? { requestDetails: bulkGuidance.trim() } : {}),
        ...(bulkAlong.length ? { attendeeIds: bulkAlong } : {}),
      });
      // the plans exist now: a file that does not make it is named, never undoes them
      const files = bulkFiles.length && data.planIds?.length
        ? await attachFilesToPlans((url, body) => api.post(url, body), data.planIds, bulkFiles)
        : { sent: 0, failed: [] as string[] };
      const skipped = data.skippedExisting ? ` (${data.skippedExisting} already planned, skipped)` : '';
      const attached = files.sent ? `, with ${files.sent} ${files.sent === 1 ? 'file' : 'files'}` : '';
      toast.success(`Created ${data.created} ${data.created === 1 ? 'plan' : 'plans'}${attached}${skipped}`);
      if (files.failed.length) toast.error(`Not attached: ${files.failed.join(', ')}. Attach again from the plan.`);
      setSelectedIds(new Set()); setBulkOpen(false); load();
    } catch (e) { setBulkMsg(errMsg(e)); }
    finally { setBulkCreating(false); }
  };
  // ──────────────────────────────────────────────────────────────────────────

  // ── CSV / Excel Import ───────────────────────────────────────────────────
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<Record<string, string>[]>([]);
  const [importLoading, setImportLoading] = useState(false);
  const [importMsg, setImportMsg] = useState('');
  const [importErr, setImportErr] = useState('');

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportErr(''); setImportMsg(''); setImportRows([]);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const lines = text.replace(/\r/g, '').split('\n').filter(Boolean);
      if (lines.length < 2) { setImportErr('File is empty or missing a header row'); return; }
      const headers = lines[0].split(',').map((h) => h.trim().replace(/^"(.*)"$/, '$1'));
      const parsed = lines.slice(1).map((line) => {
        const cols = line.split(',').map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
        return Object.fromEntries(headers.map((h, i) => [h, cols[i] ?? '']));
      }).filter((row) => Object.values(row).some((v) => v));
      setImportRows(parsed);
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const doImport = async () => {
    if (!importRows.length) return;
    setImportLoading(true); setImportErr(''); setImportMsg('');
    try {
      const { data } = await api.post('/agencies/bulk-import', { rows: importRows });
      setImportMsg(`Import successful: ${data.created} record(s)${data.skipped ? ` · skipped ${data.skipped}` : ''}`);
      load();
    } catch (e) { setImportErr(errMsg(e)); }
    setImportLoading(false);
  };
  // ──────────────────────────────────────────────────────────────────────────

  const load = () => {
    setLoadError(null);
    return api.get('/agencies')
      .then((r) => setRows(r.data))
      .catch((e) => {
        const m = errMsg(e) || 'Failed to load agencies — please refresh.';
        // a failed refresh keeps the list that is already on screen; only a first load shows the error state
        if (rows.length) toast.error(m); else setLoadError(m);
      })
      .finally(() => setLoading(false));
  };
  const retryLoad = () => { setLoading(true); load(); };
  /**
   * Reload when who looks after an agency changes (2026-12-10). The list was read once and never
   * told: a seller given an agency after the page opened stayed "Not assigned" here while the
   * agency's own page, opened later, named them - the "unassigned on the list, assigned on the
   * profile" the owner reported. Assignment and transfer approval both announce `agencies` now.
   */
  useRealtime('agencies', () => { load(); loadStats(); });
  useEffect(() => {
    load();
    // Agency List is a sales screen, and `/employees` is admin/closer - the three seller
    // pickers on this page (assign, transfer, filter) were empty for every salesperson.
    // `/employees/options` returns the id/name/code they use, to any signed-in user.
    api.get('/employees/options').then((r) => setEmployees(r.data)).catch(() => {});
  }, []);

  const openCreate = () => {
    setEditFor(null);
    setOpen(true);
  };

  const openEdit = (a: Agency) => {
    setEditFor(a);
    setOpen(true);
  };

  const doAssign = async () => {
    if (!assignFor || !assignEmp) return;
    try {
      await api.post('/assignments', { agencyId: assignFor.id, employeeId: assignEmp });
      setAssignFor(null); setAssignEmp(''); load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const doUnassign = async (agencyId: string, employeeId: string) => {
    if (!(await confirmAction({
      title: 'Remove this seller from the agency?',
      message: t('ag.confirmUnassign'),
      confirmLabel: 'Remove',
      destructive: true,
    }))) return;
    try {
      await api.delete('/assignments', { data: { agencyId, employeeId } });
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  // A short maps.app.goo.gl link has no coordinates in its text — the server opens it (utils/coords).
  const [gpsBusy, setGpsBusy] = useState(false);
  const saveGps = async () => {
    if (!gpsFor) return; setGpsErr(''); setGpsBusy(true);
    try {
      const c = await coordsFrom(gpsText);
      if (!c) { setGpsErr(t('ag.gpsParseErr')); return; }
      await api.patch(`/agencies/${gpsFor.id}`, { latitude: c.lat, longitude: c.lng });
      setGpsFor(null); setGpsText(''); load();
    } catch (e) { setGpsErr(errMsg(e)); }
    finally { setGpsBusy(false); }
  };


  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>{t('page.agencies')}</Typography>
        <Stack direction="row" spacing={1}>
          {seesMaster && (
            <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => { setImportMsg(''); setImportErr(''); setImportRows([]); setImportOpen(true); }}>
              Import CSV
            </Button>
          )}
          {seesMaster && (
            <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={handleExportPdf}>
              Export PDF
            </Button>
          )}
          <Button variant="contained" onClick={openCreate}>{t('ag.add')}</Button>
        </Stack>
      </Stack>

      {geoResult && <Alert severity="info" sx={{ mb: 2 }} onClose={() => setGeoResult('')}>{geoResult}</Alert>}

      {/* ── Filter bar ── */}
      <Paper sx={{ p: 1.5, mb: 1.5 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          {/* โผล่เฉพาะตอนที่เห็นทั้งของตัวเองและของลูกทีม (เช่น Closer) */}
          {hasTeamRows && (
            <ToggleButtonGroup size="small" exclusive value={ownerScope}
              onChange={(_e: unknown, v: 'all' | 'mine' | 'team' | null) => v && setOwnerScope(v)}>
              <ToggleButton value="all" sx={{ px: 1.5, fontWeight: 700 }}>All</ToggleButton>
              <ToggleButton value="mine" sx={{ px: 1.5, fontWeight: 700 }}>Mine</ToggleButton>
              <ToggleButton value="team" sx={{ px: 1.5, fontWeight: 700 }}>My team</ToggleButton>
            </ToggleButtonGroup>
          )}
          <TextField
            size="small" placeholder="Search everything — multiple words at once (name/code/tag/seller/zone/phone/project)"
            value={filterQ} onChange={(e) => setFilterQ(e.target.value)}
            sx={{ minWidth: { xs: '100%', sm: 320 } }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
              endAdornment: filterQ ? (
                <InputAdornment position="end">
                  <IconButton size="small" aria-label="Clear search" onClick={() => setFilterQ('')}><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />
          {/* UX-012 — on small screens these selects move into a Filters bottom sheet */}
          <ResponsiveFilters activeCount={selectFilterCount} onClear={clearSelectFilters}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ display: { xs: 'flex', md: 'contents' } }}>
          <TextField select size="small" label={t('c.status')} value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            <MenuItem value="active">🟢 Active</MenuItem>
            <MenuItem value="inactive">⚫ Inactive</MenuItem>
          </TextField>
          <TextField select size="small" label="Office" value={filterOffice}
            onChange={(e) => setFilterOffice(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {OFFICE_FILTERS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          {/* company / freelance / online (2026-12-15) - the groups a promotion can go to */}
          <TextField select size="small" label="Type" value={filterType}
            onChange={(e) => setFilterType(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {AGENCY_TYPE_FILTERS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('ag.filterGrade')} value={filterGrade}
            onChange={(e) => setFilterGrade(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {gradeOptions.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
          </TextField>
          {classificationOptions.length > 0 && (
            <TextField select size="small" label={t('ag.classification')} value={filterClassification}
              onChange={(e) => setFilterClassification(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">{t('c.all')}</MenuItem>
              {classificationOptions.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          )}
          {/* by tag (2026-11-26): the tags already on agencies, or type one */}
          <Autocomplete freeSolo size="small" options={tagOptions} value={filterTags || null}
            onChange={(_, v) => setFilterTags(String(v ?? ''))} onInputChange={(_, _v, reason) => { if (reason === 'clear') setFilterTags(''); }}
            sx={{ minWidth: 170 }} renderInput={(p) => <TextField {...p} label="Tag" />} />
          {/* the agency's most recent activity, or how long it has been quiet (2026-12-12) */}
          {stats && (
            <TextField select size="small" label="Last activity" value={filterLast}
              onChange={(e) => setFilterLast(e.target.value)} sx={{ minWidth: 170 }}>
              <MenuItem value="">{t('c.all')}</MenuItem>
              {LAST_ACTIVITY_FILTERS.map((o) => (
                <MenuItem key={o.value} value={o.value} divider={o.value === 'sale'}>{o.label}</MenuItem>
              ))}
            </TextField>
          )}
          <TextField select size="small" label={t('c.seller')} value={filterSeller}
            onChange={(e) => setFilterSeller(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            <MenuItem value={SELLER_NONE}>
              <em>NONE — no seller assigned</em>
            </MenuItem>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
          </TextField>
          </Stack>
          </ResponsiveFilters>
          {hasFilter && (
            <Button size="small" variant="outlined" color="inherit" startIcon={<ClearIcon />} onClick={clearFilters}>
              {t('ag.clearFilter')}
            </Button>
          )}
          <Stack direction="row" spacing={1} alignItems="center" sx={{ ml: 'auto' }}>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              Total <Box component="span" sx={{ fontWeight: 800, color: 'text.primary' }}>{filtered.length.toLocaleString('en-US')}</Box>
              {filtered.length !== rows.length && ` of ${rows.length.toLocaleString('en-US')}`} {t('c.agencies')}
            </Typography>
            <TextField select size="small" label="Show" value={String(pageSize)}
              onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))} sx={{ width: 96 }}>
              {['10', '20', '50', '100', 'all'].map((n) => <MenuItem key={n} value={n}>{n === 'all' ? 'All' : n}</MenuItem>)}
            </TextField>
            {pageSize !== 'all' && filtered.length > (pageSize as number) && (
              <Stack direction="row" spacing={0.3} alignItems="center">
                <IconButton size="small" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeftIcon fontSize="small" /></IconButton>
                <Typography variant="caption" sx={{ minWidth: 44, textAlign: 'center' }}>{page + 1}/{totalPages}</Typography>
                <IconButton size="small" aria-label="Next page" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}><ChevronRightIcon fontSize="small" /></IconButton>
              </Stack>
            )}
          </Stack>
        </Stack>
      </Paper>

      <Paper sx={{ overflow: 'auto' }} id="agencies-table">
        {loadError ? (
          <Box sx={{ px: 2 }}><LoadError what="agencies" error={loadError} onRetry={retryLoad} /></Box>
        ) : !loading && rows.length === 0 ? (
          <EmptyState title="No agencies yet" message="Add your first agency, or import a list from a CSV file."
            onCreate={openCreate} createLabel={t('ag.add')}
            onImport={seesMaster ? () => { setImportMsg(''); setImportErr(''); setImportRows([]); setImportOpen(true); } : undefined} importLabel="Import CSV" />
        ) : !loading && filtered.length === 0 ? (
          <EmptyState title="No matching agencies" message="Try other search words or clear the filters.">
            <Button size="small" onClick={() => { clearFilters(); setOwnerScope('all'); }}>{t('ag.clearFilter')}</Button>
          </EmptyState>
        ) : isMobile ? (
          loading ? <ListSkeleton /> :
          <Stack spacing={1} sx={{ p: 1 }}>
            {paged.map((a, i) => {
              const tags = (a.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean);
              const isSelected = selectedIds.has(a.id);
              const cd = agreementCountdown(a.agreementExpiry, a.agreementActive);
              return (
                <Paper key={a.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
                      <RowNoText n={firstNo + i} />
                      <Checkbox size="small" sx={{ p: 0.25 }} checked={isSelected} onChange={() => toggleSelect(a.id)} />
                      {a.logo && <Avatar src={a.logo} alt="" variant="rounded" sx={{ width: 28, height: 28, mt: 0.2 }} />}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}
                          onClick={() => navigate(`/agencies/${a.id}`)}>
                          {a.name}
                        </Typography>
                        {tags.length > 0 && (
                          <Stack direction="row" spacing={0.3} flexWrap="wrap" useFlexGap sx={{ my: 0.3 }}>
                            {tags.map((t) => <Chip key={t} size="small" label={t} onClick={() => setFilterTags(t)} sx={{ height: 18, fontSize: 10, bgcolor: 'action.selected' }} />)}
                          </Stack>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                          onClick={() => setTimelineFor(a)}>
                          {t('c.code')}: {a.code}
                        </Typography>
                        {cd && <Chip size="small" color={cd.color} label={cd.label} sx={{ mt: 0.3, height: 18, fontSize: 10, display: 'flex', width: 'fit-content' }} />}
                      </Box>
                    </Stack>
                    {a.gradeRelationship
                      ? <Chip size="small" color={gradeColor(a.gradeRelationship)} label={a.gradeRelationship} />
                      : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </Stack>

                  <Stack spacing={0.6} sx={{ mt: 1 }}>
                    <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                      {a.officeType && <Chip size="small" color={officeChipColor(a.officeType)} label={OFFICE_LABEL[a.officeType] ?? a.officeType} />}
                      {a.classification && <Chip size="small" variant="outlined" label={a.classification} />}
                    </Stack>
                    {tags.length > 0 && (
                      <Stack direction="row" spacing={0.3} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="caption"><b>{t('ag.colTags')}:</b></Typography>
                        {tags.slice(0, 3).map((tg) => <Chip key={tg} size="small" variant="outlined" label={tg} sx={{ fontSize: 10, height: 18 }} />)}
                        {tags.length > 3 && <Typography variant="caption" color="text.secondary">+{tags.length - 3}</Typography>}
                      </Stack>
                    )}
                    <Stack direction="row" spacing={0.3} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography variant="caption"><b>{t('ag.assignedSeller')}:</b></Typography>
                      {a.assignments?.length
                        ? (a.assignments ?? []).filter((x) => x.employee).map((x) => (
                            <Chip key={x.employee.id} size="small" avatar={sellerFace(x.employee)} label={x.employee.name} onDelete={canAssign ? () => doUnassign(a.id, x.employee.id) : undefined} />
                          ))
                        : <Typography variant="caption" color="text.secondary">{t('ag.notAssigned')}</Typography>}
                    </Stack>
                    <Typography variant="caption"><b>{t('ag.lastVisit')}:</b> {a.lastVisitDate || '—'}</Typography>
                    <Typography variant="caption">
                      <b>{t('ag.visits')}:</b> {a.completedVisits ?? 0} · <b>{t('ag.calls')}:</b> {a.callCount ?? 0} · <b>Clients:</b> {a.appointmentCount ?? 0}
                    </Typography>
                    <Typography variant="caption">
                      <b>Commission:</b> {formatMoney(a.totalCommission ?? 0)}{(a.totalBonus ?? 0) > 0 ? ` · Bonus: +${formatMoney(a.totalBonus ?? 0)}` : ''}
                    </Typography>
                    {seesMango && mangoOf(a.id) && (
                      <Typography variant="caption" sx={{ cursor: 'pointer', color: 'success.main' }} onClick={() => navigate(`/agencies/${a.id}?tab=Commission`)}>
                        <b>Mango commission:</b> {formatMoney(mangoOf(a.id)?.total ?? 0)} · this month {formatMoney(mangoOf(a.id)?.month ?? 0)}
                      </Typography>
                    )}
                    {(() => {
                      const f = figuresOf(a.id);
                      if (!f) return null;
                      return (
                        <>
                          <Typography variant="caption" sx={{ cursor: 'pointer' }} onClick={() => navigate(`/agencies/${a.id}`)}>
                            <b>Units sold:</b> {f.unitsSold} · <b>Last sale:</b> {f.lastSale ? formatDate(f.lastSale.date) : f.dealsWon ? 'Not recorded' : '—'}
                            {' · '}<b>We visited:</b> {f.visitsWeMade} · <b>Calls:</b> {f.callsWeMade} · <b>Customers:</b> {f.customersBrought}
                          </Typography>
                          {/* the last activity and what the seller last wrote (2026-12-12) */}
                          <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap>
                            <Typography variant="caption"><b>Last activity:</b></Typography>
                            <LastActivityCell last={f.lastActivity} today={today} />
                          </Stack>
                          {notes?.[a.id] && (
                            <Box>
                              <Typography variant="caption"><b>Latest note:</b></Typography>
                              <NoteCell note={notes[a.id]} lines={2} />
                            </Box>
                          )}
                        </>
                      );
                    })()}
                    <Typography variant="caption"><b>Contact:</b> {a.ownerName || '—'}{a.province ? ` · ${a.province}` : ''}</Typography>
                  </Stack>

                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent="flex-end" sx={{ mt: 1 }}>
                    <AgencyQuickActions agency={{ id: a.id, name: a.name, phone: a.phone }} onDone={load} size="medium" />
                    <Tooltip title={t('ag.gpsTooltip')}>
                      <Chip size="small" clickable
                        aria-label={a.latitude == null ? 'GPS coordinates missing, set GPS' : a.geocodeSource === 'google' ? 'GPS from Google, edit GPS' : 'GPS set manually, edit GPS'}
                        color={a.latitude == null ? 'warning' : a.geocodeSource === 'google' ? 'info' : 'success'}
                        label={a.latitude == null ? 'GPS?' : '📍'}
                        onClick={() => { setGpsFor(a); setGpsText(''); setGpsErr(''); }}
                      />
                    </Tooltip>
                    <Button size="small" startIcon={<ArticleOutlinedIcon fontSize="small" />} onClick={() => navigate(`/agencies/${a.id}/form`)}>
                      {t('ag.formBtn')}
                    </Button>
                    <Button size="small" startIcon={<HistoryIcon fontSize="small" />} onClick={() => setTimelineFor(a)}>
                      {t('ag.history')}
                    </Button>
                    <Tooltip title="Commission / Bonus">
                      <IconButton size="small" color="success" aria-label="Commission / Bonus" onClick={() => setCommissionFor(a)}>
                        <MonetizationOnIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    {canAssign && (
                      <Button size="small" onClick={() => { setAssignFor(a); setAssignEmp(''); }}>
                        {t('ag.addSeller')}
                      </Button>
                    )}
                    <Tooltip title="Create Task / Workflow">
                      <IconButton size="small" color="primary" aria-label="Create Task / Workflow" onClick={() => setWorkflowFor(a)}>
                        <AccountTreeIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={a.automationPaused ? 'Enable Automation' : 'Pause Automation'}>
                      <Chip
                        size="small"
                        label={a.automationPaused ? '⏸ Paused' : '▶ Auto'}
                        color={a.automationPaused ? 'default' : 'primary'}
                        variant={a.automationPaused ? 'outlined' : 'filled'}
                        onClick={async () => {
                          try { await api.patch(`/agencies/${a.id}/toggle-automation`); load(); }
                          catch (e) { toast.error(errMsg(e)); }
                        }}
                        sx={{ cursor: 'pointer' }}
                      />
                    </Tooltip>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        ) : (
        <Table size="small" sx={{ minWidth: 720 }}>
          <TableHead>
            <TableRow>
              <RowNoHead />
              <TableCell padding="checkbox">
                <Checkbox
                  size="small"
                  indeterminate={someFilteredSelected && !allFilteredSelected}
                  checked={allFilteredSelected}
                  onChange={toggleSelectAll}
                />
              </TableCell>
              <SortHead k="code" label={t('c.code')} minWidth={90} {...sortProps} />
              <SortHead k="name" label={t('c.name')} minWidth={200} width="100%" {...sortProps} />
              <TableCell>Status</TableCell>
              <TableCell>{t('ag.classification')}</TableCell>
              <SortHead k="grade" label={t('ag.colGrade')} minWidth={70} {...sortProps} />
              <TableCell>Province</TableCell>
              <TableCell>Phone</TableCell>
              <TableCell>Email</TableCell>
              <TableCell>Contact Person</TableCell>
              <TableCell>Office</TableCell>
              <SortHead k="seller" label={t('ag.assignedSeller')} minWidth={150} {...sortProps} />
              {stats && (
                <>
                  <SortHead k="units" label="Units sold" minWidth={80} align="right" {...sortProps} />
                  <SortHead k="lastSale" label="Last sale" minWidth={110} {...sortProps} />
                  <SortHead k="visitsMade" label="We visited" minWidth={80} align="right" {...sortProps} />
                  <SortHead k="callsMade" label="Calls" minWidth={70} align="right" {...sortProps} />
                  <SortHead k="customers" label="Customers" minWidth={80} align="right" {...sortProps} />
                  {/* each agency's last activity, and what the seller last wrote (manager, 2026-12-12) */}
                  <SortHead k="lastVisitMade" label="Last visit" minWidth={84} {...sortProps} />
                  <SortHead k="lastCall" label="Last call" minWidth={84} {...sortProps} />
                  <SortHead k="lastText" label="Last text" minWidth={84} {...sortProps} />
                  <SortHead k="lastActivity" label="Last activity" minWidth={120} {...sortProps} />
                  <SortHead k="latestNote" label="Seller's latest note" minWidth={200} {...sortProps} />
                </>
              )}
              {seesMango && mango && <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Mango commission</TableCell>}
              <TableCell align="right" sx={{ width: '1px', whiteSpace: 'nowrap' }} />

            </TableRow>
          </TableHead>
          <TableBody>
            {loading && <TableSkeleton cols={14 + (seesMango && mango ? 1 : 0) + (stats ? 10 : 0)} />}
            {!loading && paged.map((a, i) => {
              const isSelected = selectedIds.has(a.id);
              return (
                <TableRow key={a.id} hover selected={isSelected}>
                  <RowNoCell n={firstNo + i} />
                  <TableCell padding="checkbox">
                    <Checkbox size="small" checked={isSelected} onChange={() => toggleSelect(a.id)} />
                  </TableCell>
                  <TableCell>
                    <Tooltip title={`History of ${a.name}`}>
                      <Typography variant="body2" sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                        onClick={() => setTimelineFor(a)}>
                        {a.code}
                      </Typography>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    {/*
                      The name opens the agency's own page. It used to open the history dialog, the
                      same thing the code beside it and the History button at the end of the row
                      both do - which left the agency page reachable only from the phone layout.
                    */}
                    <Stack direction="row" spacing={1} alignItems="center">
                      {/* the agency's logo, when one was uploaded (2026-12-10) */}
                      {a.logo && <Avatar src={a.logo} alt="" variant="rounded" sx={{ width: 28, height: 28 }} />}
                      <Tooltip title={`Open ${a.name}`}>
                        <Typography variant="body2" role="link" tabIndex={0}
                          aria-label={`Open ${a.name}`}
                          sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}
                          onClick={() => navigate(`/agencies/${a.id}`)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/agencies/${a.id}`); }
                          }}>
                          {a.name}
                        </Typography>
                      </Tooltip>
                    </Stack>
                    <Stack direction="row" spacing={0.3} flexWrap="wrap" useFlexGap sx={{ mt: 0.3 }}>
                      {/* tags in front of the agency's data (2026-11-26); a click filters the list by it */}
                      {splitTags(a.tags).map((t) => (
                        <Chip key={t} size="small" label={t} onClick={() => setFilterTags(t)}
                          sx={{ height: 18, fontSize: 10, bgcolor: 'action.selected', cursor: 'pointer' }} />
                      ))}
                      {(() => {
                        const cd = agreementCountdown(a.agreementExpiry, a.agreementActive);
                        return cd ? <Chip size="small" color={cd.color} label={cd.label} sx={{ height: 18, fontSize: 10 }} /> : null;
                      })()}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" color={statusColor(a.status || 'active')}
                      label={statusLabel(a.status || 'active')} />
                  </TableCell>
                  <TableCell>{a.classification ?? '—'}</TableCell>
                  <TableCell>
                    {a.gradeRelationship ? (
                      <Chip size="small" color={gradeColor(a.gradeRelationship)} label={a.gradeRelationship} />
                    ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell>{a.province ?? '—'}</TableCell>
                  <TableCell>{a.phone ?? '—'}</TableCell>
                  <TableCell>{a.email ?? '—'}</TableCell>
                  <TableCell>{a.ownerName ?? '—'}</TableCell>
                  <TableCell>
                    {a.officeType
                      ? <Chip size="small" color={officeChipColor(a.officeType)} label={OFFICE_LABEL[a.officeType] ?? a.officeType} />
                      : '—'}
                  </TableCell>
                  <TableCell>
                    {a.assignments?.length ? (
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {(a.assignments ?? []).filter((x) => x.employee).map((x) => (
                          <Chip key={x.employee.id} size="small" avatar={sellerFace(x.employee)} label={x.employee.name}
                            onDelete={canAssign ? () => doUnassign(a.id, x.employee.id) : undefined} />
                        ))}
                      </Stack>
                    ) : (
                      <Typography variant="caption" color="text.secondary">{t('ag.notAssigned')}</Typography>
                    )}
                  </TableCell>
                  {stats && (() => {
                    const f = figuresOf(a.id) ?? NO_FIGURES;
                    const sale = f.lastSale;
                    return (
                      <>
                        <TableCell align="right">
                          <FigureLink value={String(f.unitsSold)} muted={!f.unitsSold} to={agencyTab(a.id, 'Booking')}
                            title={`${statsBasis.units ?? 'Won deals only.'}${f.projects.length ? ` Projects: ${f.projects.join(', ')}.` : ''} Opens the agency's bookings.`} />
                        </TableCell>
                        <TableCell>
                          {sale
                            ? <FigureLink value={formatDate(sale.date)} to={agencyTab(a.id, 'Booking')}
                                title={`${[sale.project ?? 'Project not recorded', sale.unit ? `unit ${sale.unit}` : null].filter(Boolean).join(' · ')}. ${statsBasis.saleDate ?? ''}`} />
                            : f.dealsWon
                              ? <Tooltip title={statsBasis.saleDate ?? ''}><Typography variant="caption" color="text.disabled" fontStyle="italic">Not recorded</Typography></Tooltip>
                              : <Typography variant="caption" color="text.disabled">—</Typography>}
                        </TableCell>
                        <TableCell align="right">
                          <FigureLink value={String(f.visitsWeMade)} muted={!f.visitsWeMade} to={agencyTab(a.id, 'Visits')}
                            title={`${statsBasis.visits ?? ''}${f.lastVisitWeMade ? ` Last: ${formatDate(f.lastVisitWeMade)}.` : ''} They visited us ${f.theyVisitedUs} time${f.theyVisitedUs === 1 ? '' : 's'}. Opens the agency's visits.`} />
                        </TableCell>
                        <TableCell align="right">
                          <FigureLink value={String(f.callsWeMade)} muted={!f.callsWeMade} to={agencyTab(a.id, 'Activity')}
                            title={`${statsBasis.calls ?? ''} Opens the agency's activity.`} />
                        </TableCell>
                        <TableCell align="right">
                          <FigureLink value={String(f.customersBrought)} muted={!f.customersBrought} to={agencyTab(a.id, 'Leads & Deals')}
                            title={`${statsBasis.customers ?? ''} Opens the agency's leads.`} />
                        </TableCell>
                        <TableCell><LastDay day={f.lastVisit} today={today} what="visit" /></TableCell>
                        <TableCell><LastDay day={f.lastCall} today={today} what="call" /></TableCell>
                        <TableCell><LastDay day={f.lastText} today={today} what="text" /></TableCell>
                        <TableCell><LastActivityCell last={f.lastActivity} today={today} /></TableCell>
                        <TableCell sx={{ maxWidth: 240 }}><NoteCell note={notes?.[a.id]} /></TableCell>
                      </>
                    );
                  })()}
                  {seesMango && mango && (
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {mangoOf(a.id)
                        ? (
                          <Tooltip title={`This month ${formatMoney(mangoOf(a.id)?.month ?? 0)} · last ${mangoOf(a.id)?.lastDate ?? '—'} · opens the agency's commission`}>
                            <Typography variant="body2" fontWeight={700} color="success.main" role="link" tabIndex={0}
                              sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                              onClick={() => navigate(`/agencies/${a.id}?tab=Commission`)}
                              onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/agencies/${a.id}?tab=Commission`); }}>
                              {formatMoney(mangoOf(a.id)?.total ?? 0)}
                            </Typography>
                          </Tooltip>
                        )
                        : <Typography variant="caption" color="text.disabled">—</Typography>}
                    </TableCell>
                  )}
                  <TableCell align="right" sx={{ width: '1px', whiteSpace: 'nowrap' }}>
                    <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="flex-end">
                      {/* task / visit / call on this agency (owner, 2026-12-05) */}
                      <AgencyQuickActions agency={{ id: a.id, name: a.name, phone: a.phone }} onDone={load} />
                      {/* Coordinates — same quick dialog the phone view has (2026-09-28) */}
                      <Tooltip title={a.latitude == null ? 'No coordinates yet — set them' : `${a.latitude}, ${a.longitude}`}>
                        <Chip size="small" clickable
                          aria-label={a.latitude == null ? `Set coordinates for ${a.name}` : `Edit coordinates for ${a.name}`}
                          color={a.latitude == null ? 'warning' : a.geocodeSource === 'google' ? 'info' : 'success'}
                          label={a.latitude == null ? 'GPS?' : '📍'}
                          onClick={() => { setGpsFor(a); setGpsText(''); setGpsErr(''); }}
                        />
                      </Tooltip>
                      <Button size="small" startIcon={<HistoryIcon fontSize="small" />}
                        onClick={() => setTimelineFor(a)}>
                        {t('ag.history')}
                      </Button>
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        )}
      </Paper>

      {/* ── Bulk Plan Floating Bar ── */}
      <Slide direction="up" in={selectedIds.size > 0} mountOnEnter unmountOnExit>
        <Paper elevation={8} sx={{
          position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
          px: 3, py: 1.5, zIndex: 1300, borderRadius: 3, minWidth: 320,
        }}>
          <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={700} color="primary.main">
              ✓ {selectedIds.size} {t('ag.selected')}
            </Typography>
            <Button size="small" variant="contained" startIcon={<CalendarMonthIcon />}
              onClick={openBulk}>
              {t('ag.createPlans')}
            </Button>
            <Button size="small" variant="outlined" color="inherit"
              onClick={() => setSelectedIds(new Set())}>
              {t('ag.clearSel')}
            </Button>
          </Stack>
        </Paper>
      </Slide>

      {/* ── Bulk Plan Dialog ── */}
      <Dialog open={bulkOpen} onClose={() => !bulkCreating && setBulkOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>{t('ag.createPlans')} ({selectedAgencies.length} {t('c.agencies')})</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {bulkMsg && <Alert severity="error">{bulkMsg}</Alert>}
            {bulkCreating && <LinearProgress />}
            {/* Step two: the days, before anything exists. Each agency's category and content can still change. */}
            {bulkRows && bulkLayout && (<>
              <PlanSpreadReview
                rows={bulkRows} layout={bulkLayout} onChange={setBulkRows}
                agencyName={(aid) => { const a = rows.find((x) => x.id === aid); return a ? `${a.code} ${a.name}` : aid; }}
              />
              <Typography variant="body2" color="text.secondary">
                For {employees.find((e) => e.id === bulkSeller)?.name ?? 'the seller'}
                {bulkAlong.length ? ` and ${bulkAlong.map((id) => employees.find((e) => e.id === id)?.name ?? id).join(', ')}` : ''}
                {bulkGuidance.trim() ? ' · with guidance' : ''}
                {bulkFiles.length ? ` · ${bulkFiles.length} ${bulkFiles.length === 1 ? 'file' : 'files'} on every plan` : ''}
              </Typography>
            </>)}
            {/* Step one: who, from when, how many a day, what kind, what to say, and which files. */}
            {!bulkRows && (<>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField select required label={t('c.seller')} value={bulkSeller} size="small" sx={{ flex: 1 }}
                  onChange={(e) => { setBulkSeller(e.target.value); setBulkAlong((prev) => prev.filter((id) => id !== e.target.value)); }}>
                  {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                </TextField>
                <TextField type="date" required label={bulkPerDay.trim() ? 'First day' : t('ag.planDate')} value={bulkDate}
                  onChange={(e) => setBulkDate(e.target.value)} InputLabelProps={{ shrink: true }} size="small" sx={{ flex: 1 }} />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                <TextField type="number" size="small" label="Agencies per day" value={bulkPerDay}
                  onChange={(e) => setBulkPerDay(e.target.value)} inputProps={{ min: 1, max: 50 }} sx={{ width: { sm: 200 } }}
                  helperText={bulkPerDay.trim()
                    ? `${bulkPerDay.trim()} a day from the first day`
                    : 'Blank = all on this date'} />
                <FormControlLabel sx={{ mt: { sm: 0.5 } }} disabled={!bulkPerDay.trim()}
                  control={<Checkbox size="small" checked={bulkSkipWeekends} onChange={(e) => setBulkSkipWeekends(e.target.checked)} />}
                  label="Skip weekends" />
              </Stack>
              <Box>
                <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" mb={0.5}>Type of activity</Typography>
                <ToggleButtonGroup exclusive size="small" color="primary" value={bulkActivity}
                  onChange={(_e, v: PlanActivity | null) => { if (v) setBulkActivity(v); }}>
                  {PLAN_ACTIVITY_OPTIONS.map((o) => <ToggleButton key={o.value} value={o.value} sx={{ textTransform: 'none' }}>{o.label}</ToggleButton>)}
                </ToggleButtonGroup>
              </Box>
              <Autocomplete multiple size="small"
                options={employees.filter((e) => e.id !== bulkSeller)}
                getOptionLabel={(e) => `${e.name} (${e.code})`}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                value={employees.filter((e) => bulkAlong.includes(e.id))}
                onChange={(_e, v) => setBulkAlong(v.map((x) => x.id))}
                renderInput={(params) => (
                  <TextField {...params} label="Also give these plans to"
                    helperText="They see the same plans in their own list - one visit by two people, not two visits" />
                )} />
              <TextField multiline minRows={2} maxRows={6} size="small" label="Guidance for the seller"
                placeholder="What to talk about on these visits" value={bulkGuidance}
                onChange={(e) => setBulkGuidance(e.target.value)} inputProps={{ maxLength: 4000 }}
                helperText="Shown on every plan as its task details" />
              <PendingAttachments files={bulkFiles} onChange={setBulkFiles} label="Files for the seller" />
              <Box>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>{t('ag.selectedList')}:</Typography>
                <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                  {selectedAgencies.map((a) => (
                    <Chip key={a.id} size="small" label={`${a.code} ${a.name}`}
                      onDelete={() => toggleSelect(a.id)} />
                  ))}
                </Stack>
              </Box>
            </>)}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkOpen(false)} disabled={bulkCreating}>{t('common.cancel')}</Button>
          {bulkRows ? (<>
            <Button onClick={() => { setBulkRows(null); setBulkLayout(null); setBulkMsg(''); }} disabled={bulkCreating}>Back</Button>
            <Button variant="contained" onClick={createBulkPlans}
              disabled={bulkCreating || !bulkRows.some((r) => !r.duplicate) || rowsMissingCallOrText(bulkRows).length > 0}>
              {t('ag.createPlansBtn')} ({bulkRows.filter((r) => !r.duplicate).length})
            </Button>
          </>) : (
            <Button variant="contained" onClick={reviewBulkPlans}
              disabled={!bulkDate || !bulkSeller || !selectedAgencies.length || bulkCreating}>
              Review {selectedAgencies.length} {selectedAgencies.length === 1 ? 'plan' : 'plans'}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* ─── Add / Edit Agency Dialog (comprehensive 7-section form) ───────── */}
      <AddAgencyDialog
        open={open}
        editFor={editFor as any}
        onClose={() => { setOpen(false); setEditFor(null); }}
        onSaved={() => { load(); }}
      />

      {/* ─── Assign Sales ─── */}
      <Dialog open={!!assignFor} onClose={() => setAssignFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('ag.assignTitle')} — {assignFor?.name}</DialogTitle>
        <DialogContent>
          <TextField select label={t('ag.selectSeller')} value={assignEmp}
            onChange={(e) => setAssignEmp(e.target.value)} fullWidth sx={{ mt: 1 }}>
            {assignPeople.map((e) => (
              <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={doAssign} disabled={!assignEmp}>{t('ag.doAssign')}</Button>
        </DialogActions>
      </Dialog>

      {/* ─── Set GPS Coordinates (quick dialog) ─── */}
      <Dialog open={!!gpsFor} onClose={() => setGpsFor(null)} fullWidth maxWidth="sm">
        <DialogTitle>{t('ag.gpsTitle')} — {gpsFor?.name}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {gpsErr && <Alert severity="error">{gpsErr}</Alert>}
            <Typography variant="body2" color="text.secondary">{t('ag.gpsHowto')}</Typography>
            <TextField label={t('ag.gpsLabel')}
              placeholder="13.7563, 100.5018  /  https://maps.google.com/...  /  https://maps.app.goo.gl/..."
              value={gpsText} onChange={(e) => setGpsText(e.target.value)} multiline minRows={2} autoFocus />
            {gpsFor?.latitude != null && (
              <Typography variant="caption" color="text.secondary">
                {t('ag.current')}: {gpsFor.latitude}, {gpsFor.longitude}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGpsFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveGps} disabled={gpsBusy || !gpsText.trim()}>
            {gpsBusy ? 'Reading…' : t('ag.saveGps')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ─── Agency Timeline ─── */}
      {timelineFor && (
        <AgencyTimelineDialog
          agencyId={timelineFor.id}
          agencyName={timelineFor.name}
          onClose={() => setTimelineFor(null)}
          onEdit={() => { const a = timelineFor; setTimelineFor(null); openEdit(a); }}
        />
      )}
      {/* ─── Commission / Bonus ─── */}
      {commissionFor && (
        <CommissionDialog
          agency={commissionFor}
          onClose={() => { setCommissionFor(null); load(); }}
        />
      )}
      {/* ─── Create Workflow / Task ─── */}
      {workflowFor && (
        <CreateWorkflowDialog
          entityType="agency"
          entityId={workflowFor.id}
          entityName={workflowFor.name}
          agencyId={workflowFor.id}
          onClose={() => setWorkflowFor(null)}
        />
      )}
      {/* ─── CSV Import ─── */}
      <Dialog open={importOpen} onClose={() => setImportOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Import Agencies from CSV</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <Alert severity="info" sx={{ py: 0.5 }}>
              CSV file must have a header row: <b>code, name, zone, province, address, phone, email, ownerName, managerName, level, source</b> (unused fields can be omitted)
            </Alert>
            <Button component="label" variant="outlined" startIcon={<UploadFileIcon />} sx={{ alignSelf: 'flex-start' }}>
              Select CSV File
              <input type="file" accept=".csv,text/csv" hidden onChange={handleImportFile} />
            </Button>
            {importRows.length > 0 && (
              <Alert severity="success" sx={{ py: 0.5 }}>
                Found <b>{importRows.length}</b> record(s) ready to import
              </Alert>
            )}
            {importMsg && <Alert severity="success" sx={{ py: 0.5 }}>{importMsg}</Alert>}
            {importErr && <Alert severity="error" sx={{ py: 0.5 }}>{importErr}</Alert>}
            {importRows.length > 0 && (
              <Box sx={{ maxHeight: 260, overflow: 'auto' }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      {Object.keys(importRows[0]).slice(0, 6).map((h) => (
                        <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {importRows.slice(0, 5).map((row, i) => (
                      <TableRow key={i}>
                        {Object.values(row).slice(0, 6).map((v, j) => (
                          <TableCell key={j} sx={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v}</TableCell>
                        ))}
                      </TableRow>
                    ))}
                    {importRows.length > 5 && (
                      <TableRow>
                        <TableCell colSpan={6} sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
                          … and {importRows.length - 5} more record(s)
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportOpen(false)}>Close</Button>
          <Button variant="contained" disabled={!importRows.length || importLoading} onClick={doImport}>
            {importLoading ? 'Importing…' : `Import ${importRows.length} record(s)`}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
