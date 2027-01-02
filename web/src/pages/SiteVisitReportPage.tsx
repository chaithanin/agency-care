import { useCallback, useEffect, useState } from 'react';
import { toast } from '../components/toast';
import { useT } from '../i18n';
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  Grid,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import {
  CalendarToday,
  CheckCircle,
  Close,
  Download,
  FilterList,
  OpenInNew,
  PendingActions,
  PhotoCamera,
  Place,
  Psychology,
  Refresh,
  Schedule,
  Warning,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import AgencyCard from '../components/AgencyCard';
import { useAuth } from '../auth/AuthContext';
import { openSiteVisitReport } from '../utils/siteVisitReport';
import { ddmmyy } from '../utils/exportName';
import { businessToday, monthRange } from '../utils/today';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import SearchField, { useTextFilter } from '../components/SearchField';
import PersonChip from '../components/PersonChip';
import StaffName from '../components/StaffName';
import { useStaffPhotos } from '../hooks/useStaffPhotos';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { ADMIN_ROLES, can, isAboveSales } from '../auth/roleAccess';
// Deliberately NOT routed through `can()` — this describes the scope the SERVER applied, and the
// server reads the permanent role alone. See the note in auth/visitScope.ts.
import { seesOnlyOwnVisits } from '../auth/visitScope';
import ScopeNotice from '../components/ScopeNotice';
import { TEMPLATE_FILTERS, isReportOnly, planTypeLabel } from '../utils/reportTypes';
import { useCanExport } from '../auth/exportAccess';

// ─── Types ───────────────────────────────────────────────────────────────────
interface DashboardSummary {
  scheduled: number; completed: number; confirmed: number;
  overdue: number; cancelled: number; checkinSuccess: number; checkinNeedsReview: number; photosUploaded: number;
}

interface ReportRow {
  id: string;
  planDate: string;
  status: string;
  callConfirmResult?: string | null;
  // งานที่บันทึกผ่าน Agency Matrix (call / visit_us / office) ไม่มี check-in — เนื้อหาจริงอยู่ใน note
  actionType?: string | null;
  note?: string | null;
  callNote?: string | null;
  outcome?: string | null;
  requestDetails?: string | null;
  // #note-summary-redesign — already present in the /visits/report payload (VisitPlan scalars are
  // spread; VisitReport is included whole). Declared here so the detail view can surface them.
  workflowTemplate?: string | null;
  checkinSkippedReason?: string | null;
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
  communicationPlatform?: string | null;
  communicationPlatformOther?: string | null;
  conversationLogs?: { id: string; topic?: string; details?: string; result?: string; nextAction?: string; authorId?: string; authorName?: string; createdAt: string }[];
  agency: { id: string; code: string; name: string; zone?: string; province?: string; level?: string; type?: string };
  employee: { id: string; code: string; name: string };
  closer?: { id: string; name: string; code: string } | null;
  // check-in จาก Appointments ไม่มีพิกัด → distance/lat/lng เป็น null
  sourceType?: 'plan' | 'appointment';
  checkin?: {
    id: string; checkinAt: string; checkOutAt?: string; durationMinutes?: number | null;
    withinRadius: boolean | null; distanceMeters: number | null;
    latitude: number | null; longitude: number | null;
    gpsStatus?: string;
    contactName?: string; contactPosition?: string; contactPhone?: string;
    photos: { id: string; url: string; phase: string; takenAt: string }[];
  } | null;
  report?: {
    purposes: string[]; visitType?: string; summary?: string; conversation?: string; problems?: string; actionPlan?: string;
    interestLevel?: string; newLeads?: number; nextVisitDate?: string; recipientName?: string;
  } | null;
  workPhotos: { id: string; url: string; caption?: string; takenAt: string }[];
  tasks: { id: string; title: string; dueDate?: string }[];
  posmItems?: { name: string; quantity: number; unit: string }[];
}

interface AiInsight {
  daysSinceLast: number; totalVisits: number; recentVisits: number; totalLeads: number;
  latestInterest?: string | null; relationshipScore: number; riskLevel: string; suggestRevisitDays: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────
const STATUS_LABEL_KEY: Record<string, string> = {
  pending: 'svr.statusPending', waiting_confirmation: 'svr.statusWaitingConfirm', confirmed: 'svr.statusConfirmed',
  rescheduled: 'svr.statusRescheduled', on_route: 'svr.statusOnRoute', done: 'svr.statusDone',
  postponed: 'svr.statusPostponed', cancelled: 'svr.statusCancelled',
};
const INTEREST_LABEL_KEY: Record<string, string> = { high: 'svr.interestHigh', medium: 'svr.interestMedium', low: 'svr.interestLow' };
const PURPOSE_KEYS: Record<string, string> = {
  introduce_project: 'svr.purposeIntroProject',
  update_promotion: 'svr.purposeUpdatePromo',
  distribute_material: 'svr.purposeDistMaterial',
  follow_sales: 'svr.purposeFollowSales',
  build_relationship: 'svr.purposeBuildRel',
  training: 'svr.purposeTraining',
};
const VISIT_TYPE_KEYS: Record<string, string> = {
  visit_agency: 'svr.visitTypeVisitAgency',
  agency_brings_client: 'svr.visitTypeAgencyBringsClient',
};

const todayStr = () => businessToday();
// actionType ในฐานข้อมูลปนกันระหว่าง enum ('visit', 'call') กับ label ('Visit Agency Office', 'Call Agency')
const normAction = (a?: string | null) => (a ?? '').trim().toLowerCase().replace(/[\s_]+/g, ' ');
const ACTIVITY_LABEL: Record<string, string> = {
  'visit': 'Site Visit', 'site visit': 'Site Visit', 'visit agency office': 'Site Visit (Office)',
  'visit us': 'Agency Visits Us', 'bring customer': 'Brings Customer',
  'call': 'Call', 'call agency': 'Call', 'training': 'Training', 'other': 'Other',
  'appointment': 'Appointment',
};
const activityLabel = (a?: string | null) => ACTIVITY_LABEL[normAction(a)] ?? (a || '—');
// #reporting-R1 — Manager-facing names for the two currently redesigned guided workflows. Maps the
// ACTUAL VisitPlan.workflowTemplate value → label; internal keys are never shown to Managers. Records
// with no workflowTemplate (legacy My Day / Matrix rows, appointment-sourced rows, or any other
// template not yet in R1 scope) intentionally return '' — the template is NEVER inferred from
// actionType/visitType/purposes. The existing Activity column continues to carry the legacy vocabulary.
// Since 2026-12-08 the names are the eight types of report (utils/reportTypes.ts), Call and Text apart.
/** เฉพาะงานที่ต้องไปหน้างานเท่านั้นที่ต้องเช็คอิน — call / visit_us / bring_customer ไม่เกี่ยว */
const expectsCheckin = (a?: string | null) => ['visit', 'site visit', 'visit agency office'].includes(normAction(a));
// #note-summary-redesign — the legacy `[matrix]` placeholder historically meant "blank Matrix note".
// Treat the EXACT value `[matrix]` as empty for DISPLAY/EXPORT only; the stored DB value is never
// touched, migrated, or normalized. Any other note text (incl. text that merely contains the word)
// is preserved verbatim.
const cleanNote = (v?: string | null) => (v === '[matrix]' ? '' : (v ?? ''));

/** เนื้อหางานจริง — report ละเอียดกว่า ถ้าไม่มีก็ใช้ note ที่ sale พิมพ์ไว้ */
const rowSummary = (r: ReportRow) =>
  r.report?.summary || cleanNote(r.note) || r.callNote || r.requestDetails || '';

/**
 * แยก "ยังไม่ได้ทำ" (—) ออกจาก "ไม่เกี่ยวกับงานประเภทนี้" (n/a)
 * งาน Call หรือ Agency มาหาเรา ไม่ต้องเช็คอินอยู่แล้ว ช่องว่างจึงไม่ใช่ข้อมูลขาด
 */
function NotApplicable({ expected }: { expected: boolean }) {
  if (expected) return <Typography variant="caption" color="text.disabled">-</Typography>;
  return (
    <Tooltip title="Not applicable — this activity does not require a site check-in">
      <Typography variant="caption" color="text.disabled" sx={{ opacity: 0.5 }}>n/a</Typography>
    </Tooltip>
  );
}

// CSV / PDF export date format only — on-screen dates use the shared formatDate
const fmtDate = (d?: string) => d ? new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '-';
const fmtTime = (d?: string) => d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '-';

const thisMonthRange = () => monthRange(businessToday());
const lastMonthRange = () => monthRange(businessToday(), -1);

// ─── CSV Export ───────────────────────────────────────────────────────────────
function exportCsv(rows: ReportRow[]) {
  const escape = (v: string | number | undefined | null) => {
    if (v == null) return '';
    const s = String(v);
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    'Date', 'Agency Code', 'Agency Name', 'Zone', 'Province', 'Level', 'Sale (Owner)', 'Closer',
    'Activity', 'Type of Report', 'Purpose', 'Visit Type',
    'Status', 'Check-in Time', 'Check-out Time', 'Duration (min)', 'Within Radius',
    'Photos Count', 'Leads', 'Interest Level', 'Summary',
  ].join(',');
  const dataRows = rows.map((r) => {
    const photoCount = (r.checkin?.photos.length ?? 0) + r.workPhotos.length;
    return [
      escape(fmtDate(r.planDate)),
      escape(r.agency.code),
      escape(r.agency.name),
      escape(r.agency.zone),
      escape(r.agency.province),
      escape(r.agency.level),
      escape(r.employee.name),
      escape(r.closer?.name),
      escape(r.actionType),
      escape(planTypeLabel(r)),
      escape((r.report?.purposes ?? []).join(' / ')),
      escape(r.report?.visitType),
      escape(r.status),
      escape(fmtTime(r.checkin?.checkinAt)),
      escape(fmtTime(r.checkin?.checkOutAt)),
      escape(r.checkin?.durationMinutes),
      escape(r.checkin ? (r.checkin.withinRadius ? 'Yes' : 'No') : ''),
      escape(photoCount > 0 ? photoCount : 0),
      escape(r.report?.newLeads),
      escape(r.report?.interestLevel),
      escape(rowSummary(r)),
    ].join(',');
  });
  const csv = [header, ...dataRows].join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `site-visit-report-${ddmmyy()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ─── KPI Card ─────────────────────────────────────────────────────────────────
/**
 * ตัวกรองของแต่ละการ์ดใน Daily overview — ต้องตรงกับ VisitService.reportDashboard เป๊ะ
 * ไม่งั้นเลขในการ์ดกับจำนวนแถวใน popup จะไม่ตรงกัน
 * หมายเหตุ: dashboard นับเฉพาะ VisitPlan → ต้องตัดแถว appointment ออกก่อน
 */
type KpiKey = 'scheduled' | 'completed' | 'confirmed' | 'overdue' | 'cancelled' | 'checkinSuccess' | 'checkinNeedsReview' | 'photosUploaded';
const KPI_FILTER: Record<KpiKey, (r: ReportRow) => boolean> = {
  scheduled: () => true,
  completed: (r) => r.status === 'done',
  confirmed: (r) => r.status === 'confirmed',
  overdue: (r) => ['pending', 'waiting_confirmation', 'on_route'].includes(r.status),
  cancelled: (r) => r.status === 'cancelled',
  checkinSuccess: (r) => r.checkin?.withinRadius === true,
  // FR22: the visit happened, the position could not be checked. Its own row rather than folded
  // into the success figure, which used to claim a position nobody had verified.
  checkinNeedsReview: (r) => !!r.checkin && r.checkin.gpsStatus === 'no_gps',
  photosUploaded: (r) => (r.checkin?.photos.length ?? 0) > 0,
};
const KPI_TITLE: Record<KpiKey, string> = {
  scheduled: 'Scheduled visits', completed: 'Completed visits', confirmed: 'Confirmed visits',
  overdue: 'Overdue visits', cancelled: 'Cancelled visits',
  checkinSuccess: 'Successful check-ins', checkinNeedsReview: 'Check-ins with no GPS — position unverified',
  photosUploaded: 'Visits with photos',
};

function KpiCard({ icon, label, value, color, onClick }: {
  icon: React.ReactNode; label: string; value: number; color: string; onClick?: () => void;
}) {
  const clickable = !!onClick && value > 0;
  return (
    <Paper
      onClick={clickable ? onClick : undefined}
      sx={{
        p: 2, borderRadius: 3, flex: 1, minWidth: 120,
        ...(clickable ? {
          cursor: 'pointer',
          transition: 'transform .12s, box-shadow .12s',
          '&:hover': { transform: 'translateY(-2px)', boxShadow: 4 },
        } : {}),
      }}>
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Box sx={{ color, opacity: 0.85 }}>{icon}</Box>
        <Box>
          <Typography variant="h5" fontWeight={800} sx={{ lineHeight: 1.1 }}>{value}</Typography>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
        </Box>
      </Stack>
    </Paper>
  );
}

// ─── Detail Drawer ────────────────────────────────────────────────────────────
function VisitDetailDialog({ row, onClose }: { row: ReportRow | null; onClose: () => void }) {
  const { t } = useT();
  const [insight, setInsight] = useState<AiInsight | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);

  useEffect(() => {
    if (!row) { setInsight(null); return; }
    setInsightLoading(true);
    api.get(`/visits/plans/${row.id}/ai-insight`)
      .then((r) => setInsight(r.data))
      .catch(() => setInsight(null))
      .finally(() => setInsightLoading(false));
  }, [row?.id]);

  if (!row) return null;

  const allPhotos = [
    ...(row.checkin?.photos ?? []).map((p) => ({ ...p, source: 'checkin' })),
    ...row.workPhotos.map((p) => ({ id: p.id, url: p.url, phase: p.caption ?? 'work', takenAt: p.takenAt, source: 'work' })),
  ];

  return (
    <Dialog open={!!row} onClose={onClose} maxWidth="md" fullWidth scroll="paper">
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography fontWeight={800}>{row.agency.code} — {row.agency.name}</Typography>
          <Typography variant="caption" color="text.secondary">
            {formatDate(row.planDate)} · <StaffName name={row.employee.name} employeeId={row.employee.id} inline variant="caption" size={18} /> · <Chip size="small" label={t(STATUS_LABEL_KEY[row.status] ?? row.status)} color={statusColor(row.status, 'plan')} />
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={3}>

          {/* ── Check-in Data ── */}
          <Section title={t('svr.checkinData')}>
            {row.checkin ? (
              <Grid container spacing={2}>
                <InfoItem label={t('svr.arrivalTime')} value={fmtTime(row.checkin.checkinAt)} />
                <InfoItem label={t('svr.departTime')} value={fmtTime(row.checkin.checkOutAt)} />
                <InfoItem label={t('svr.duration')}
                  value={row.checkin.durationMinutes != null ? `${row.checkin.durationMinutes} ${t('svr.minuteUnit')}` : '-'} />
                <InfoItem label={t('svr.distance')}
                  value={row.checkin.distanceMeters != null ? `${row.checkin.distanceMeters} ${t('svr.meterUnit')}` : 'n/a'} />
                <InfoItem label="GPS"
                  value={row.checkin.latitude != null && row.checkin.longitude != null
                    ? `${row.checkin.latitude.toFixed(5)}, ${row.checkin.longitude.toFixed(5)}`
                    : 'n/a'} />
                <InfoItem label={t('svr.contact')} value={row.checkin.contactName ?? '-'} />
                <InfoItem label={t('c.position')} value={row.checkin.contactPosition ?? '-'} />
                <InfoItem label={t('svr.contactPhone')} value={row.checkin.contactPhone ?? '-'} />
                {row.checkin.withinRadius === false && (
                  <Grid item xs={12}>
                    <Alert severity="warning" sx={{ py: 0.3 }}>
                      Checked in outside the allowed radius ({row.checkin.distanceMeters} {t('svr.meterUnit')}) — flagged for review.
                    </Alert>
                  </Grid>
                )}
                {row.checkin.latitude != null && row.checkin.longitude != null && (
                  <Grid item xs={12}>
                    <Button
                      size="small" variant="outlined" startIcon={<Place />}
                      component="a"
                      href={`https://www.google.com/maps?q=${row.checkin.latitude},${row.checkin.longitude}`}
                      target="_blank"
                    >
                      Google Map
                    </Button>
                  </Grid>
                )}
              </Grid>
            ) : (
              <Typography color="text.secondary" variant="body2">{t('svr.notCheckedIn')}</Typography>
            )}
          </Section>

          {/* ── Photos ── */}
          {allPhotos.length > 0 && (
            <Section title={`${t('svr.photos')} (${allPhotos.length} ${t('svr.photoUnit')})`}>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {allPhotos.map((p) => (
                  <Tooltip key={p.id} title={p.phase}>
                    <Box
                      component="a" href={p.url} target="_blank"
                      sx={{ width: 90, height: 90, borderRadius: 2, overflow: 'hidden', display: 'block',
                        border: '1px solid', borderColor: 'divider' }}
                    >
                      <Box component="img" src={p.url} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </Box>
                  </Tooltip>
                ))}
              </Box>
            </Section>
          )}

          {/* ── POSM / Materials Given ── */}
          <Section title={t('svr.materialsGiven') || 'Materials Given'}>
            {row.posmItems && row.posmItems.length > 0 ? (
              <Stack spacing={0.5}>
                {row.posmItems.map((item, i) => (
                  <Stack key={i} direction="row" alignItems="center" spacing={1}>
                    <Typography variant="body2" sx={{ flex: 1 }}>{item.name}</Typography>
                    <Chip size="small" label={`${item.quantity} ${item.unit}`} variant="outlined" />
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Typography color="text.secondary" variant="body2">-</Typography>
            )}
          </Section>

          {/* ── Visit Report ── */}
          {row.report && (
            <>
              <Section title={t('svr.visitPurpose')}>
                <Stack direction="row" flexWrap="wrap" gap={1}>
                  {(row.report.purposes ?? []).map((p) => (
                    <Chip key={p} size="small" label={t(PURPOSE_KEYS[p] ?? p)} color="primary" variant="outlined" />
                  ))}
                  {row.report.visitType && (
                    <Chip size="small" label={t(VISIT_TYPE_KEYS[row.report!.visitType] ?? row.report!.visitType)} color="secondary" variant="outlined" />
                  )}
                  {(row.report.purposes ?? []).length === 0 && <Typography color="text.secondary" variant="body2">-</Typography>}
                </Stack>
              </Section>

              <Section title={t('svr.visitResult')}>
                <Grid container spacing={2}>
                  <InfoItem label={t('svr.interest')}
                    value={row.report.interestLevel
                      ? <Chip size="small" label={t(INTEREST_LABEL_KEY[row.report.interestLevel])} color={statusColor(row.report.interestLevel, 'interest')} />
                      : '-'} />
                  <InfoItem label={t('svr.newLead')} value={row.report.newLeads != null ? `${row.report.newLeads} ${t('svr.personUnit')}` : '-'} />
                  <InfoItem label={t('svr.nextAppt')} value={formatDate(row.report.nextVisitDate)} />
                  {row.report.summary && (
                    <Grid item xs={12}>
                      <Typography variant="caption" color="text.secondary">{t('svr.summaryLabel')}</Typography>
                      <Typography variant="body2">{row.report.summary}</Typography>
                    </Grid>
                  )}
                  {row.report.problems && (
                    <Grid item xs={12}>
                      <Typography variant="caption" color="text.secondary">{t('vd.problems')}</Typography>
                      <Typography variant="body2">{row.report.problems}</Typography>
                    </Grid>
                  )}
                  {row.report.actionPlan && (
                    <Grid item xs={12}>
                      <Typography variant="caption" color="text.secondary">{t('svr.actionPlan')}</Typography>
                      <Typography variant="body2">{row.report.actionPlan}</Typography>
                    </Grid>
                  )}
                </Grid>
              </Section>
            </>
          )}

          {/* ── Follow-up Tasks ── */}
          {row.tasks.length > 0 && (
            <Section title={`Follow-up Tasks (${row.tasks.length})`}>
              <Stack spacing={1}>
                {row.tasks.map((t) => (
                  <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                    <PendingActions fontSize="small" color="warning" />
                    <Typography variant="body2">{t.title}</Typography>
                    {t.dueDate && <Chip size="small" label={formatDate(t.dueDate)} variant="outlined" />}
                  </Stack>
                ))}
              </Stack>
            </Section>
          )}

          {/* ── Visit Detail Link ── */}
          <Box>
            <Button component={Link} to={`/visits/${row.id}`} variant="outlined" startIcon={<OpenInNew />} size="small">
              {t('svr.viewFullDetail')}
            </Button>
          </Box>

          {/* ── AI Insight ── */}
          <Section title="AI Insight" icon={<Psychology color="secondary" />}>
            {insightLoading ? (
              <LinearProgress />
            ) : insight ? (
              <Grid container spacing={2}>
                <InfoItem label={t('svr.daysSinceLast')} value={insight.daysSinceLast === 999 ? t('svr.neverVisited') : `${insight.daysSinceLast} ${t('svr.dayUnit')}`} />
                <InfoItem label={t('svr.totalVisits')} value={`${insight.totalVisits} ${t('svr.timesUnit')}`} />
                <InfoItem label={t('svr.last3Months')} value={`${insight.recentVisits} ${t('svr.timesUnit')}`} />
                <InfoItem label={t('svr.totalLeads')} value={`${insight.totalLeads} ${t('svr.personUnit')}`} />
                <Grid item xs={12}>
                  <Stack direction="row" alignItems="center" spacing={2}>
                    <Box sx={{ flex: 1 }}>
                      <Stack direction="row" justifyContent="space-between" mb={0.5}>
                        <Typography variant="caption">{t('svr.relationshipScore')}</Typography>
                        <Typography variant="caption" fontWeight={700}>{insight.relationshipScore}/100</Typography>
                      </Stack>
                      <LinearProgress
                        variant="determinate" value={insight.relationshipScore}
                        color={insight.riskLevel === 'low' ? 'success' : insight.riskLevel === 'medium' ? 'warning' : 'error'}
                        sx={{ height: 8, borderRadius: 4 }}
                      />
                    </Box>
                    <Chip
                      size="small"
                      label={`${t('svr.risk')}: ${insight.riskLevel === 'low' ? t('svr.interestLow') : insight.riskLevel === 'medium' ? t('svr.interestMedium') : t('svr.interestHigh')}`}
                      color={insight.riskLevel === 'low' ? 'success' : insight.riskLevel === 'medium' ? 'warning' : 'error'}
                    />
                  </Stack>
                </Grid>
                {insight.daysSinceLast > 14 && (
                  <Grid item xs={12}>
                    <Alert severity={insight.riskLevel === 'high' ? 'error' : 'warning'} icon={<Warning />}>
                      {t('svr.shouldRevisitWithin')} {insight.suggestRevisitDays} {t('svr.dayUnit')}
                      {insight.daysSinceLast !== 999 && ` (${t('svr.daysSinceLast')} ${insight.daysSinceLast} ${t('svr.dayUnit')})`}
                    </Alert>
                  </Grid>
                )}
              </Grid>
            ) : (
              <Typography variant="body2" color="text.secondary">{t('svr.insightLoadFail')}</Typography>
            )}
          </Section>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

// ─── Helper components ────────────────────────────────────────────────────────
function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
        {icon}
        <Typography variant="subtitle2" fontWeight={700} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>
          {title}
        </Typography>
      </Stack>
      {children}
      <Divider sx={{ mt: 2 }} />
    </Box>
  );
}

function InfoItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Grid item xs={6} sm={4}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{value ?? '-'}</Typography>
    </Grid>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function SiteVisitReportPage() {
  const { t } = useT();
  const { user } = useAuth();
  const isAdmin = can(user, ADMIN_ROLES);
  const isCloser = can(user, ['closer']);
  const canExport = useCanExport();
  const isManager = isAboveSales(user);
  /**
   * The server will return only this person's own visits — so say so instead of showing a blank.
   *
   * Guarded on `user` because AuthContext starts at `null` while `/auth/me` is in flight. Without
   * it, `user?.role` is undefined on the first paint, undefined is not a manager role, and every
   * reader — managers included — got a flash of a notice that was wrong for them.
   */
  const ownVisitsOnly = !!user && seesOnlyOwnVisits(user.role);
  const isMobile = useMediaQuery('(max-width:600px)');

  // Dashboard summary
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [dashDate, setDashDate] = usePageState('siteVisitReport.dashDate', todayStr());

  // Filters
  const [showFilter, setShowFilter] = usePageState('siteVisitReport.showFilter', false);
  const [filters, setFilters] = usePageState('siteVisitReport.filters', {
    from: todayStr(), to: todayStr(),
    employeeId: '', agencyId: '', status: '', province: '', agencyLevel: '', agencyType: '', closerId: '',
    workflowTemplate: '',
  });
  const [appliedFilters, setAppliedFilters] = usePageState('siteVisitReport.applied', { ...filters });

  // Report list
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const photos = useStaffPhotos();
  // The filter panel narrows on the server; this narrows the loaded page by text, before paging.
  // Searchable text only - a photo count or a GPS radius is not something anyone types.
  const { query, setQuery, filter, active: searching } = useTextFilter<ReportRow>(
    (r) => [r.agency.code, r.agency.name, r.agency.zone, r.agency.province, r.employee.name,
      r.employee.code, r.closer?.name, r.status, r.actionType, planTypeLabel(r),
      r.report?.visitType, r.report?.summary, r.note, r.callNote, r.outcome], '', 'siteVisitReport.q',
  );
  const shown = filter(rows);
  const pg = usePagination(shown, 'site-visit-report');

  // Detail dialog
  const [selected, setSelected] = useState<ReportRow | null>(null);
  const [dashRows, setDashRows] = useState<ReportRow[]>([]);
  const [kpiOpen, setKpiOpen] = useState<KpiKey | null>(null);
  const [agencyFor, setAgencyFor] = useState<{ id: string; name: string } | null>(null);
  const [noteFor, setNoteFor] = useState<ReportRow | null>(null);

  // Dropdown options
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string; position?: string }[]>([]);
  const [closers, setClosers] = useState<{ id: string; name: string; code: string }[]>([]);
  const [provinces, setProvinces] = useState<string[]>([]);

  // Current user's employee id (from AuthContext — available for all roles with an employee record)
  const myEmployeeId = user?.employee?.id ?? null;

  const loadDashboard = useCallback((d: string) => {
    api.get('/visits/report-dashboard', { params: { date: d } })
      .then((r) => setSummary(r.data))
      .catch(() => setSummary(null));
    // แถวของวันนั้นไว้ให้ popup ตอนคลิกการ์ด — ตัด appointment ออกให้ตรงกับที่ dashboard นับ
    api.get<ReportRow[]>('/visits/report', { params: { date: d } })
      .then((r) => setDashRows((r.data ?? []).filter((x) => x.sourceType !== 'appointment')))
      .catch(() => setDashRows([]));
  }, []);

  const loadReport = useCallback((f: typeof appliedFilters) => {
    setLoading(true); setError('');
    const params: Record<string, string> = {};
    if (f.from) params.from = f.from;
    if (f.to) params.to = f.to;
    if (f.employeeId) params.employeeId = f.employeeId;
    if (f.agencyId) params.agencyId = f.agencyId;
    if (f.status) params.status = f.status;
    if (f.province) params.province = f.province;
    if (f.agencyLevel) params.agencyLevel = f.agencyLevel;
    if (f.agencyType) params.agencyType = f.agencyType;
    if (f.closerId) params.closerId = f.closerId;
    if (f.workflowTemplate) params.workflowTemplate = f.workflowTemplate;
    api.get('/visits/report', { params })
      .then((r) => {
        setRows(r.data);
        const ps = [...new Set<string>(r.data.map((x: ReportRow) => x.agency.province).filter(Boolean))];
        setProvinces(ps);
      })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadDashboard(dashDate);
  }, [dashDate, loadDashboard]);

  useEffect(() => {
    if (isManager) {
      api.get('/employees').then((r) => {
        const all: { id: string; name: string; code: string; position?: string }[] = r.data;
        setEmployees(all.filter((e) => e.position === 'sales' || !e.position));
        setClosers(all.filter((e) => e.position === 'closer'));
      }).catch(() => { /* filter options only */ });
    }
  }, [isManager]);

  // For closer role: pre-set closerId filter to own employee id (locked)
  useEffect(() => {
    if (isCloser && myEmployeeId) {
      setFilters((f) => ({ ...f, closerId: myEmployeeId }));
      setAppliedFilters((f) => ({ ...f, closerId: myEmployeeId }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCloser, myEmployeeId]);

  useEffect(() => {
    loadReport(appliedFilters);
  }, [appliedFilters, loadReport]);

  const applyFilters = () => { setAppliedFilters({ ...filters }); setShowFilter(false); };
  const resetFilters = () => {
    const def = {
      from: todayStr(), to: todayStr(),
      employeeId: '', agencyId: '', status: '', province: '', agencyLevel: '', agencyType: '',
      closerId: isCloser && myEmployeeId ? myEmployeeId : '',
      workflowTemplate: '',
    };
    setFilters(def); setAppliedFilters(def);
  };

  // Sales role: no filter panel; closer: locked closerId
  const canShowFilter = isManager;
  const closerFilterLocked = isCloser && !!myEmployeeId;

  // Sale dropdown: for closer, only show their team members (backend handles this via closerId filter,
  // but for the dropdown we show all sales from the loaded list)
  const saleOptions = employees;
  const { from: _f, to: _t, ...narrowing } = appliedFilters;
  const hasNarrowingFilters = Object.entries(narrowing).some(([k, v]) => !!v && !(k === 'closerId' && closerFilterLocked));
  const noMatchState = (
    <EmptyState title={`No visit matches “${query}”`}
      message="The search looks at the agency, the sale and closer, the activity and the note or summary. It searches the visits already loaded - widen the date range to load more." />
  );
  // A person the server scopes to `self` is shown only the visits they carried out THEMSELVES, and
  // a closer carries out none — their team's sales do. So the table is empty whatever the dates
  // say, and "pick another date" sends them to turn a dial that cannot change the answer. That is
  // what this screen told a closer on 2026-11-07 while the real cause was a Role field.
  const emptyState = hasNarrowingFilters
    ? <EmptyState title="No matching visits" message="Try clearing some filters or widening the date range." />
    : ownVisitsOnly
    ? <EmptyState
        title="No visits of your own"
        message="This report shows only your own visits (and your team's, if you are set as its leader), so the date range is not what is limiting it. Managers see everyone's, and the leader set on a team sees that team's — if you lead a team, ask an admin to set you as its leader on the Team page, which is a separate field from your Position."
      />
    : <EmptyState title={t('svr.noData')} message="No visits in this date range. Pick another date, or use This Month in the filters." />;

  return (
    <Box>
      {/* ─── Title bar ─── */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={3}>
        <Typography variant="h5" fontWeight={800}>Site Visit Report</Typography>
        <Stack direction="row" spacing={1}>
          {canExport && (isAdmin || isCloser) && (
            <Tooltip title="Export CSV">
              <Button
                variant="outlined"
                size="small"
                startIcon={<Download />}
                onClick={() => exportCsv(shown)}
                disabled={rows.length === 0}
              >
                Export CSV
              </Button>
            </Tooltip>
          )}
          {canExport && (isAdmin || isCloser) && (
            <Tooltip title="Export PDF (report format)">
              <span>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Download />}
                  disabled={rows.length === 0}
                  onClick={() => {
                    const ok = openSiteVisitReport(rows, `Period: <strong>${fmtDate(filters.from)} – ${fmtDate(filters.to)}</strong> &nbsp;|&nbsp; ${rows.length} items`);
                    if (!ok) toast.warning('Please allow pop-ups to open the PDF report');
                  }}
                >
                  Export PDF
                </Button>
              </span>
            </Tooltip>
          )}
          <Tooltip title={t('svr.refresh')}>
            <IconButton aria-label={t('svr.refresh')} onClick={() => { loadDashboard(dashDate); loadReport(appliedFilters); }}>
              <Refresh />
            </IconButton>
          </Tooltip>
          {canShowFilter && (
            <Button variant="outlined" startIcon={<FilterList />} onClick={() => setShowFilter((v) => !v)}>
              {t('svr.filter')}
            </Button>
          )}
        </Stack>
      </Stack>

      {/* Above the dashboard tiles on purpose: those tiles are counted from the same scoped rows,
          so a reader who misses this reads "3 visits" as a company figure. */}
      {ownVisitsOnly && <ScopeNotice what="visits" />}

      {/* ── Section 1: Dashboard Summary ── */}
      <Paper sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography variant="subtitle1" fontWeight={700}>{t('svr.dashboardDate')}</Typography>
          <TextField type="date" size="small" value={dashDate}
            onChange={(e) => {
              const d = e.target.value;
              setDashDate(d);
              // also refilter the report list below to that day (so changing the date updates the list)
              setFilters((f) => ({ ...f, from: d, to: d }));
              setAppliedFilters((f) => ({ ...f, from: d, to: d }));
            }}
            InputLabelProps={{ shrink: true }} sx={{ width: 160 }} />
        </Stack>
        <Stack direction="row" flexWrap="wrap" gap={2}>
          <KpiCard icon={<Schedule />} label="Scheduled" value={summary?.scheduled ?? 0} color="primary.main" onClick={() => setKpiOpen('scheduled')} />
          <KpiCard icon={<CheckCircle />} label="Completed" value={summary?.completed ?? 0} color="success.main" onClick={() => setKpiOpen('completed')} />
          <KpiCard icon={<CalendarToday />} label="Confirmed" value={summary?.confirmed ?? 0} color="info.main" onClick={() => setKpiOpen('confirmed')} />
          <KpiCard icon={<Warning />} label="Overdue" value={summary?.overdue ?? 0} color="warning.main" onClick={() => setKpiOpen('overdue')} />
          <KpiCard icon={<Close sx={{ fontSize: 20 }} />} label="Cancelled" value={summary?.cancelled ?? 0} color="error.main" onClick={() => setKpiOpen('cancelled')} />
          <KpiCard icon={<Place />} label={t('svr.checkinSuccess')} value={summary?.checkinSuccess ?? 0} color="success.dark" onClick={() => setKpiOpen('checkinSuccess')} />
          <KpiCard icon={<Warning />} label="No GPS" value={summary?.checkinNeedsReview ?? 0} color="text.secondary" onClick={() => setKpiOpen('checkinNeedsReview')} />
          <KpiCard icon={<PhotoCamera />} label="Photos" value={summary?.photosUploaded ?? 0} color="secondary.main" onClick={() => setKpiOpen('photosUploaded')} />
        </Stack>
      </Paper>

      {/* ── Section 2: Filter Panel ── */}
      {canShowFilter && (
        <Collapse in={showFilter}>
          <Paper sx={{ p: 2.5, mb: 3, borderRadius: 3 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={2}>{t('svr.filterPanel')}</Typography>

            {/* Month quick-select buttons */}
            <Stack direction="row" spacing={1} mb={2}>
              <Button
                size="small" variant="outlined"
                onClick={() => setFilters((f) => ({ ...f, ...thisMonthRange() }))}
              >
                This Month
              </Button>
              <Button
                size="small" variant="outlined"
                onClick={() => setFilters((f) => ({ ...f, ...lastMonthRange() }))}
              >
                Last Month
              </Button>
            </Stack>

            <Grid container spacing={2}>
              <Grid item xs={12} sm={6} md={3}>
                <TextField fullWidth type="date" label={t('svr.from')} size="small" value={filters.from}
                  onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))}
                  InputLabelProps={{ shrink: true }} />
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <TextField fullWidth type="date" label={t('svr.to')} size="small" value={filters.to}
                  onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))}
                  InputLabelProps={{ shrink: true }} />
              </Grid>

              {/* Sale dropdown */}
              {(isAdmin || isCloser) && (
                <Grid item xs={12} sm={6} md={3}>
                  <FormControl fullWidth size="small">
                    <InputLabel>Sales</InputLabel>
                    <Select value={filters.employeeId} label="Sales"
                      onChange={(e) => setFilters((f) => ({ ...f, employeeId: e.target.value }))}>
                      <MenuItem value="">{t('svr.all')}</MenuItem>
                      {saleOptions.map((e) => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                    </Select>
                  </FormControl>
                </Grid>
              )}

              {/* Closer dropdown — admins see all closers; closer role sees self (locked) */}
              {(isAdmin || isCloser) && (
                <Grid item xs={12} sm={6} md={3}>
                  <FormControl fullWidth size="small" disabled={closerFilterLocked}>
                    <InputLabel>Closer</InputLabel>
                    <Select value={filters.closerId} label="Closer"
                      onChange={(e) => setFilters((f) => ({ ...f, closerId: e.target.value }))}>
                      <MenuItem value="">{t('svr.all')}</MenuItem>
                      {closers.map((c) => <MenuItem key={c.id} value={c.id}>{c.name} ({c.code})</MenuItem>)}
                    </Select>
                  </FormControl>
                </Grid>
              )}

              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>{t('c.status')}</InputLabel>
                  <Select value={filters.status} label={t('c.status')}
                    onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
                    <MenuItem value="">{t('svr.all')}</MenuItem>
                    {Object.entries(STATUS_LABEL_KEY).map(([k, labelKey]) => <MenuItem key={k} value={k}>{t(labelKey)}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              {/* #reporting-R1 — Template filter. Keys on the ACTUAL VisitPlan.workflowTemplate value
                  (routine_visit / call_appointment); backend ignores any other value and behaves as
                  "All". Selecting a specific template also excludes appointment-sourced rows, which
                  carry no template. */}
              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Type of report</InputLabel>
                  <Select value={filters.workflowTemplate} label="Type of report"
                    onChange={(e) => setFilters((f) => ({ ...f, workflowTemplate: e.target.value }))}>
                    <MenuItem value="">{t('svr.all')}</MenuItem>
                    {TEMPLATE_FILTERS.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>{t('ag.province')}</InputLabel>
                  <Select value={filters.province} label={t('ag.province')}
                    onChange={(e) => setFilters((f) => ({ ...f, province: e.target.value }))}>
                    <MenuItem value="">{t('svr.all')}</MenuItem>
                    {provinces.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Agency Level</InputLabel>
                  <Select value={filters.agencyLevel} label="Agency Level"
                    onChange={(e) => setFilters((f) => ({ ...f, agencyLevel: e.target.value }))}>
                    <MenuItem value="">{t('svr.all')}</MenuItem>
                    {['A', 'B', 'C', 'D'].map((l) => <MenuItem key={l} value={l}>Level {l}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <FormControl fullWidth size="small">
                  <InputLabel>Agency Type</InputLabel>
                  <Select value={filters.agencyType} label="Agency Type"
                    onChange={(e) => setFilters((f) => ({ ...f, agencyType: e.target.value }))}>
                    <MenuItem value="">{t('svr.all')}</MenuItem>
                    <MenuItem value="individual">Individual</MenuItem>
                    <MenuItem value="corporate">Corporate</MenuItem>
                    <MenuItem value="online">Online</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            </Grid>
            <Stack direction="row" spacing={1} mt={2}>
              <Button variant="contained" onClick={applyFilters}>{t('svr.search')}</Button>
              <Button variant="outlined" onClick={resetFilters}>{t('svr.reset')}</Button>
            </Stack>
          </Paper>
        </Collapse>
      )}

      {/* ── Section 3: Report Table ── */}
      <Paper sx={{ borderRadius: 3 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Typography variant="subtitle1" fontWeight={700}>
            {t('svr.visitReport')} {rows.length > 0 && `(${shown.length}${searching ? ` of ${rows.length}` : ''} ${t('svr.itemUnit')})`}
          </Typography>
          <SearchField value={query} onChange={setQuery}
            placeholder="Search agency, sale, closer or note" width={300} />
        </Stack>
        {loading && rows.length > 0 && <LinearProgress />}
        {error && <Box sx={{ px: 2 }}><LoadError what="the visit report" error={error} onRetry={() => loadReport(appliedFilters)} /></Box>}
        {isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {loading && rows.length === 0 && <ListSkeleton />}
            {!loading && !error && rows.length === 0 && emptyState}
            {!loading && !error && rows.length > 0 && shown.length === 0 && noMatchState}
            {pg.pageRows.map((r) => {
              const photoCount = (r.checkin?.photos.length ?? 0) + r.workPhotos.length;
              return (
                <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700}>{r.agency.code}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.agency.name}</Typography>
                    </Box>
                    <Chip size="small" label={t(STATUS_LABEL_KEY[r.status] ?? r.status)} color={statusColor(r.status, 'plan')} />
                  </Stack>
                  <Stack spacing={0.5} mt={1}>
                    <Typography variant="caption" color="text.secondary">{t('pl2.date')}: {formatDate(r.planDate)}</Typography>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      <Typography variant="caption" color="text.secondary">Sales:</Typography>
                      <PersonChip name={r.employee.name} photoUrl={photos.byEmployee[r.employee.id]} size={20} />
                    </Stack>
                    {isManager && (
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Typography variant="caption" color="text.secondary">Closer:</Typography>
                        <PersonChip name={r.closer?.name} size={20}
                          photoUrl={r.closer ? photos.byEmployee[r.closer.id] : undefined} />
                      </Stack>
                    )}
                    {planTypeLabel(r) && (
                      <Chip size="small" color="primary" variant="outlined" label={planTypeLabel(r)} sx={{ alignSelf: 'flex-start' }} />
                    )}
                    {r.checkin && (
                      <Typography variant="caption" color="text.secondary">
                        {t('svr.time')}: {fmtTime(r.checkin.checkinAt)}{r.checkin.checkOutAt && ` – ${fmtTime(r.checkin.checkOutAt)}`}
                      </Typography>
                    )}
                    {r.checkin?.durationMinutes != null ? (
                      <Typography variant="caption" color="text.secondary">{t('svr.duration')}: {r.checkin.durationMinutes} {t('svr.minuteUnit')}</Typography>
                    ) : null}
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                      {r.checkin && (
                        <Tooltip title={r.checkin.distanceMeters == null
                          ? 'Checked in from Appointments — no GPS recorded'
                          : `${r.checkin.distanceMeters} ${t('svr.meterUnit')}${r.checkin.withinRadius === false ? ' — outside allowed radius' : ''}`}>
                          <Chip size="small" variant="outlined"
                            icon={r.checkin.withinRadius === false
                              ? <Warning color="warning" fontSize="small" />
                              : <CheckCircle color={r.checkin.withinRadius == null ? 'disabled' : 'success'} fontSize="small" />}
                            label={r.checkin.withinRadius === false ? 'Check-in (outside radius)' : 'Check-in'} />
                        </Tooltip>
                      )}
                      {photoCount > 0 && (
                        <Chip size="small" icon={<PhotoCamera fontSize="small" />} label={`${photoCount} ${t('svr.photoUnit') || 'photos'}`} variant="outlined" />
                      )}
                      {r.report?.newLeads != null && (
                        <Chip size="small" label={`Lead: ${r.report.newLeads}`} color="success" />
                      )}
                    </Stack>
                  </Stack>
                  <Stack direction="row" justifyContent="flex-end" mt={1}>
                    <Button size="small" variant="outlined" onClick={() => setSelected(r)}>
                      {t('svr.viewDetail')}
                    </Button>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table id="site-visit-report-table" size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('pl2.date')}</TableCell>
                <TableCell>Agency</TableCell>
                <TableCell>Sales</TableCell>
                {isManager && <TableCell>Closer</TableCell>}
                <TableCell>Activity</TableCell>
                <TableCell>Template</TableCell>
                <TableCell>{t('c.status')}</TableCell>
                <TableCell align="center">{t('svr.time')}</TableCell>
                <TableCell align="center">{t('svr.duration')}</TableCell>
                <TableCell align="center">Check-in</TableCell>
                <TableCell align="center">{t('svr.photos')}</TableCell>
                <TableCell align="center">Lead</TableCell>
                <TableCell sx={{ minWidth: 220 }}>Note / Summary</TableCell>
                <TableCell align="right">{t('svr.detail')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && rows.length === 0 && <TableSkeleton cols={isManager ? 14 : 13} />}
              {!loading && !error && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isManager ? 14 : 13}>
                    {emptyState}
                  </TableCell>
                </TableRow>
              )}
              {!loading && !error && rows.length > 0 && shown.length === 0 && (
                <TableRow>
                  <TableCell colSpan={isManager ? 14 : 13}>
                    {noMatchState}
                  </TableCell>
                </TableRow>
              )}
              {pg.pageRows.map((r) => {
                const photoCount = (r.checkin?.photos.length ?? 0) + r.workPhotos.length;
                const needsCheckin = expectsCheckin(r.actionType) && !isReportOnly(r.workflowTemplate);
                const rowNote = rowSummary(r); // อย่าตั้งชื่อ summary — ชนกับ state ของ dashboard
                return (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.planDate)}</TableCell>
                    <TableCell>
                      <Box
                        onClick={() => setAgencyFor({ id: r.agency.id, name: r.agency.name })}
                        sx={{ cursor: 'pointer', '&:hover .agName': { textDecoration: 'underline' } }}>
                        <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 160 }}>
                          {r.agency.code}
                        </Typography>
                        <Typography className="agName" variant="caption" color="primary.main" noWrap
                          sx={{ display: 'block', maxWidth: 160 }}>
                          {r.agency.name}
                        </Typography>
                      </Box>
                    </TableCell>
                    <TableCell>
                      <PersonChip name={r.employee.name} photoUrl={photos.byEmployee[r.employee.id]} />
                    </TableCell>
                    {isManager && (
                      <TableCell>
                        <PersonChip name={r.closer?.name} photoUrl={r.closer ? photos.byEmployee[r.closer.id] : undefined} />
                      </TableCell>
                    )}
                    <TableCell>
                      <Chip size="small" variant="outlined" label={activityLabel(r.actionType)} />
                    </TableCell>
                    <TableCell>
                      {planTypeLabel(r)
                        ? <Chip size="small" color="primary" variant="outlined" label={planTypeLabel(r)} />
                        : <Typography variant="caption" color="text.disabled">—</Typography>}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" label={t(STATUS_LABEL_KEY[r.status] ?? r.status)} color={statusColor(r.status, 'plan')} />
                    </TableCell>
                    <TableCell align="center">
                      {r.checkin ? (
                        <Typography variant="caption">
                          {fmtTime(r.checkin.checkinAt)}
                          {r.checkin.checkOutAt && ` – ${fmtTime(r.checkin.checkOutAt)}`}
                        </Typography>
                      ) : <NotApplicable expected={needsCheckin} />}
                    </TableCell>
                    <TableCell align="center">
                      {r.checkin?.durationMinutes != null
                        ? `${r.checkin.durationMinutes} ${t('svr.minuteUnit')}`
                        : <NotApplicable expected={needsCheckin || !!r.checkin} />}
                    </TableCell>
                    <TableCell align="center">
                      {r.checkin
                        ? (
                          <Tooltip title={
                            r.checkin.distanceMeters == null
                              ? 'Checked in from Appointments — no GPS recorded'
                              : `${r.checkin.distanceMeters} ${t('svr.meterUnit')}${r.checkin.withinRadius === false ? ' — outside allowed radius' : ''}`
                          }>
                            {r.checkin.withinRadius === false
                              ? <Warning color="warning" fontSize="small" titleAccess="Checked in outside the allowed radius" />
                              : <CheckCircle
                                  color={r.checkin.withinRadius == null ? 'disabled' : 'success'}
                                  fontSize="small"
                                  titleAccess={r.checkin.withinRadius == null ? 'Checked in (no GPS recorded)' : 'Checked in within radius'}
                                />}
                          </Tooltip>
                        )
                        : <NotApplicable expected={needsCheckin} />}
                    </TableCell>
                    <TableCell align="center">
                      {photoCount > 0
                        ? <Chip size="small" icon={<PhotoCamera fontSize="small" />} label={`${photoCount} ${t('svr.photoUnit') || 'photos'}`} variant="outlined" />
                        : <NotApplicable expected={needsCheckin} />}
                    </TableCell>
                    <TableCell align="center">
                      {r.report?.newLeads != null
                        ? <Chip size="small" label={r.report.newLeads} color="success" />
                        : <Typography variant="caption" color="text.disabled">-</Typography>}
                    </TableCell>
                    <TableCell>
                      {rowNote ? (
                        <Tooltip title="Click to read the full note">
                          <Typography variant="caption" onClick={() => setNoteFor(r)} sx={{
                            display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                            overflow: 'hidden', maxWidth: 260, cursor: 'pointer',
                            '&:hover': { textDecoration: 'underline' },
                          }}>
                            {rowNote}
                          </Typography>
                        </Tooltip>
                      ) : <Typography variant="caption" color="text.disabled">-</Typography>}
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" variant="outlined" onClick={() => setSelected(r)}>
                        {t('svr.viewDetail')}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
        )}
        <TablePager {...pg.pager} />
      </Paper>

      {/* ── Section 4: Detail Dialog ── */}
      <VisitDetailDialog row={selected} onClose={() => setSelected(null)} />

      {/* Daily overview drill-down — คลิกการ์ดแล้วเห็นงานที่อยู่เบื้องหลังตัวเลข */}
      <KpiDrillDialog
        kpi={kpiOpen}
        date={dashDate}
        rows={dashRows}
        totalPhotos={summary?.photosUploaded ?? 0}
        onClose={() => setKpiOpen(null)}
        onPick={(r) => { setKpiOpen(null); setSelected(r); }}
      />

      {/* ข้อมูล Agency */}
      <AgencyCard agencyId={agencyFor?.id ?? null} onClose={() => setAgencyFor(null)} />

      {/* Note / Summary เต็ม ๆ */}
      <NoteDialog row={noteFor} onClose={() => setNoteFor(null)} />
    </Box>
  );
}

/** รายการงานเบื้องหลังตัวเลขในการ์ด Daily overview */
function KpiDrillDialog({ kpi, date, rows, totalPhotos, onClose, onPick }: {
  kpi: KpiKey | null; date: string; rows: ReportRow[]; totalPhotos: number;
  onClose: () => void; onPick: (r: ReportRow) => void;
}) {
  const { t } = useT();
  // Before the early return: a hook after `if (!kpi) return null` would run on some renders and not
  // others, which is the one way to break this.
  const photos = useStaffPhotos();
  if (!kpi) return null;
  const list = rows.filter(KPI_FILTER[kpi]);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography fontWeight={700}>{KPI_TITLE[kpi]}</Typography>
          <Typography variant="caption" color="text.secondary">
            {formatDate(date)} · {list.length} visit(s)
            {kpi === 'photosUploaded' && ` · ${totalPhotos} photo(s) in total`}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} size="small"><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {list.length === 0 ? (
          <EmptyState title="Nothing to show for this day" message="Pick another date on the daily overview." />
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Agency</TableCell>
                <TableCell>Sales</TableCell>
                <TableCell>Activity</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="center">Photos</TableCell>
                <TableCell>Note</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => onPick(r)}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{r.agency.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.agency.code}</Typography>
                  </TableCell>
                  <TableCell>
                    <PersonChip name={r.employee.name} photoUrl={photos.byEmployee[r.employee.id]} />
                  </TableCell>
                  <TableCell><Chip size="small" variant="outlined" label={activityLabel(r.actionType)} /></TableCell>
                  <TableCell><Chip size="small" label={t(STATUS_LABEL_KEY[r.status] ?? r.status)} color={statusColor(r.status, 'plan')} /></TableCell>
                  <TableCell align="center">{(r.checkin?.photos.length ?? 0) + r.workPhotos.length || '—'}</TableCell>
                  <TableCell>
                    <Typography variant="caption" sx={{
                      display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                      overflow: 'hidden', maxWidth: 240,
                    }}>
                      {rowSummary(r) || '—'}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </Box>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Note / Summary เต็ม — ในตารางถูกตัดเหลือ 2 บรรทัด */
function NoteDialog({ row, onClose }: { row: ReportRow | null; onClose: () => void }) {
  if (!row) return null;
  const Block = ({ label, value }: { label: string; value?: string | null }) =>
    value ? (
      <Box>
        <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{value}</Typography>
      </Box>
    ) : null;

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography fontWeight={700}>Note / Summary</Typography>
          <Typography variant="caption" color="text.secondary">
            {row.agency.name} · <StaffName name={row.employee.name} employeeId={row.employee.id} inline variant="caption" size={18} /> · {formatDate(row.planDate)}
          </Typography>
        </Box>
        <IconButton aria-label="Close" onClick={onClose} size="small"><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {/* #note-summary-redesign — additive detail. All fields below already ship in the
              /visits/report payload; nothing here writes or reinterprets stored data. `note` keeps
              the NEUTRAL "Note" label for every record (its historical provenance can't be reliably
              inferred), with the exact `[matrix]` placeholder rendered as empty (Block hides empties). */}
          <Block label="Discussion / Summary" value={row.report?.summary} />
          {/* #note-summary-redesign — `VisitReport.conversation` is a shared field: legacy My Day
              records used it as "Conversation"; new Visit Agency / Call-Text records use it as
              "Result / Next Action". Its historical provenance can't be reliably inferred (same
              reasoning as the neutral "Note" label), so it is labeled neutrally for ALL records. */}
          <Block label="Conversation / Result / Next Action" value={row.report?.conversation} />
          <Block label="Note" value={cleanNote(row.note)} />
          {/* #note-summary-redesign — Call / Text communication metadata (shown only when recorded). */}
          {row.communicationType && (
            <Block
              label="Communication"
              value={`${row.communicationType.charAt(0).toUpperCase()}${row.communicationType.slice(1)}${row.communicationPlatform ? ` · ${row.communicationPlatform}` : ''}${row.communicationPlatform === 'Others' && row.communicationPlatformOther ? ` (${row.communicationPlatformOther})` : ''}`}
            />
          )}
          <Block label="Recipient" value={row.report?.recipientName} />
          <Block label="Cancellation / Unable reason" value={row.checkinSkippedReason} />
          <Block label="Call note" value={row.callNote} />
          <Block label="Request details" value={row.requestDetails} />
          <Block label="Problems" value={row.report?.problems} />
          <Block label="Action plan" value={row.report?.actionPlan} />
          {(row.conversationLogs ?? []).length > 0 && (
            <Box>
              <Divider sx={{ mb: 1 }}><Typography variant="caption" color="text.secondary">Conversation log</Typography></Divider>
              <Stack spacing={1}>
                {(row.conversationLogs ?? []).map((c) => (
                  <Paper key={c.id} variant="outlined" sx={{ p: 1 }}>
                    <Typography variant="caption" color="text.secondary">
                      <StaffName name={c.authorName} userId={c.authorId} inline variant="caption" size={18} /> · {formatDate(c.createdAt)}
                    </Typography>
                    {c.topic && <Typography variant="body2" fontWeight={600}>{c.topic}</Typography>}
                    {c.details && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{c.details}</Typography>}
                    {c.result && <Typography variant="caption" color="text.secondary">Result: {c.result}</Typography>}
                    {c.nextAction && <Typography variant="caption" color="text.secondary" display="block">Next: {c.nextAction}</Typography>}
                  </Paper>
                ))}
              </Stack>
            </Box>
          )}
          {!rowSummary(row) && (row.conversationLogs ?? []).length === 0 && (
            <Typography color="text.secondary">No note was recorded for this visit.</Typography>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
