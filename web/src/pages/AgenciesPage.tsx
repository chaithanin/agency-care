import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams} from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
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
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  ToggleButton,
  ToggleButtonGroup,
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
import { toast } from '../components/toast';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';

/** ค่าพิเศษของฟิลเตอร์ Seller = agency ที่ยังไม่ได้ assign ใครเลย */
const SELLER_NONE = '__none__';

/** คอลัมน์ที่คลิกหัวตารางเพื่อเรียงได้ */
type SortKey =
  | 'code' | 'name' | 'grade' | 'tags' | 'seller' | 'lastVisit'
  | 'visits' | 'calls' | 'clients' | 'commission' | 'tier' | 'zone';

function SortHead({ k, label, minWidth, align, sortKey, sortDir, onSort }: {
  k: SortKey; label: string; minWidth: number; align?: 'center' | 'right';
  sortKey: SortKey | ''; sortDir: 'asc' | 'desc'; onSort: (k: SortKey) => void;
}) {
  const active = sortKey === k;
  return (
    <TableCell align={align} sx={{ minWidth }} sortDirection={active ? sortDir : false}>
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
  lastVisitDate?: string | null;
  completedVisits?: number;
  callCount?: number;
  appointmentCount?: number;
  totalCommission?: number;
  totalBonus?: number;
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
  const [form, setForm] = useState({ type: 'commission', amount: '', periodDate: new Date().toISOString().slice(0, 7) + '-01', description: '' });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    api.get(`/agencies/${agency.id}/commissions`)
      .then((r) => setRecords(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [agency.id]);

  const save = async () => {
    if (!form.amount || !form.periodDate) return;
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
    await api.delete(`/agencies/${agency.id}/commissions/${id}`);
    load();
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
            <Typography variant="h6" fontWeight={700} color="success.main">{totalComm.toLocaleString()} THB </Typography>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.5, flex: 1, textAlign: 'center' }}>
            <Typography variant="caption" color="text.secondary">Total Bonus</Typography>
            <Typography variant="h6" fontWeight={700} color="warning.main">{totalBonus.toLocaleString()} THB </Typography>
          </Paper>
        </Stack>

        <Stack spacing={1.5} mb={2}>
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Type" value={form.type}
              onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))} sx={{ minWidth: 130 }}>
              <MenuItem value="commission">Commission</MenuItem>
              <MenuItem value="bonus">Bonus</MenuItem>
            </TextField>
            <TextField size="small" label="Amount (THB)" type="number" value={form.amount}
              onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} sx={{ flex: 1 }} />
            <TextField size="small" type="date" label="Period" value={form.periodDate}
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
        {loading && <LinearProgress />}
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Period</TableCell>
              <TableCell>Type</TableCell>
              <TableCell align="right">Amount (THB)</TableCell>
              <TableCell>Remarks</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {records.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.periodDate?.slice(0, 10)}</TableCell>
                <TableCell><Chip size="small" label={r.type} color={r.type === 'commission' ? 'success' : 'warning'} /></TableCell>
                <TableCell align="right">{Number(r.amount).toLocaleString()}</TableCell>
                <TableCell>{r.description || '—'}</TableCell>
                <TableCell>
                  <IconButton size="small" color="error" onClick={() => del(r.id)}>
                    <Typography fontSize={12}>✕</Typography>
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
            {records.length === 0 && !loading && (
              <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary' }}>No records found</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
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
const INTEREST_COLOR: Record<string, 'success' | 'warning' | 'error' | 'default'> = {
  high: 'success', medium: 'warning', low: 'error',
};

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
    } catch { /* ignore */ } finally { setUploadingAg(false); }
  };
  const removeAgreement = async (path: string) => {
    try { const { data } = await api.delete(`/agencies/${agencyId}/agreement-file`, { data: { path } }); setAgFiles(data.agreementFiles ?? []); } catch { /* ignore */ }
  };
  const openAgreement = async (path: string) => {
    // proxy-download (auth-gated) → open the private file as a blob
    try {
      const res = await api.get(`/agencies/${agencyId}/agreement-file/download`, { params: { path }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    setLoading(true);
    api.get(`/agencies/${agencyId}/timeline`)
      .then((r) => setEvents(Array.isArray(r.data?.events) ? r.data.events : []))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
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
    } catch { /* ignore */ } finally { setSavingEnrich(false); }
  };

  const mapLink = info?.latitude != null && info?.longitude != null
    ? `https://www.google.com/maps/search/?api=1&query=${info.latitude},${info.longitude}` : null;
  const socialLinks: [string, string | null][] = info ? [
    ['Website', info.website], ['Facebook', info.facebook], ['Instagram', info.instagram],
    ['TikTok', info.tiktok], ['LinkedIn', info.linkedin], ['Group Chat', enrich.groupChatLink], ['Map', mapLink],
  ] : [];

  const fmtDate = (d: string) => new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });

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
              {info.agreementActive && <Chip size="small" color="primary" label={`Agreement until ${info.agreementExpiry ? new Date(info.agreementExpiry).toLocaleDateString('en-GB') : '—'}`} />}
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
        {loading && <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>}
        {err && <Alert severity="error">{err}</Alert>}
        {!loading && events.length === 0 && (
          <Typography color="text.secondary" textAlign="center" py={4}>{t('ag.noHistory')}</Typography>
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
                  {fmtDate(ev.date)}
                </Typography>
              </Stack>
              {ev.actor && (
                <Typography variant="caption" color="text.secondary">{t('ag.by')} {ev.actor}</Typography>
              )}
              {ev.type === 'visit' && ev.metadata && (
                <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
                  {ev.metadata.interestLevel && (
                    <Chip size="small" color={INTEREST_COLOR[ev.metadata.interestLevel] ?? 'default'}
                      label={`${t('ag.interest')}: ${ev.metadata.interestLevel}`} />
                  )}
                  {(ev.metadata.newLeads ?? 0) > 0 && (
                    <Chip size="small" color="success" label={`Lead: ${ev.metadata.newLeads}`} />
                  )}
                  {ev.metadata.duration != null && (
                    <Chip size="small" variant="outlined" label={`${ev.metadata.duration} ${t('ag.minutes')}`} />
                  )}
                  {ev.metadata.summary && (
                    <Typography variant="caption" color="text.secondary" display="block" mt={0.5}>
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

const STAGES = ['new', 'prospect', 'onboarding', 'active', 'grade_a', 'at_risk', 'inactive'];
const TIERS = ['platinum', 'gold', 'silver', 'bronze', 'new'];

const tierColor = (t?: string) =>
  t === 'platinum' ? 'secondary' : t === 'gold' ? 'warning' : t === 'new' ? 'info' : 'default';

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

const stageColor = (s?: string): 'default' | 'primary' | 'secondary' | 'error' | 'info' | 'success' | 'warning' => {
  if (s === 'active') return 'success';
  if (s === 'prospect') return 'info';
  if (s === 'onboarding') return 'secondary';
  if (s === 'grade_a') return 'primary';
  if (s === 'at_risk') return 'warning';
  if (s === 'new') return 'default';
  if (s === 'inactive') return 'default';
  return 'default';
};

interface EmpOpt { id: string; code: string; name: string; }

export default function AgenciesPage() {
  const { t } = useT();
  const isMobile = useMediaQuery('(max-width:600px)');
  const navigate = useNavigate();
  const [rows, setRows] = useState<Agency[]>([]);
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

  // GPS dialog
  const [gpsFor, setGpsFor] = useState<Agency | null>(null);
  const [gpsText, setGpsText] = useState('');
  const [gpsErr, setGpsErr] = useState('');

  // tier/stage dialog
  const [tierFor, setTierFor] = useState<Agency | null>(null);

  // timeline dialog
  const [timelineFor, setTimelineFor] = useState<Agency | null>(null);

  // commission dialog
  const [commissionFor, setCommissionFor] = useState<Agency | null>(null);
  const [workflowFor, setWorkflowFor] = useState<Agency | null>(null);

  // bulk geocode
  const [geocoding, setGeocoding] = useState(false);
  const [geoResult, setGeoResult] = useState('');

  // ── Search / Filter ───────────────────────────────────────────────────────
  const [filterQ, setFilterQ] = useState('');
  const [filterGrade, setFilterGrade] = useState('');
  const [filterZone, setFilterZone] = useState('');
  const [filterSeller, setFilterSeller] = useState('');
  const [filterClassification, setFilterClassification] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  // ค้นในช่อง tag/note โดยเฉพาะ — คั่นด้วย , = ทุกคำต้องเจอ (สเปก: search by 1 tag or few tags)
  const [filterTags, setFilterTags] = useState('');
  // stage มาจาก URL ?stage= (คลิกจากหน้า Pipeline funnel)
  const [filterStage, setFilterStage] = useState(() => new URLSearchParams(window.location.search).get('stage') ?? '');

  const clearFilters = () => {
    setFilterQ(''); setFilterGrade(''); setFilterZone(''); setFilterSeller(''); setFilterClassification(''); setFilterStatus(''); setFilterTags(''); setFilterStage('');
  };
  const hasFilter = !!(filterQ || filterGrade || filterZone || filterSeller || filterClassification || filterStatus || filterTags || filterStage);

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

  // unique zones from loaded data
  const zoneOptions = useMemo(
    () => [...new Set(rows.map((r) => r.zone).filter(Boolean))].sort() as string[],
    [rows],
  );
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
      default: return '';
    }
  };

  // Closer เห็นของทั้งทีม — ให้แยกดูได้ว่าอันไหนของตัวเอง อันไหนของลูกทีม
  const [ownerScope, setOwnerScope] = useState<'all' | 'mine' | 'team'>('all');
  const hasTeamRows = useMemo(
    () => rows.some((a) => (a as any).ownership === 'mine') && rows.some((a) => (a as any).ownership === 'team'),
    [rows],
  );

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
      if (filterZone && a.zone !== filterZone) return false;
      if (filterSeller === SELLER_NONE) {
        if ((a.assignments ?? []).some((x) => x.employee)) return false; // ยังไม่ได้ assign seller เท่านั้น
      } else if (filterSeller && !(a.assignments ?? []).some((x) => x.employee?.id === filterSeller)) return false;
      if (filterClassification && a.classification !== filterClassification) return false;
      if (filterStage && (a.pipelineStage ?? 'active') !== filterStage) return false;
      return true;
    });
  }, [rows, ownerScope, filterQ, filterGrade, filterZone, filterSeller, filterClassification, filterStatus, filterTags, filterStage]);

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
  }, [filtered, sortKey, sortDir]);
  // ─────────────────────────────────────────────────────────────────────────

  // ── Multi-select & Bulk Plan ───────────────────────────────────────────────
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDate, setBulkDate] = useState('');
  const [bulkSeller, setBulkSeller] = useState('');
  const [bulkCreating, setBulkCreating] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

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

  const selectedAgencies = rows.filter((a) => selectedIds.has(a.id));

  const createBulkPlans = async () => {
    if (!bulkDate || !bulkSeller) return;
    setBulkCreating(true); setBulkMsg('');
    let ok = 0;
    for (const a of selectedAgencies) {
      try {
        await api.post('/visits/plans', { agencyId: a.id, employeeId: bulkSeller, planDate: bulkDate });
        ok++;
      } catch { /* skip individual failures */ }
    }
    setBulkMsg(`${t('ag.bulkOk')} ${ok}/${selectedAgencies.length}`);
    setBulkCreating(false);
    if (ok > 0) { setSelectedIds(new Set()); setBulkOpen(false); load(); }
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

  const load = () => api.get('/agencies').then((r) => setRows(r.data)).catch((e) => toast.error(errMsg(e) || 'Failed to load agencies — please refresh.'));
  useEffect(() => {
    load();
    api.get('/employees').then((r) => setEmployees(r.data));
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
    } catch (e) { console.error(errMsg(e)); }
  };

  const doUnassign = async (agencyId: string, employeeId: string) => {
    if (!window.confirm(t('ag.confirmUnassign'))) return;
    await api.delete('/assignments', { data: { agencyId, employeeId } });
    load();
  };

  const parseCoords = (text: string) => {
    const tr = text.trim();
    const at = tr.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const q = tr.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
    const plain = tr.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    const m = at || q || plain;
    if (!m) return null;
    const lat = Number(m[1]); const lng = Number(m[2]);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
  };

  const runGeocode = async () => {
    if (!window.confirm(t('ag.confirmGeocode'))) return;
    setGeocoding(true); setGeoResult('');
    try {
      const { data } = await api.post('/agencies/geocode', null, { params: { limit: 50 } });
      setGeoResult(`${t('ag.geocodeOk')} ${data.found}/${data.processed} · ${t('ag.geocodeRemaining')} ${data.remaining} ${t('ag.geocodeShops')}`);
      load();
    } catch (e) { setGeoResult(errMsg(e)); } finally { setGeocoding(false); }
  };

  const saveGps = async () => {
    if (!gpsFor) return; setGpsErr('');
    const c = parseCoords(gpsText);
    if (!c) { setGpsErr(t('ag.gpsParseErr')); return; }
    await api.patch(`/agencies/${gpsFor.id}`, { latitude: c.lat, longitude: c.lng });
    setGpsFor(null); setGpsText(''); load();
  };

  const saveTier = async () => {
    if (!tierFor) return;
    await api.patch(`/agencies/${tierFor.id}`, { tier: tierFor.tier, pipelineStage: tierFor.pipelineStage });
    setTierFor(null); load();
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>{t('page.agencies')}</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={runGeocode} disabled={geocoding}>
            {geocoding ? t('ag.geocoding') : t('ag.geocode')}
          </Button>
          <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => { setImportMsg(''); setImportErr(''); setImportRows([]); setImportOpen(true); }}>
            Import CSV
          </Button>
          <ExportPdfButton tableId="agencies-table" filename="agencies" title="Agencies" size="small" variant="outlined" />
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
            sx={{ minWidth: 320 }}
            InputProps={{
              startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment>,
              endAdornment: filterQ ? (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setFilterQ('')}><ClearIcon fontSize="small" /></IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />
          <TextField select size="small" label={t('c.status')} value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            <MenuItem value="active">🟢 Active</MenuItem>
            <MenuItem value="inactive">⚫ Inactive</MenuItem>
          </TextField>
          <TextField size="small" label="Has tag / note" placeholder="e.g. renew, VIP" value={filterTags}
            onChange={(e) => setFilterTags(e.target.value)} sx={{ minWidth: 170 }}
            helperText="comma = all must match" FormHelperTextProps={{ sx: { m: 0, fontSize: 10 } }} />
          <TextField select size="small" label="Stage" value={filterStage}
            onChange={(e) => setFilterStage(e.target.value)} sx={{ minWidth: 140 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {['new', 'prospect', 'onboarding', 'active', 'grade_a', 'at_risk', 'inactive'].map((s) => (
              <MenuItem key={s} value={s}>{t('st.' + s)}</MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={t('ag.filterGrade')} value={filterGrade}
            onChange={(e) => setFilterGrade(e.target.value)} sx={{ minWidth: 130 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {gradeOptions.map((g) => <MenuItem key={g} value={g}>{g}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('c.zone')} value={filterZone}
            onChange={(e) => setFilterZone(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            {zoneOptions.map((z) => <MenuItem key={z} value={z}>{z}</MenuItem>)}
          </TextField>
          <TextField select size="small" label={t('c.seller')} value={filterSeller}
            onChange={(e) => setFilterSeller(e.target.value)} sx={{ minWidth: 160 }}>
            <MenuItem value="">{t('c.all')}</MenuItem>
            <MenuItem value={SELLER_NONE}>
              <em>NONE — no seller assigned</em>
            </MenuItem>
            {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
          </TextField>
          {classificationOptions.length > 0 && (
            <TextField select size="small" label={t('ag.classification')} value={filterClassification}
              onChange={(e) => setFilterClassification(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">{t('c.all')}</MenuItem>
              {classificationOptions.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
            </TextField>
          )}
          {hasFilter && (
            <Button size="small" variant="outlined" color="inherit" startIcon={<ClearIcon />} onClick={clearFilters}>
              {t('ag.clearFilter')}
            </Button>
          )}
          <Stack direction="row" spacing={1} alignItems="center" sx={{ ml: 'auto' }}>
            <Typography variant="caption" color="text.secondary">
              {filtered.length} / {rows.length} {t('c.agencies')}
            </Typography>
            <TextField select size="small" label="Show" value={String(pageSize)}
              onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))} sx={{ width: 96 }}>
              {['10', '20', '50', '100', 'all'].map((n) => <MenuItem key={n} value={n}>{n === 'all' ? 'All' : n}</MenuItem>)}
            </TextField>
            {pageSize !== 'all' && filtered.length > (pageSize as number) && (
              <Stack direction="row" spacing={0.3} alignItems="center">
                <IconButton size="small" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeftIcon fontSize="small" /></IconButton>
                <Typography variant="caption" sx={{ minWidth: 44, textAlign: 'center' }}>{page + 1}/{totalPages}</Typography>
                <IconButton size="small" disabled={page >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}><ChevronRightIcon fontSize="small" /></IconButton>
              </Stack>
            )}
          </Stack>
        </Stack>
      </Paper>

      <Paper sx={{ overflow: 'auto' }} id="agencies-table">
        {isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {paged.map((a) => {
              const tags = (a.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean);
              const isSelected = selectedIds.has(a.id);
              const cd = agreementCountdown(a.agreementExpiry, a.agreementActive);
              return (
                <Paper key={a.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Stack direction="row" spacing={0.5} alignItems="flex-start" sx={{ minWidth: 0 }}>
                      <Checkbox size="small" sx={{ p: 0.25 }} checked={isSelected} onChange={() => toggleSelect(a.id)} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}
                          onClick={() => navigate(`/agencies/${a.id}`)}>
                          {a.name}
                        </Typography>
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
                      <Typography variant="caption"><b>{t('ag.colTierStage')}:</b></Typography>
                      <Chip size="small" clickable color={tierColor(a.tier)} label={a.tier ?? 'gold'} onClick={() => setTierFor({ ...a })} />
                      <Chip size="small" color={stageColor(a.pipelineStage)} label={t('st.' + (a.pipelineStage ?? 'active'))} onClick={() => setTierFor({ ...a })} />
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
                            <Chip key={x.employee.id} size="small" label={x.employee.name} onDelete={() => doUnassign(a.id, x.employee.id)} />
                          ))
                        : <Typography variant="caption" color="text.secondary">{t('ag.notAssigned')}</Typography>}
                    </Stack>
                    <Typography variant="caption"><b>{t('ag.lastVisit')}:</b> {a.lastVisitDate || '—'}</Typography>
                    <Typography variant="caption">
                      <b>{t('ag.visits')}:</b> {a.completedVisits ?? 0} · <b>{t('ag.calls')}:</b> {a.callCount ?? 0} · <b>Clients:</b> {a.appointmentCount ?? 0}
                    </Typography>
                    <Typography variant="caption">
                      <b>Commission:</b> {(a.totalCommission ?? 0).toLocaleString()} THB{(a.totalBonus ?? 0) > 0 ? ` · Bonus: +${(a.totalBonus ?? 0).toLocaleString()} THB` : ''}
                    </Typography>
                    <Typography variant="caption"><b>{t('c.zone')}:</b> {a.zone || '-'}</Typography>
                  </Stack>

                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent="flex-end" sx={{ mt: 1 }}>
                    <Tooltip title={t('ag.gpsTooltip')}>
                      <Chip size="small" clickable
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
                      <IconButton size="small" color="success" onClick={() => setCommissionFor(a)}>
                        <MonetizationOnIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Button size="small" onClick={() => { setAssignFor(a); setAssignEmp(''); }}>
                      {t('ag.addSeller')}
                    </Button>
                    <Tooltip title="Create Task / Workflow">
                      <IconButton size="small" color="primary" onClick={() => setWorkflowFor(a)}>
                        <AccountTreeIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={a.automationPaused ? 'Enable Automation' : 'Pause Automation'}>
                      <Chip
                        size="small"
                        label={a.automationPaused ? '⏸ Paused' : '▶ Auto'}
                        color={a.automationPaused ? 'default' : 'primary'}
                        variant={a.automationPaused ? 'outlined' : 'filled'}
                        onClick={async () => { await api.patch(`/agencies/${a.id}/toggle-automation`); load(); }}
                        sx={{ cursor: 'pointer' }}
                      />
                    </Tooltip>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        ) : (
        <Table size="small" sx={{ minWidth: 900 }}>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  size="small"
                  indeterminate={someFilteredSelected && !allFilteredSelected}
                  checked={allFilteredSelected}
                  onChange={toggleSelectAll}
                />
              </TableCell>
              <SortHead k="code" label={t('c.code')} minWidth={90} {...sortProps} />
              <SortHead k="name" label={t('c.name')} minWidth={160} {...sortProps} />
              <SortHead k="grade" label={t('ag.colGrade')} minWidth={70} {...sortProps} />
              <SortHead k="tags" label={t('ag.colTags')} minWidth={130} {...sortProps} />
              <SortHead k="seller" label={t('ag.assignedSeller')} minWidth={150} {...sortProps} />
              <SortHead k="lastVisit" label={t('ag.lastVisit')} minWidth={100} {...sortProps} />
              <SortHead k="visits" label={t('ag.visits')} minWidth={60} align="center" {...sortProps} />
              <SortHead k="calls" label={t('ag.calls')} minWidth={60} align="center" {...sortProps} />
              <SortHead k="clients" label="Clients" minWidth={70} align="center" {...sortProps} />
              <SortHead k="commission" label="Commission" minWidth={110} align="right" {...sortProps} />
              <SortHead k="tier" label={t('ag.colTierStage')} minWidth={150} {...sortProps} />
              <SortHead k="zone" label={t('c.zone')} minWidth={100} {...sortProps} />
              <TableCell align="right" sx={{ minWidth: 240 }}>{t('ag.actions')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {paged.map((a) => {
              const tags = (a.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean);
              const isSelected = selectedIds.has(a.id);
              return (
                <TableRow key={a.id} hover selected={isSelected}>
                  <TableCell padding="checkbox">
                    <Checkbox size="small" checked={isSelected} onChange={() => toggleSelect(a.id)} />
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                      onClick={() => setTimelineFor(a)}>
                      {a.code}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" sx={{ cursor: 'pointer', color: 'primary.main', fontWeight: 600, '&:hover': { textDecoration: 'underline' } }}
                      onClick={() => setTimelineFor(a)}>
                      {a.name}
                    </Typography>
                    <Stack direction="row" spacing={0.3} flexWrap="wrap" useFlexGap sx={{ mt: 0.3 }}>
                      {/* ขึ้นเฉพาะตอน inactive — active เป็นค่าปกติ ไม่ต้องประกาศ */}
                      {a.status === 'inactive' && (
                        <Chip size="small" variant="outlined" label="Inactive" sx={{ height: 18, fontSize: 10 }} />
                      )}
                      {(() => {
                        const cd = agreementCountdown(a.agreementExpiry, a.agreementActive);
                        return cd ? <Chip size="small" color={cd.color} label={cd.label} sx={{ height: 18, fontSize: 10 }} /> : null;
                      })()}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    {a.gradeRelationship ? (
                      <Chip size="small" color={gradeColor(a.gradeRelationship)} label={a.gradeRelationship} />
                    ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.3} flexWrap="wrap" useFlexGap>
                      {tags.slice(0, 3).map((tg) => (
                        <Chip key={tg} size="small" variant="outlined" label={tg} sx={{ fontSize: 10, height: 18 }} />
                      ))}
                      {tags.length > 3 && <Typography variant="caption" color="text.secondary">+{tags.length - 3}</Typography>}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    {a.assignments?.length ? (
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {(a.assignments ?? []).filter((x) => x.employee).map((x) => (
                          <Chip key={x.employee.id} size="small" label={x.employee.name}
                            onDelete={() => doUnassign(a.id, x.employee.id)} />
                        ))}
                      </Stack>
                    ) : (
                      <Typography variant="caption" color="text.secondary">{t('ag.notAssigned')}</Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {a.lastVisitDate ? (
                      <Stack direction="row" alignItems="center" spacing={0.4}>
                        <CalendarMonthIcon sx={{ fontSize: 13, color: 'text.secondary' }} />
                        <Typography variant="caption">{a.lastVisitDate}</Typography>
                      </Stack>
                    ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                  </TableCell>
                  <TableCell align="center">
                    <Typography variant="caption" fontWeight={600}>{a.completedVisits ?? 0}</Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Typography variant="caption" fontWeight={600}>{a.callCount ?? 0}</Typography>
                  </TableCell>
                  <TableCell align="center">
                    <Tooltip title="Number of clients brought in (showroom appointments)">
                      <Typography variant="caption" fontWeight={600} color={(a.appointmentCount ?? 0) > 0 ? 'success.main' : 'text.secondary'}>
                        {a.appointmentCount ?? 0}
                      </Typography>
                    </Tooltip>
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title={`Commission: ${(a.totalCommission ?? 0).toLocaleString()} THB / Bonus: ${(a.totalBonus ?? 0).toLocaleString()} THB `}>
                      <Stack alignItems="flex-end">
                        {(a.totalCommission ?? 0) > 0 && (
                          <Typography variant="caption" color="success.main">{(a.totalCommission ?? 0).toLocaleString()}</Typography>
                        )}
                        {(a.totalBonus ?? 0) > 0 && (
                          <Typography variant="caption" color="warning.main">+{(a.totalBonus ?? 0).toLocaleString()}</Typography>
                        )}
                        {(a.totalCommission ?? 0) === 0 && (a.totalBonus ?? 0) === 0 && (
                          <Typography variant="caption" color="text.disabled">—</Typography>
                        )}
                      </Stack>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={0.5}>
                      <Chip size="small" clickable color={tierColor(a.tier)} label={a.tier ?? 'gold'}
                        onClick={() => setTierFor({ ...a })} />
                      <Chip size="small" color={stageColor(a.pipelineStage)} label={t('st.' + (a.pipelineStage ?? 'active'))}
                        onClick={() => setTierFor({ ...a })} />
                    </Stack>
                  </TableCell>
                  <TableCell>{a.zone || '-'}</TableCell>
                  <TableCell align="right">
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                      <Tooltip title={t('ag.gpsTooltip')}>
                        <Chip size="small" clickable
                          color={a.latitude == null ? 'warning' : a.geocodeSource === 'google' ? 'info' : 'success'}
                          label={a.latitude == null ? 'GPS?' : '📍'}
                          onClick={() => { setGpsFor(a); setGpsText(''); setGpsErr(''); }}
                        />
                      </Tooltip>
                      <Button size="small" startIcon={<ArticleOutlinedIcon fontSize="small" />}
                        onClick={() => navigate(`/agencies/${a.id}/form`)}>
                        {t('ag.formBtn')}
                      </Button>
                      <Button size="small" startIcon={<HistoryIcon fontSize="small" />}
                        onClick={() => setTimelineFor(a)}>
                        {t('ag.history')}
                      </Button>
                      <Tooltip title="Commission / Bonus">
                        <IconButton size="small" color="success" onClick={() => setCommissionFor(a)}>
                          <MonetizationOnIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Button size="small" onClick={() => { setAssignFor(a); setAssignEmp(''); }}>
                        {t('ag.addSeller')}
                      </Button>
                      <Tooltip title="Create Task / Workflow">
                        <IconButton size="small" color="primary" onClick={() => setWorkflowFor(a)}>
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
                            await api.patch(`/agencies/${a.id}/toggle-automation`);
                            load();
                          }}
                          sx={{ cursor: 'pointer' }}
                        />
                      </Tooltip>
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
              onClick={() => { setBulkDate(''); setBulkSeller(''); setBulkMsg(''); setBulkOpen(true); }}>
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
      <Dialog open={bulkOpen} onClose={() => setBulkOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('ag.createPlans')} ({selectedAgencies.length} {t('c.agencies')})</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {bulkMsg && <Alert severity={bulkMsg.includes('0/') ? 'error' : 'success'}>{bulkMsg}</Alert>}
            <TextField type="date" label={t('ag.planDate')} value={bulkDate}
              onChange={(e) => setBulkDate(e.target.value)}
              InputLabelProps={{ shrink: true }} size="small" />
            <TextField select label={t('c.seller')} value={bulkSeller}
              onChange={(e) => setBulkSeller(e.target.value)} size="small">
              {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
            </TextField>
            {bulkCreating && <LinearProgress />}
            <Box>
              <Typography variant="caption" color="text.secondary" fontWeight={600}>{t('ag.selectedList')}:</Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap mt={0.5}>
                {selectedAgencies.map((a) => (
                  <Chip key={a.id} size="small" label={`${a.code} ${a.name}`}
                    onDelete={() => toggleSelect(a.id)} />
                ))}
              </Stack>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={createBulkPlans}
            disabled={!bulkDate || !bulkSeller || bulkCreating}>
            {t('ag.createPlansBtn')} ({selectedAgencies.length})
          </Button>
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
            {employees.map((e) => (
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
              placeholder="13.7563, 100.5018  /  https://maps.google.com/...@13.75,100.50"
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
          <Button variant="contained" onClick={saveGps}>{t('ag.saveGps')}</Button>
        </DialogActions>
      </Dialog>

      {/* ─── Tier / Pipeline Stage ─── */}
      <Dialog open={!!tierFor} onClose={() => setTierFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t('ag.tierTitle')} — {tierFor?.name}</DialogTitle>
        <DialogContent>
          {tierFor && (
            <Stack spacing={2} mt={1}>
              <TextField select label={t('ag.tierFreqLabel')} value={tierFor.tier ?? 'gold'}
                onChange={(e) => setTierFor({ ...tierFor, tier: e.target.value })}>
                {TIERS.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
              </TextField>
              <TextField select label={t('ag.pipelineStage')} value={tierFor.pipelineStage ?? 'active'}
                onChange={(e) => setTierFor({ ...tierFor, pipelineStage: e.target.value })}>
                {STAGES.map((s) => <MenuItem key={s} value={s}>{t('st.' + s)}</MenuItem>)}
              </TextField>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTierFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveTier}>{t('common.save')}</Button>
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
