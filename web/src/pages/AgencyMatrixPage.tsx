import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Box, Typography, Paper, Stack, TextField, MenuItem, Button, IconButton, Chip,
  Dialog, DialogTitle, DialogContent, DialogActions, CircularProgress, Alert,
  ToggleButtonGroup, ToggleButton, Divider, useMediaQuery, Tooltip,
  Table, TableHead, TableBody, TableRow, TableCell, TableContainer, Checkbox, FormControlLabel,
} from '@mui/material';
import {
  Refresh, MyLocation, CameraAlt, UploadFile, Delete, SwapHoriz, Phone, Check, Close, EventRepeat as EventRepeatIcon, Lock, Search,
  ChevronLeft, ChevronRight, CalendarMonth as CalendarMonthIcon, ManageSearch, History as HistoryIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { useRealtime } from '../realtime/realtime';
import { useAuth } from '../auth/AuthContext';
import { orderTemplates, isTemplateActive, COMING_SOON_LABEL } from '../constants/templates';
import CameraCapture from '../components/CameraCapture';
import CallOrTextChoice from '../components/CallOrTextChoice';
import { CALL_TEXT_TEMPLATE, CallOrText } from '../utils/callOrText';
import AgencyInfoDialog from '../components/AgencyInfoDialog';
import AddAgencyDialog from '../components/AddAgencyDialog';
import { confirmAction } from '../components/confirm';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { FollowHeading, FollowLines, NOT_ON_LIST, RowStandingChip, type StandingRow, isFollowRow, standingSearchText } from '../components/MatrixRowStanding';
import { ListSkeleton } from '../components/Skeletons';
import { OFFICE_PURPOSES } from '../constants/purposes';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { usePageState } from '../hooks/usePageState';
import { formatDate, formatDateTime } from '../utils/format';
import { businessToday, monthRange, shiftYmd } from '../utils/today';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import SearchField from '../components/SearchField';
import AgencyCard from '../components/AgencyCard';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import { textMatches } from '../utils/textMatch';
import { MATRIX_META, MATRIX_TYPES, type MatrixActType } from '../utils/matrixActivity';
import {
  OnboardingDayLine, OnboardingDayMark, OnboardingLegend, OnboardingRowChip, onboardingIndex, type MatrixOnboarding,
} from '../components/matrix/OnboardingOnMatrix';

// The letters and colours are shared with the Activity Calendar (owner, 2026-12-15), so the two
// pages paint the same activity the same way - utils/matrixActivity.ts.
type ActType = MatrixActType;
const TYPES: ActType[] = MATRIX_TYPES;
const META: Record<ActType, { code: string; label: string; color: string }> = MATRIX_META;
// อธิบายความหมายของแต่ละช่องตอน hover (ลำดับงาน: Plan → Call → Visit)
const TIP: Record<ActType, string> = {
  plan: 'P = Plan Created — a visit to the agency is planned',
  call: 'C = Call / Text — record a call or text with the agency',
  line: 'L = LINE Completed — talked or arranged a meeting over LINE',
  visit: 'V = Visit Agency Completed — Sales visited the agency',
  visit_us: 'U = Visit Us Completed — the agency visited the project',
  bring_customer: 'B = Bring Customer — the agency brought a customer in',
  event: 'E = Event — an activity or event together with the agency',
  other: 'O = Other — any other activity',
};
const DOW_TH = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

// standing / sellers / follow: whose agency the row is (2026-12-27, components/MatrixRowStanding.tsx)
interface Agency extends StandingRow { id: string; code: string; name: string; phone: string | null; latitude: number | null; longitude: number | null; isFocus?: boolean; gradeRelationship?: string | null; officeType?: string | null }

// ประเภทสำนักงานของ agency — โชว์ต่อท้ายเบอร์ + สรุปรวมบนหัวตาราง
const OFFICE_META: Record<string, { label: string; color: string }> = {
  physical_office: { label: 'Office', color: '#16A34A' },
  booth: { label: 'Booth', color: '#D97706' },
  non_physical: { label: 'Non-office', color: '#64748B' },
  none: { label: 'n/a', color: '#CBD5E1' },
};
const officeKey = (t?: string | null) => (t && OFFICE_META[t] ? t : 'none');
interface Day { date: string; dow: number; dom: number }
interface PreCheckItemSaved {
  done: boolean; photoUrl: string | null;
  forOurProject?: boolean | null; note?: string | null; placeType?: string | null;
}
interface PreCheckSaved { [k: string]: PreCheckItemSaved | string | null }
interface Mark {
  id: string; agencyId: string; date: string; activityType: ActType; status: string;
  note?: string | null; reason?: string | null; purpose?: string | null; customerName?: string | null;
  tags?: string[]; recordedAt?: string | null;
  hasPhoto?: boolean; photoUrl?: string | null; latitude?: number | null; longitude?: number | null; substituteForId?: string | null;
  preCheck?: PreCheckSaved | null;
  visitPlanId?: string | null; // #visit-agency-redesign — set for Plan/Visit cells → open the workflow
  taskId?: string | null; // a task given under this agency (2026-12-05) → the cell opens the task
  /** Done with no plan made before it (2026-12-09) — the server decides; see agency-matrix.rules.ts. */
  unplanned?: boolean;
  /**
   * The agency's other seller's done work (2026-12-22: a visit by either seller shows on the Matrix
   * of both) — who did it. Read-only: the cell shows who, and a click opens nothing.
   */
  by?: { id: string; name: string; seat?: 'main' | 'co' | null } | null;
}

// #12 — ONE shared master Purpose list (17 items) used across Plan / Call / LINE / Visit Agency,
// AND (routine-visit-redesign) the Routine Visit workflow's Plan stage — see constants/purposes.ts.
// Customer-transaction purposes (Buy condo, Sign contract, ...) live in the Office Visit flow (officeVisits.PURPOSES).

// ตรวจ 3 ข้อก่อนวางแผน (P) — แต่ละข้อมีเงื่อนไขไม่เหมือนกัน
const PRE_CHECK_LABELS: Record<string, string> = { ads: 'Ads', promotion: 'Promotion', openClose: 'Open / Close' };
const PROMO_NOTE_MAX = 500;
type PreState = {
  ads: { answer: boolean | null; forOurProject: boolean | null; file: File | null };
  promotion: { answer: boolean | null; note: string; file: File | null };
  openClose: { answer: boolean | null; placeType: 'office' | 'booths' | null; file: File | null };
};
const EMPTY_PRE: PreState = {
  ads: { answer: null, forOurProject: null, file: null },
  promotion: { answer: null, note: '', file: null },
  openClose: { answer: null, placeType: null, file: null },
};

/** ตอบ Yes/No แบบ checkbox 2 ช่อง — กดซ้ำที่ช่องเดิม = ล้างคำตอบ */
function YesNo({ value, onChange }: { value: boolean | null; onChange: (v: boolean | null) => void }) {
  return (
    <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 0.25 }}>
      <FormControlLabel label="Yes"
        control={<Checkbox size="small" checked={value === true}
          onChange={() => onChange(value === true ? null : true)} />} />
      <FormControlLabel label="No"
        control={<Checkbox size="small" checked={value === false}
          onChange={() => onChange(value === false ? null : false)} />} />
    </Stack>
  );
}

/** ปุ่มแนบรูป + พรีวิว */
function PhotoPick({ file, onPick, label, required }:
  { file: File | null; onPick: (f: File | null) => void; label: string; required?: boolean }) {
  return (
    <>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.75 }}>
        <Button size="small" component="label" startIcon={<CameraAlt />}
          variant={file ? 'outlined' : required ? 'contained' : 'outlined'}
          color={file ? 'inherit' : required ? 'warning' : 'primary'}>
          {file ? 'Change photo' : label}
          <input type="file" accept="image/*" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPick(f); }} />
        </Button>
        {file && (
          <>
            <Typography variant="caption" color="success.main">✓ attached</Typography>
            <Button size="small" color="inherit" onClick={() => onPick(null)}>Remove</Button>
          </>
        )}
      </Stack>
      {file && (
        <Box component="img" src={URL.createObjectURL(file)}
          sx={{ mt: 1, width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 1 }} />
      )}
    </>
  );
}

// Follow-up flag tags shown under Evidence
const TAG_OPTIONS: { key: string; label: string; color: 'error' | 'warning' | 'info' }[] = [
  { key: 'need_answer', label: 'NEED ANS', color: 'error' },
  { key: 'need_contract', label: 'NEED CONTRACT', color: 'warning' },
  { key: 'report', label: 'REPORT', color: 'info' },
];
interface MatrixResp {
  employee: { id: string; name: string; code: string }; days: Day[]; agencies: Agency[]; marks: Mark[];
  unplannedCount?: number; onboarding?: MatrixOnboarding | null;
}
const TAG_LABEL: Record<string, string> = Object.fromEntries(TAG_OPTIONS.map((t) => [t.key, t.label]));
interface Emp { id: string; name: string; code: string; position?: string }

// Today where the business is. Not `toISOString()`, which is UTC and cuts the day at 07:00 here.
const todayStr = () => businessToday();

function getGps(): Promise<{ latitude: number; longitude: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  });
}

export default function AgencyMatrixPage() {
  const { user } = useAuth();
  const mgrRoles = ['manager', 'super_admin', 'admin', 'closer'];
  // Picks a seller: management anybody, a closer their team (the server sends only those).
  const isManager = can(user, mgrRoles);
  // Changes a day after it has passed: management only — a closer is held to it like the team (2026-12-09).
  const isMgmt = can(user, ADMIN_ROLES);

  const [employees, setEmployees] = useState<Emp[]>([]);
  const [employeeId, setEmployeeId] = usePageState('matrix.seller', '');
  const [start, setStart] = usePageState('matrix.start', todayStr());
  const [half, setHalf] = usePageState('matrix.half', 0); // 0 = days 1-10, 1 = days 11-20
  const [data, setData] = useState<MatrixResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // load seller list by permission (manager=everyone, closer=team) — RBAC from backend
  useEffect(() => {
    if (!isManager) return;
    api.get<Emp[]>('/agency-matrix/sellers').then((r) => setEmployees(r.data)).catch(() => {});
  }, [isManager]);

  const load = useCallback(() => {
    setLoading(true); setError('');
    const params: Record<string, string | number> = { start, days: 20 };
    if (isManager && employeeId) params.employeeId = employeeId;
    api.get<MatrixResp>('/agency-matrix', { params })
      .then((r) => { setData(r.data); if (isManager && !employeeId) setEmployeeId(r.data.employee.id); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  }, [start, employeeId, isManager]);

  useEffect(() => { load(); }, [load]);

  /** Where the shown seller sits in the list the dropdown offers, or -1 while it is still arriving. */
  const sellerIndex = employees.findIndex((e) => e.id === employeeId);
  /** Move one seller along that same list, staying inside it. */
  const stepSeller = (by: number) => {
    if (sellerIndex < 0) return;
    const next = employees[sellerIndex + by];
    if (next) setEmployeeId(next.id);
  };
  // real-time: refetch when mark/plan/visit changes from another device
  useRealtime(['matrix', 'plans', 'visits', 'appointments'], load);

  // mark lookup: key agencyId|date|type
  const markMap = useMemo(() => {
    const m = new Map<string, Mark>();
    for (const mk of data?.marks ?? []) m.set(`${mk.agencyId}|${mk.date}|${mk.activityType}`, mk);
    return m;
  }, [data]);

  const daysSlice = useMemo(() => (data?.days ?? []).slice(half * 10, half * 10 + 10), [data, half]);
  // the seller's onboardings, beside the letters (components/matrix/OnboardingOnMatrix.tsx)
  const onb = useMemo(() => onboardingIndex(data?.onboarding), [data]);

  /**
   * The search box over the grid (owner, 2026-12-09: "search box with any key words or agency name
   * finder"). Every word must be found — in the agency's name, code, phone or office type, or in
   * anything written on its cells in these twenty days (report, customer, purpose, reason, tags).
   * Older days are the history search's job, which asks the server.
   */
  const [query, setQuery] = usePageState('matrix.q', '');
  const [onlyUnplanned, setOnlyUnplanned] = usePageState('matrix.unplanned', false);
  // a step of the history (owner, 2026-12-26): Back closes it, Back from an agency opened out of it reopens it
  const [historyOpen, setHistoryOpen] = usePageState('matrix.historyOpen', false, { step: true });
  const shownAgencies = useMemo(() => {
    const all = data?.agencies ?? [];
    if (!query.trim() && !onlyUnplanned) return all;
    const byAgency = new Map<string, Mark[]>();
    for (const mk of data?.marks ?? []) byAgency.set(mk.agencyId, [...(byAgency.get(mk.agencyId) ?? []), mk]);
    return all.filter((ag) => {
      const mks = byAgency.get(ag.id) ?? [];
      if (onlyUnplanned && !mks.some((m) => m.unplanned)) return false;
      return textMatches([
        ag.name, ag.code, ag.phone, OFFICE_META[officeKey(ag.officeType)].label, ...standingSearchText(ag),
        ...mks.flatMap((m) => [m.note, m.customerName, m.purpose, m.reason, ...(m.tags ?? []).map((t) => TAG_LABEL[t] ?? t)]),
      ], query);
    });
  }, [data, query, onlyUnplanned]);
  const unplannedCount = data?.unplannedCount ?? (data?.marks ?? []).filter((m) => m.unplanned).length;
  const hasPartnerCells = useMemo(() => (data?.marks ?? []).some((m) => m.by), [data]);
  const filtering = !!query.trim() || onlyUnplanned;

  // สรุปว่า agency ในตารางนี้เป็นสำนักงานแบบไหนบ้าง — โชว์ในช่องว่างใต้หัว "Agency"
  // The seller's own agencies only; the rows that are not on their list are counted apart (2026-12-27).
  const officeSummary = useMemo(() => {
    const c: Record<string, number> = { physical_office: 0, booth: 0, non_physical: 0, none: 0 };
    for (const a of data?.agencies ?? []) if (!isFollowRow(a)) c[officeKey(a.officeType)] += 1;
    return c;
  }, [data]);
  const followCount = useMemo(() => (data?.agencies ?? []).filter(isFollowRow).length, [data]);
  const shownFollow = useMemo(() => shownAgencies.filter(isFollowRow).length, [shownAgencies]);
  /** The first row on screen that is not on the seller's list: the heading goes over it. */
  const followStartsAt = (ri: number) => isFollowRow(shownAgencies[ri]) && (ri === 0 || !isFollowRow(shownAgencies[ri - 1]));

  // ─── mobile view: pick a day → agency list ───
  const isMobile = useMediaQuery('(max-width:600px)');
  const [mobileDay, setMobileDay] = usePageState('matrix.day', '');
  const selDay = useMemo(() => {
    const days = data?.days ?? [];
    return days.find((d) => d.date === mobileDay) ?? days.find((d) => d.date === todayStr()) ?? days[0];
  }, [data, mobileDay]);

  // ─── cell dialog ───
  const [cell, setCell] = useState<{ agency: Agency; day: Day; type: ActType } | null>(null);
  const [infoAgencyId, setInfoAgencyId] = useState<string | null>(null);
  const nav = useNavigate();

  // #visit-agency-redesign — click routing: an existing, non-cancelled Plan/Visit cell OPENS the
  // existing VisitPlan workflow (never a duplicate); everything else opens the cell dialog (empty
  // Plan → template selection; cancelled cell → reason view; other activity types → record dialog).
  const openCell = (agency: Agency, day: Day, type: ActType, mk?: Mark) => {
    // the other seller's work (2026-12-22) is theirs: its tooltip says who, and a click changes nothing
    if (mk?.by) return;
    // a task given under this agency opens the task: details, conversation, history (2026-12-05)
    if (mk?.taskId) {
      nav(`/management/tasks/${mk.taskId}`);
      return;
    }
    // #call-text-redesign — a 'call' cell is navigable only when it's backed by a Call/Text workflow
    // plan (the backend attaches visitPlanId only in that case; direct call_followup cells stay null).
    // A plan reported as Agency Visit, Old Customer, Orientation ... (2026-12-08) carries its id on a
    // U / B / O cell, so whenever the server gives one, that is the report to open.
    if (mk?.visitPlanId && mk.status !== 'cancelled') {
      nav(`/visits/${mk.visitPlanId}`);
      return;
    }
    setCell({ agency, day, type });
  };

  return (
    <Box sx={{ p: { xs: 1, md: 2.5 } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} mb={1.5}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Agency Activity Matrix</Typography>
          <Typography variant="body2" color="text.secondary">
            20-working-day activity calendar — click a cell to log a report with GPS/photo
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
          {/* Find an agency or anything written on these twenty days; older days are in History. */}
          <SearchField value={query} onChange={setQuery} width={220}
            placeholder="Search agency or any keyword" />
          <Tooltip title="Search past activities — any keyword, any agency, up to a year back">
            <Button size="small" variant="outlined" startIcon={<ManageSearch />} onClick={() => setHistoryOpen(true)}
              disabled={!data}>
              History
            </Button>
          </Tooltip>
          {/*
            Stepping between sellers (owner, 2026-10-05). The grid is one seller by twenty working
            days, so comparing people means looking at them one after another. The dropdown was the
            only way through and it costs two clicks and a hunt for the name each time; these step
            through the same list in the order it already has, and say where you are in it.
          */}
          {isManager && (
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Tooltip title="Previous sale">
                <span>
                  <IconButton size="small" aria-label="Previous sale" onClick={() => stepSeller(-1)}
                    disabled={loading || sellerIndex <= 0}>
                    <ChevronLeft />
                  </IconButton>
                </span>
              </Tooltip>
              <TextField select size="small" value={employeeId}
                label={<span className="notranslate" translate="no">Sale</span>}
                onChange={(e) => setEmployeeId(e.target.value)} sx={{ minWidth: 160 }}
                helperText={employees.length ? `${sellerIndex + 1} / ${employees.length}` : undefined}>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}><span className="notranslate" translate="no">{e.name}</span></MenuItem>)}
              </TextField>
              <Tooltip title="Next sale">
                <span>
                  <IconButton size="small" aria-label="Next sale" onClick={() => stepSeller(1)}
                    disabled={loading || sellerIndex < 0 || sellerIndex >= employees.length - 1}>
                    <ChevronRight />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          )}
          <TextField size="small" type="date" label="Start date" value={start}
            onChange={(e) => setStart(e.target.value)} InputLabelProps={{ shrink: true }} />
          {/*
            Into the staff calendar, on the window being looked at (owner, stage 2 — "all plans and
            activities, linked to the staff calendar"). It carries the start date across, so the
            calendar opens on this period rather than jumping to today.
          */}
          <Tooltip title="Open the staff calendar on this period">
            <span>
              <IconButton aria-label="Open the staff calendar"
                onClick={() => nav(`/staff-calendar?date=${start}`)}>
                <CalendarMonthIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Refresh">
            <span><IconButton onClick={load} disabled={loading} aria-label="Refresh"><Refresh /></IconButton></span>
          </Tooltip>
        </Stack>
      </Stack>

      {/* legend + half toggle */}
      <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center" mb={1.5}>
        {TYPES.map((t) => (
          <Chip key={t} size="small" className="notranslate" translate="no" label={`${META[t].code} · ${META[t].label}`}
            sx={{ bgcolor: META[t].color, color: t === 'visit_us' ? '#000' : '#fff', fontWeight: 700 }} />
        ))}
        {/*
          Activities done without a plan (owner, 2026-12-09: "show if any new activities been make
          withouht plan for the seller user"), on the days loaded. The server decides which: a mark
          recorded with no P, plan, appointment or task for that agency and day made before it.
          Clicking it shows only the agencies that have one; each such cell carries the amber dot.
        */}
        {data && (
          <Tooltip title={unplannedCount
            ? 'Done with no plan made before it for that agency and day. Click to show only those agencies; each such cell has an amber dot.'
            : 'Every activity on these days had a plan made before it.'}>
            <Chip size="small" icon={<Box component="span" sx={unplannedDot} />}
              label={unplannedCount ? `${unplannedCount} ${unplannedCount === 1 ? 'activity' : 'activities'} without a plan` : 'No activity without a plan'}
              color={unplannedCount ? 'warning' : 'default'} variant={onlyUnplanned ? 'filled' : 'outlined'}
              onClick={unplannedCount || onlyUnplanned ? () => setOnlyUnplanned((v) => !v) : undefined}
              onDelete={onlyUnplanned ? () => setOnlyUnplanned(false) : undefined}
              sx={{ fontWeight: 700, '& .MuiChip-icon': { ml: 0.75 } }} />
          </Tooltip>
        )}
        {/* The agency's other seller's done work on these days (2026-12-22): faded, dashed, read-only. */}
        {hasPartnerCells && (
          <Tooltip title="Done by the agency's other seller (its main seller or co-seller). Faded with a dashed border and read-only — hover a cell to see who.">
            <Chip size="small" variant="outlined" label="Dashed = done by the other seller"
              sx={{ fontWeight: 700, borderStyle: 'dashed' }} />
          </Tooltip>
        )}
        {!!data?.onboarding?.rows.length && <OnboardingLegend />}
        <Box flex={1} />
        {!isMobile && (
          <ToggleButtonGroup size="small" exclusive value={half} onChange={(_, v) => v != null && setHalf(v)}>
            <ToggleButton value={0}>Days 1-10</ToggleButton>
            <ToggleButton value={1}>Days 11-20</ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>

      {error && data && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {loading && !data ? (
        <Paper variant="outlined" sx={{ borderRadius: 2 }}><ListSkeleton rows={8} /></Paper>
      ) : error && !data ? (
        <LoadError what="the activity matrix" error={error} onRetry={load} />
      ) : data && isMobile && selDay ? (
        <Box className="notranslate" translate="no">
          {/* day selector (horizontal scroll) */}
          <Box sx={{ display: 'flex', gap: 0.6, overflowX: 'auto', pb: 1, mb: 1.5, '&::-webkit-scrollbar': { display: 'none' } }}>
            {data.days.map((d) => {
              const sel = d.date === selDay.date;
              const wknd = d.dow === 0 || d.dow === 6;
              return (
                <Box key={d.date} onClick={() => setMobileDay(d.date)}
                  sx={{ flexShrink: 0, minWidth: 46, textAlign: 'center', py: 0.7, borderRadius: 2, cursor: 'pointer',
                    border: '1px solid', borderColor: sel ? 'primary.main' : 'divider',
                    bgcolor: sel ? 'primary.main' : wknd ? 'action.hover' : 'background.paper',
                    color: sel ? '#fff' : 'text.primary' }}>
                  <Box sx={{ fontWeight: 800, fontSize: 16, lineHeight: 1 }}>{d.dom}</Box>
                  <Box sx={{ fontSize: 10, opacity: 0.75 }}>{DOW_TH[d.dow]}</Box>
                </Box>
              );
            })}
          </Box>

          {/* สรุปประเภทสำนักงาน — บนมือถือไม่มีหัวตาราง จึงวางไว้เหนือรายการ */}
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
            {(['physical_office', 'booth', 'non_physical', 'none'] as const).map((k) => (
              <Box key={k} sx={{
                display: 'flex', alignItems: 'center', gap: 0.4,
                px: 0.8, py: 0.3, borderRadius: 1,
                border: '1px solid', borderColor: 'divider',
                opacity: officeSummary[k] ? 1 : 0.5,
              }}>
                <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: OFFICE_META[k].color }} />
                <Typography variant="caption" color="text.secondary" fontWeight={700}>{OFFICE_META[k].label}</Typography>
                <Typography variant="caption" fontWeight={800}>{officeSummary[k]}</Typography>
              </Box>
            ))}
            {followCount > 0 && (
              <Box title="Agencies another seller looks after, here to follow up a task" sx={{
                display: 'flex', alignItems: 'center', gap: 0.4, px: 0.8, py: 0.3, borderRadius: 1, border: '1px solid #FCD34D', bgcolor: '#FEF3C7',
              }}>
                <Typography variant="caption" fontWeight={700} sx={{ color: '#B45309' }}>{NOT_ON_LIST}</Typography>
                <Typography variant="caption" fontWeight={800} sx={{ color: '#B45309' }}>{followCount}</Typography>
              </Box>
            )}
          </Stack>

          {/* agency list for the selected day */}
          <Stack spacing={1}>
            {shownAgencies.map((ag, ri) => (
              <Fragment key={ag.id}>
              {followStartsAt(ri) && <FollowHeading count={shownFollow} />}
              <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2, ...(isFollowRow(ag) ? { borderColor: '#FCD34D', bgcolor: '#FFFBEB' } : {}) }}>
                <Box minWidth={0} mb={0.9}>
                  <Typography variant="body2" fontWeight={700} noWrap sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                    onClick={() => setInfoAgencyId(ag.id)}>{ri + 1}. {ag.name}{ag.isFocus ? ' ⭐' : ''}</Typography>
                  <Stack direction="row" alignItems="center" spacing={0.75}>
                    {ag.phone && <Typography component="a" href={`tel:${ag.phone}`} variant="caption" color="primary" sx={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 0.3 }}><Phone sx={{ fontSize: 12 }} />{ag.phone}</Typography>}
                    <Box component="span" sx={{
                      px: 0.6, py: '1px', borderRadius: 0.7, fontSize: 10, fontWeight: 800,
                      color: '#fff', bgcolor: OFFICE_META[officeKey(ag.officeType)].color,
                    }}>
                      {OFFICE_META[officeKey(ag.officeType)].label}
                    </Box>
                    <RowStandingChip row={ag} />
                  </Stack>
                  <FollowLines row={ag} onChanged={load} />
                  <OnboardingDayLine cell={onb.cells.get(`${ag.id}|${selDay.date}`)} row={onb.rows.get(ag.id)} />
                </Box>
                <Stack direction="row" spacing={0.6}>
                  {TYPES.map((t) => {
                    const mk = markMap.get(`${ag.id}|${selDay.date}|${t}`);
                    return (
                      <PartnerTip key={t} mk={mk} t={t}>
                        <Box onClick={() => openCell(ag, selDay, t, mk)}
                          role="button" aria-label={`${META[t].label}: ${mk?.by ? partnerTip(mk, t) : mk ? mk.status : 'no record'}${mk?.hasPhoto ? ', with photo' : ''}${mk?.unplanned ? ', done without a plan' : ''}`}
                          sx={{ flex: 1, textAlign: 'center', py: 1, borderRadius: 1.5, cursor: 'pointer', fontWeight: 800, fontSize: 14,
                            position: 'relative', border: '1px solid', borderColor: 'divider',
                            ...(mk ? cellStyle(mk, t) : { color: META[t].color }) }}>
                          {mk ? <CellFace mk={mk} t={t} /> : META[t].code}
                        </Box>
                      </PartnerTip>
                    );
                  })}
                </Stack>
              </Paper>
              </Fragment>
            ))}
            {data.agencies.length > 0 && shownAgencies.length === 0 && (
              <EmptyState title="No agency matches" message="Nothing on these days matches the search. Try History for older days."
                onCreate={() => { setQuery(''); setOnlyUnplanned(false); }} createLabel="Clear search" />
            )}
            {data.agencies.length === 0 && (
              <EmptyState title="No agencies assigned yet"
                message={isManager ? 'Choose another sales rep, or assign agencies from the Agency List.' : 'Agencies assigned to you will appear here.'} />
            )}
          </Stack>
        </Box>
      ) : data && (
        <Paper variant="outlined" sx={{ overflow: 'auto', borderRadius: 2 }}>
          <Box component="table" className="notranslate" translate="no" sx={{ borderCollapse: 'separate', borderSpacing: 0, width: 'max-content', minWidth: '100%' }}>
            <thead>
              {/* day header row */}
              <Box component="tr">
                <Box component="th" sx={{ ...stickyHead, left: 0, zIndex: 5, minWidth: 210, textAlign: 'left', px: 1.5 }}>
                  Agency <span style={{ color: '#888', fontWeight: 400 }}>({filtering ? `${shownAgencies.length} of ${data.agencies.length}` : data.agencies.length})</span>
                </Box>
                {daysSlice.map((d) => {
                  const wknd = d.dow === 0 || d.dow === 6;
                  return (
                    <Box component="th" key={d.date} colSpan={TYPES.length}
                      sx={{ ...stickyHead, top: 0, borderLeft: '2px solid', borderLeftColor: 'divider', bgcolor: wknd ? 'action.hover' : 'background.paper' }}>
                      <div style={{ fontWeight: 800 }}>{d.dom}</div>
                      <div style={{ fontSize: 10, color: '#888' }}>{DOW_TH[d.dow]}</div>
                    </Box>
                  );
                })}
              </Box>
              {/* P C V U B sub-header */}
              <Box component="tr">
                <Box component="th" sx={{ ...stickyHead, left: 0, zIndex: 5, top: 44, px: 1, py: 0.5, textAlign: 'left' }}>
                  <Stack direction="row" spacing={0.4} flexWrap="wrap" useFlexGap>
                    {(['physical_office', 'booth', 'non_physical', 'none'] as const).map((k) => (
                      <Tooltip key={k} title={`${OFFICE_META[k].label}: ${officeSummary[k]} agency(s)`}>
                        <Box sx={{
                          display: 'flex', alignItems: 'center', gap: 0.35,
                          px: 0.6, py: '1px', borderRadius: 0.7,
                          border: '1px solid', borderColor: 'divider',
                          opacity: officeSummary[k] ? 1 : 0.45,
                        }}>
                          <Box sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: OFFICE_META[k].color }} />
                          <Box component="span" sx={{ fontSize: 9.5, fontWeight: 700, color: 'text.secondary' }}>
                            {OFFICE_META[k].label}
                          </Box>
                          <Box component="span" sx={{ fontSize: 10, fontWeight: 800 }}>{officeSummary[k]}</Box>
                        </Box>
                      </Tooltip>
                    ))}
                    {followCount > 0 && (
                      <Tooltip title={`${NOT_ON_LIST}: ${followCount} agency(s) another seller looks after, here to follow up a task`}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.35, px: 0.6, py: '1px', borderRadius: 0.7, border: '1px solid #FCD34D', bgcolor: '#FEF3C7' }}>
                          <Box component="span" sx={{ fontSize: 9.5, fontWeight: 700, color: '#B45309' }}>{NOT_ON_LIST}</Box>
                          <Box component="span" sx={{ fontSize: 10, fontWeight: 800, color: '#B45309' }}>{followCount}</Box>
                        </Box>
                      </Tooltip>
                    )}
                  </Stack>
                </Box>
                {daysSlice.map((d) => TYPES.map((t, i) => (
                  <Box component="th" key={d.date + t}
                    sx={{ ...stickyHeadSub, top: 44, borderLeft: i === 0 ? '2px solid' : '1px solid', borderLeftColor: 'divider', color: META[t].color }}>
                    <Tooltip title={TIP[t]} arrow><span>{META[t].code}</span></Tooltip>
                  </Box>
                )))}
              </Box>
            </thead>
            <tbody>
              {shownAgencies.map((ag, ri) => (
                <Fragment key={ag.id}>
                {followStartsAt(ri) && (
                  <Box component="tr">
                    <Box component="td" colSpan={1 + daysSlice.length * TYPES.length} sx={{ p: 0, borderTop: '2px solid #FCD34D', bgcolor: '#FFFBEB' }}>
                      <Box sx={{ position: 'sticky', left: 0, display: 'inline-block', px: 1.5 }}><FollowHeading count={shownFollow} /></Box>
                    </Box>
                  </Box>
                )}
                <Box component="tr" sx={{ '&:hover td': { bgcolor: 'action.hover' } }}>
                  <Box component="td" sx={{ ...stickyCell, left: 0, ...(isFollowRow(ag) ? { bgcolor: '#FFFBEB' } : {}) }}>
                    {/* คลิกชื่อ = เปิดข้อมูล agency (ดู/แก้ไข) — ไม่ไปชนกับการคลิกช่องในตาราง */}
                    <Typography variant="body2" fontWeight={600} noWrap sx={{ maxWidth: 200, cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                      onClick={() => setInfoAgencyId(ag.id)}>
                      {ri + 1}. {ag.name}{ag.isFocus ? ' ⭐' : ''}
                    </Typography>
                    <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mt: 0.1 }}>
                      {ag.phone && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.3 }}>
                          <Phone sx={{ fontSize: 11 }} />{ag.phone}
                        </Typography>
                      )}
                      <Box component="span" sx={{
                        px: 0.6, py: '1px', borderRadius: 0.7, fontSize: 9.5, fontWeight: 800, whiteSpace: 'nowrap',
                        color: '#fff', bgcolor: OFFICE_META[officeKey(ag.officeType)].color,
                      }}>
                        {OFFICE_META[officeKey(ag.officeType)].label}
                      </Box>
                      <RowStandingChip row={ag} />
                    </Stack>
                    <FollowLines row={ag} compact onChanged={load} />
                    {onb.rows.get(ag.id) && <Box sx={{ mt: 0.25 }}><OnboardingRowChip row={onb.rows.get(ag.id)!} /></Box>}
                  </Box>
                  {daysSlice.map((d) => TYPES.map((t, i) => {
                    const mk = markMap.get(`${ag.id}|${d.date}|${t}`);
                    return (
                      <PartnerTip key={d.date + t} mk={mk} t={t}>
                        <Box component="td"
                          onClick={() => openCell(ag, d, t, mk)}
                          aria-label={`${ag.name}, day ${d.dom}, ${META[t].label}: ${mk?.by ? partnerTip(mk, t) : mk ? mk.status : 'no record'}${mk?.tags?.length ? ', has follow-up tags' : ''}${mk?.unplanned ? ', done without a plan' : ''}`}
                          sx={{ ...cellBase, position: 'relative', borderLeft: i === 0 ? '2px solid' : '1px solid', borderLeftColor: 'divider', ...cellStyle(mk, t) }}>
                          {mk && <CellFace mk={mk} t={t} />}
                          {mk?.tags && mk.tags.length > 0 && (
                            <Box title="Has follow-up tags" sx={{ position: 'absolute', top: 1, right: 1, width: 6, height: 6, borderRadius: '50%', bgcolor: 'error.main' }} />
                          )}
                          {i === 0 && onb.cells.get(`${ag.id}|${d.date}`) && (
                            <OnboardingDayMark cell={onb.cells.get(`${ag.id}|${d.date}`)!} row={onb.rows.get(ag.id)} />
                          )}
                        </Box>
                      </PartnerTip>
                    );
                  }))}
                </Box>
                </Fragment>
              ))}
              {data.agencies.length > 0 && shownAgencies.length === 0 && (
                <Box component="tr"><Box component="td" colSpan={1 + daysSlice.length * TYPES.length} sx={{ p: 0 }}>
                  <EmptyState title="No agency matches" message="Nothing on these days matches the search. Try History for older days."
                    onCreate={() => { setQuery(''); setOnlyUnplanned(false); }} createLabel="Clear search" />
                </Box></Box>
              )}
              {data.agencies.length === 0 && (
                <Box component="tr"><Box component="td" colSpan={1 + daysSlice.length * TYPES.length} sx={{ p: 0 }}>
                  <EmptyState title="No agencies assigned to this sales rep yet"
                    message={isManager ? 'Choose another sales rep, or assign agencies from the Agency List.' : 'Agencies assigned to you will appear here.'} />
                </Box></Box>
              )}
            </tbody>
          </Box>
        </Paper>
      )}

      {cell && (
        <CellDialog
          cell={cell}
          existing={markMap.get(`${cell.agency.id}|${cell.day.date}|${cell.type}`) ?? null}
          agencies={data?.agencies ?? []}
          employeeId={isManager ? employeeId : undefined}
          isManager={isMgmt}
          onClose={() => setCell(null)}
          onSaved={() => { setCell(null); load(); }}
        />
      )}

      <AgencyInfoDialog agencyId={infoAgencyId} onClose={() => setInfoAgencyId(null)} onSaved={load} />

      {historyOpen && data && (
        <MatrixHistoryDialog
          employeeId={isManager ? data.employee.id : undefined}
          staffId={data.employee.id}
          employeeName={data.employee.name}
          initialQuery={query}
          onClose={() => setHistoryOpen(false)}
          onOpenDay={(day) => { setHistoryOpen(false); setHalf(0); setMobileDay(day); setStart(day); }}
        />
      )}
    </Box>
  );
}

// ─────────── conversation version control (V1, V2, V3…) ───────────
interface ConvVersion {
  id: string; version: number; parentVersion: number | null; conversation: string;
  status: string | null; isCurrent: boolean; createdByName: string; createdAt: string;
  /** A USER id - activity-conversation.service names it from `prisma.user`. */
  createdById?: string | null;
}

function ConversationVersions({ activityId, agencyId, markStatus }: { activityId: string; agencyId: string; markStatus: string }) {
  const [versions, setVersions] = useState<ConvVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null); // which version is shown
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    api.get<{ current: ConvVersion | null; versions: ConvVersion[] }>('/activity-conversations', { params: { activityId } })
      .then((r) => { setVersions(r.data.versions ?? []); setViewId(r.data.current?.id ?? null); })
      .catch((e) => setErr(errMsg(e))).finally(() => setLoading(false));
  }, [activityId]);
  useEffect(() => { load(); }, [load]);

  const current = versions.find((v) => v.isCurrent) ?? versions[0];
  const shown = versions.find((v) => v.id === viewId) ?? current;
  const fmt = (d: string) => formatDateTime(d);

  const startEdit = () => { setText(current?.conversation ?? ''); setEditing(true); };
  const askNewVersion = () => { if (current) setConfirmOpen(true); else startEdit(); };

  const save = async () => {
    if (!text.trim()) { setErr('Please enter the conversation'); return; }
    setSaving(true); setErr('');
    try {
      await api.post('/activity-conversations', { activityId, agencyId, conversation: text, status: markStatus });
      setEditing(false); setText(''); load();
    } catch (e) { setErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Box sx={{ mt: 1 }}>
      <Divider sx={{ my: 1 }}><Typography variant="caption" color="text.secondary">Conversation (Version Control)</Typography></Divider>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      {loading ? (
        <Box sx={{ py: 1, textAlign: 'center' }}><CircularProgress size={18} /></Box>
      ) : editing ? (
        <Stack spacing={1}>
          <Typography variant="caption" color="text.secondary">
            {current ? `New version V${current.version + 1} (copied from V${current.version})` : 'New conversation V1'}
          </Typography>
          <TextField multiline minRows={3} fullWidth size="small" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button size="small" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
            <Button size="small" variant="contained" onClick={save} disabled={saving || !text.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </Stack>
        </Stack>
      ) : versions.length === 0 ? (
        <Button size="small" variant="outlined" onClick={startEdit}>Add Conversation</Button>
      ) : (
        <Stack spacing={1}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField select size="small" label="Version" value={shown?.id ?? ''} onChange={(e) => setViewId(e.target.value)} sx={{ minWidth: 200 }}>
              {versions.map((v) => (
                <MenuItem key={v.id} value={v.id}>
                  V{v.version} {v.isCurrent ? '(Current)' : ''} · {formatDate(v.createdAt)}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" onClick={() => setHistoryOpen(true)}>View History</Button>
          </Stack>
          {shown && (
            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: shown.isCurrent ? 'transparent' : 'action.hover' }}>
              <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
                <Chip size="small" color={shown.isCurrent ? 'success' : 'default'} label={`V${shown.version} ${shown.isCurrent ? '(Current)' : '(Archived · read-only)'}`} />
                <Typography variant="caption" color="text.secondary">{fmt(shown.createdAt)} · {shown.createdByName
                  ? <StaffName name={shown.createdByName} userId={shown.createdById} inline variant="caption" size={16} color="text.secondary" />
                  : 'Unknown'}</Typography>
              </Stack>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{shown.conversation}</Typography>
            </Paper>
          )}
          <Button size="small" variant="contained" onClick={askNewVersion}>Edit → New Version</Button>
        </Stack>
      )}

      {/* Confirm: create new version */}
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs">
        <DialogTitle>Previous Version Found</DialogTitle>
        <DialogContent>
          <Typography variant="body2">Current Version: <strong>V{current?.version}</strong></Typography>
          <Typography variant="body2" color="text.secondary" mt={1}>Create a new version? The current text will be copied for you to edit. Old versions stay read-only.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={() => { setConfirmOpen(false); startEdit(); }}>Yes, create new version</Button>
        </DialogActions>
      </Dialog>

      {/* View history */}
      <Dialog open={historyOpen} onClose={() => setHistoryOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Conversation History</DialogTitle>
        <DialogContent dividers>
          <TableContainer sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Version</TableCell><TableCell>Date</TableCell><TableCell>User</TableCell><TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {versions.map((v) => (
                <TableRow key={v.id} hover selected={v.id === viewId} sx={{ cursor: 'pointer' }} onClick={() => { setViewId(v.id); setHistoryOpen(false); }}>
                  <TableCell><strong>V{v.version}</strong></TableCell>
                  <TableCell>{fmt(v.createdAt)}</TableCell>
                  <TableCell><StaffName name={v.createdByName} userId={v.createdById} /></TableCell>
                  <TableCell>{v.isCurrent ? <Chip size="small" color="success" label="Current" /> : <Chip size="small" label="Archived" />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions><Button onClick={() => setHistoryOpen(false)}>Close</Button></DialogActions>
      </Dialog>
    </Box>
  );
}

// ─────────── cell dialog ───────────
function CellDialog({
  cell, existing, agencies, employeeId, isManager: isManagement, onClose, onSaved,
}: {
  cell: { agency: Agency; day: Day; type: ActType };
  existing: Mark | null;
  agencies: Agency[];
  employeeId?: string;
  /** Management (manager, admin, super admin): may change a day after it has passed. Not a closer. */
  isManager?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const m = META[cell.type];
  // ล็อกตามวัน (เวลาไทย GMT+7) ให้ตรงกับฝั่ง API: แก้สถานะได้ตลอดวันนั้น พอข้ามเที่ยงคืนแล้วล็อก
  // (วันในอนาคต = วางแผนล่วงหน้า ยังแก้ได้; manager แก้ย้อนหลังได้)
  const locked = cell.day.date < todayStr() && !isManagement;
  const [status, setStatus] = useState(existing?.status ?? (cell.type === 'plan' ? 'planned' : 'done'));
  const [note, setNote] = useState(existing?.note ?? '');
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [purpose, setPurpose] = useState(existing?.purpose ?? '');
  const [customerName, setCustomerName] = useState(existing?.customerName ?? '');
  const [gps, setGps] = useState<{ latitude: number; longitude: number } | null>(
    existing?.latitude != null && existing?.longitude != null ? { latitude: existing.latitude, longitude: existing.longitude } : null,
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [camOpen, setCamOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onPickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) setPhotoBlob(f);
  };
  const [saving, setSaving] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [rsOpen, setRsOpen] = useState(false);
  const [err, setErr] = useState('');
  const [tags, setTags] = useState<string[]>(existing?.tags ?? []);
  const [savingTags, setSavingTags] = useState(false);
  // UX-017 — this dialog collects a report, reason, purpose, evidence and tags; closing asks before losing them
  const [initialEntry] = useState(() => JSON.stringify({ status, note, reason, purpose, customerName, gps, tags }));
  const entryDirty = !!photoBlob || JSON.stringify({ status, note, reason, purpose, customerName, gps, tags }) !== initialEntry;
  const guard = useUnsavedGuard(entryDirty);

  // #visit-agency-redesign — the old 3-item pre-check has been removed from the Matrix Plan flow.
  // A new Plan cell now opens template selection (see the `isNewPlan` branch below); the pre-check
  // wizard is no longer reachable. `needsPreCheck` is kept as `false` so the (now-dead) pre-check
  // JSX/vars still compile without churning the whole shared dialog used by the other 7 types.
  const needsPreCheck = false;
  const nav = useNavigate();
  // A brand-new Plan or Call/Text (C) cell (agency profile valid) → choose a workflow template, then
  // enter its Plan stage. #call-text-redesign — the empty C cell now opens template selection too
  // (the old direct/quick Call recording dialog is no longer the Call/Text entry). The category does
  // NOT filter the template list — Sales explicitly picks the template.
  const isNewPlan = (cell.type === 'plan' || cell.type === 'call') && !existing && !locked;
  const [templates, setTemplates] = useState<{ key: string; label: string }[]>([]);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  // Call or text — required when the Call / Text template is picked (owner, 2026-11-30: "cannot be
  // both text and call"). Asked HERE, on the selector, because this is the only form a Matrix C/P
  // cell shows before the plan exists; leaving it to the Plan stage would create plans that read
  // "Call / Text" until somebody remembered to open them.
  const [callOrText, setCallOrText] = useState<CallOrText | ''>('');
  const needsCallOrText = selectedTemplate === CALL_TEXT_TEMPLATE;
  const loadTemplates = useCallback(() => {
    if (!isNewPlan) return;
    setTemplatesError(null);
    api.get<{ key: string; label: string }[]>('/visits/workflow-templates').then((r) => setTemplates(r.data)).catch((e) => setTemplatesError(errMsg(e)));
  }, [isNewPlan]);
  useEffect(() => { loadTemplates(); }, [loadTemplates]);
  /**
   * Recording a completed activity needs the agency's details; PLANNING one does not.
   *
   * #5 widened this gate from plan-only to every activity type. Planning is how somebody arranges
   * to go and collect those very details - "Agency Photos", "Number of Sales Agents", "Existing
   * Project / Relationship" are things you learn by visiting - so gating the plan on them is a
   * loop with no way out, and it stopped Sales scheduling anything for an agency whose record was
   * thin (reported 2026-10-26, two agencies, 7 and 8 fields missing).
   *
   * The same argument was already accepted once here: coordinates were dropped from the required
   * list on 2026-09-28 because requiring them blocked planning for ~250 agencies.
   *
   * So: a plan goes through. Every other type still states the agency must be complete first.
   */
  const needsProfile = !existing && !locked && cell.type !== 'plan';
  const [step, setStep] = useState<'precheck' | 'form'>(needsPreCheck ? 'precheck' : 'form');
  const [pre, setPre] = useState<PreState>(EMPTY_PRE);

  // ต้องมีข้อมูล agency หัวข้อ 3-6 ครบก่อน ถึงจะวางแผนได้
  const [profile, setProfile] = useState<{ complete: boolean; missing: string[] } | null>(null);
  const [fixAgency, setFixAgency] = useState<any | null>(null);
  const [agencyInfo, setAgencyInfo] = useState<string | null>(null);
  const loadProfile = useCallback(() => {
    if (!needsProfile) return;
    api.get<{ complete: boolean; missing: string[] }>(`/agencies/${cell.agency.id}/profile-status`)
      .then((r) => setProfile(r.data))
      .catch(() => setProfile({ complete: true, missing: [] })); // อ่านไม่ได้ = ไม่บล็อกหน้างาน
  }, [needsProfile, cell.agency.id]);
  useEffect(() => { loadProfile(); }, [loadProfile]);
  const profileBlocked = needsProfile && !!profile && !profile.complete;

  const openFixAgency = async () => {
    try {
      const { data } = await api.get(`/agencies/${cell.agency.id}`);
      setFixAgency(data);
    } catch (e) { setErr(errMsg(e)); }
  };
  const setAds = (patch: Partial<PreState['ads']>) => setPre((p) => ({ ...p, ads: { ...p.ads, ...patch } }));
  const setPromo = (patch: Partial<PreState['promotion']>) => setPre((p) => ({ ...p, promotion: { ...p.promotion, ...patch } }));
  const setOpen = (patch: Partial<PreState['openClose']>) => setPre((p) => ({ ...p, openClose: { ...p.openClose, ...patch } }));

  // เงื่อนไขผ่านของแต่ละข้อ — ต่างกันตามที่ Management กำหนด
  //  1 Ads      : ตอบ Yes/No; ถ้า Yes ต้องระบุว่าเป็นโครงการเราไหม (รูปแนบหรือไม่ก็ได้)
  //  2 Promotion: ตอบ Yes/No; ถ้า Yes ต้องมี note หรือรูป อย่างน้อยหนึ่งอย่าง
  //  3 Open/Close: ตอบ Yes/No + เลือก Office/Booths + บังคับแนบรูปเสมอ
  const adsOk = pre.ads.answer !== null && (!pre.ads.answer || pre.ads.forOurProject !== null);
  const promoOk = pre.promotion.answer !== null
    && (!pre.promotion.answer || !!pre.promotion.note.trim() || !!pre.promotion.file);
  const openOk = pre.openClose.answer !== null && !!pre.openClose.placeType && !!pre.openClose.file;
  const preComplete = adsOk && promoOk && openOk;

  // Lock Save until the staff documents the activity (applies to all types P/C/L/V/U/B/E/O):
  //   Done      → must write Report / Notes
  //   Cancelled → must write the Reason
  //   Planned   → scheduling ahead, no report required yet
  // #visit-agency-redesign — plan cells no longer collect Report/Notes in the Matrix, so a plan
  // never gates Save on a note. Other activity types keep the original note/reason requirement.
  const reportOk = cell.type === 'plan' ? true
    : status === 'done' ? !!note.trim()
      : status === 'cancelled' ? !!reason.trim()
        : true;

  const toggleTag = (k: string) => setTags((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));

  // Tags are follow-up flags — editable even after the mark is locked (done/cancelled).
  const saveTags = async () => {
    if (!existing) return;
    setSavingTags(true); setErr('');
    try { await api.patch(`/agency-matrix/mark/${existing.id}/tags`, { tags }); onSaved(); }
    catch (e) { setErr(errMsg(e)); setSavingTags(false); }
  };

  const captureGps = async () => {
    setGpsLoading(true);
    const g = await getGps();
    setGpsLoading(false);
    if (g) setGps(g); else setErr('Could not get location — enable GPS / grant location permission');
  };

  const save = async () => {
    if (locked) return;
    setSaving(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('agencyId', cell.agency.id);
      if (employeeId) fd.append('employeeId', employeeId);
      fd.append('date', cell.day.date);
      fd.append('activityType', cell.type);
      fd.append('status', status);
      if (note) fd.append('note', note);
      if (reason) fd.append('reason', reason);
      if (purpose) fd.append('purpose', purpose);
      if (customerName) fd.append('customerName', customerName);
      fd.append('tags', tags.join(','));
      if (gps) { fd.append('latitude', String(gps.latitude)); fd.append('longitude', String(gps.longitude)); }
      if (photoBlob) fd.append('photo', photoBlob, 'proof.jpg');
      if (needsPreCheck) {
        fd.append('preCheck', JSON.stringify({
          ads: { done: !!pre.ads.answer, forOurProject: pre.ads.answer ? !!pre.ads.forOurProject : null },
          promotion: { done: !!pre.promotion.answer, note: pre.promotion.note.trim() || null },
          openClose: { done: !!pre.openClose.answer, placeType: pre.openClose.placeType },
        }));
        if (pre.ads.file) fd.append('adsPhoto', pre.ads.file);
        if (pre.promotion.file) fd.append('promotionPhoto', pre.promotion.file);
        if (pre.openClose.file) fd.append('openClosePhoto', pre.openClose.file);
      }
      await api.post('/agency-matrix/mark', fd);
      onSaved();
    } catch (e) { setErr(errMsg(e)); setSaving(false); }
  };

  // #visit-agency-redesign — create the plan with the chosen template and jump straight into the
  // workflow's Plan stage. No Purpose/Notes/pre-check here — those are owned by the Plan stage now.
  const createPlanWithTemplate = async () => {
    if (!selectedTemplate) { setErr('Please select a template'); return; }
    // #template-availability — only the currently-active templates can be launched from the Matrix.
    if (!isTemplateActive(selectedTemplate)) { setErr('This template is not available yet'); return; }
    if (needsCallOrText && !callOrText) { setErr('Choose Call or Text'); return; }
    setSaving(true); setErr('');
    try {
      const fd = new FormData();
      fd.append('agencyId', cell.agency.id);
      if (employeeId) fd.append('employeeId', employeeId);
      fd.append('date', cell.day.date);
      fd.append('activityType', 'plan');
      fd.append('status', 'planned');
      fd.append('workflowTemplate', selectedTemplate);
      if (needsCallOrText && callOrText) fd.append('plannedCommunicationType', callOrText);
      const { data } = await api.post<{ visitPlanId?: string | null }>('/agency-matrix/mark', fd);
      onSaved();
      if (data?.visitPlanId) nav(`/visits/${data.visitPlanId}`);
    } catch (e) { setErr(errMsg(e)); setSaving(false); }
  };

  const del = async () => {
    if (!existing) return;
    if (!(await confirmAction({
      title: `Delete this ${m.label} record?`,
      message: `The ${m.label} entry for ${cell.agency.name} on day ${cell.day.dom} will be removed. This can't be undone.`,
      destructive: true,
    }))) return;
    setSaving(true);
    try { await api.delete(`/agency-matrix/mark/${existing.id}`); onSaved(); }
    catch (e) { setErr(errMsg(e)); setSaving(false); }
  };

  return (
    <>
      <Dialog open onClose={guard(onClose)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ pb: 0.5 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Box sx={{ width: 26, height: 26, borderRadius: 1, bgcolor: m.color, color: cell.type === 'visit_us' ? '#000' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 14 }}>{m.code}</Box>
            {/* #call-text-redesign — for a new Plan/Call-Text (C) entry the dialog is template selection,
                which is NOT filtered by the clicked category; use a generic title so the category can't
                be read as choosing the template. Existing/recorded cells keep the category label. */}
            <span>{isNewPlan ? 'Select Visit Template' : m.label}</span>
          </Stack>
          {/* ชื่อ agency ในกล่อง Plan — กดแว่นขยายดู/แก้ข้อมูล agency ได้ทันที */}
          <Stack direction="row" alignItems="center" spacing={0.5} mt={0.5}>
            <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }} noWrap>
              {cell.agency.name}{cell.agency.phone ? ` · ${cell.agency.phone}` : ''} · Day {cell.day.dom}
            </Typography>
            <Tooltip title="View / edit agency details">
              <IconButton size="small" sx={{ p: 0.3 }} aria-label="View / edit agency details" onClick={() => setAgencyInfo(cell.agency.id)}>
                <Search sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          </Stack>
          {needsPreCheck && (
            <Typography variant="caption" color="primary" fontWeight={700} display="block" mt={0.5}>
              {step === 'precheck' ? 'Step 1 of 2 — Check before planning' : 'Step 2 of 2 — Plan details'}
            </Typography>
          )}
        </DialogTitle>
        <DialogContent sx={{ pt: 1.5 }}>
          {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
          {locked && (
            <Alert severity="warning" icon={<Lock fontSize="small" />} sx={{ mb: 1.5 }}>
              {cell.day.date} is past midnight — a day can only be edited on the day itself. Ask your manager if it still needs a change.
            </Alert>
          )}
          {profileBlocked ? (
            /* ข้อมูล agency ยังไม่ครบ — เติมให้ครบก่อนถึงจะวางแผนได้ */
            <Box>
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                Please complete Agency Information before creating activities.
                Add the missing details below to continue.
              </Alert>
              <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" sx={{ mb: 0.5 }}>
                Still missing ({profile?.missing.length})
              </Typography>
              <Stack spacing={0.5} sx={{ mb: 2 }}>
                {profile?.missing.map((m) => (
                  <Stack key={m} direction="row" spacing={1} alignItems="center">
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'warning.main', flexShrink: 0 }} />
                    <Typography variant="body2">{m}</Typography>
                  </Stack>
                ))}
              </Stack>
              <Button fullWidth variant="contained" onClick={openFixAgency}>
                Add the missing information
              </Button>
            </Box>
          ) : isNewPlan ? (
            /* #visit-agency-redesign — Template selection. The Matrix category does NOT filter the
               list; Sales explicitly picks the workflow. Picking one creates the plan and enters
               that template's Plan stage (/visits/:id). */
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Select a workflow template for this visit.
              </Typography>
              <Stack spacing={1}>
                {templatesError
                  ? <LoadError what="workflow templates" error={templatesError} onRetry={loadTemplates} compact />
                  : templates.length === 0 && <CircularProgress size={22} sx={{ alignSelf: 'center' }} />}
                {/* #template-availability — active templates (Visit Agency, Call / Text) first and
                    selectable; the other four render below a "Coming Soon" divider, greyed out and
                    non-selectable. The backend still defines/returns all six — this is UI-only. */}
                {orderTemplates(templates).map((tpl, idx, arr) => {
                  const firstDisabled = !tpl.active && (idx === 0 || arr[idx - 1].active);
                  return (
                    <Fragment key={tpl.key}>
                      {firstDisabled && (
                        <Divider textAlign="left" sx={{ my: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">{COMING_SOON_LABEL}</Typography>
                        </Divider>
                      )}
                      <Paper variant="outlined" aria-disabled={!tpl.active}
                        sx={{ p: 1.5,
                          cursor: tpl.active ? 'pointer' : 'not-allowed',
                          opacity: tpl.active ? 1 : 0.55,
                          borderColor: selectedTemplate === tpl.key ? 'primary.main' : undefined,
                          borderWidth: selectedTemplate === tpl.key && tpl.active ? 2 : 1,
                          bgcolor: selectedTemplate === tpl.key && tpl.active ? 'action.selected' : undefined }}
                        onClick={tpl.active ? () => setSelectedTemplate(tpl.key) : undefined}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                          <Typography variant="subtitle2" fontWeight={700}>{tpl.label}</Typography>
                          {!tpl.active && <Chip size="small" variant="outlined" label={COMING_SOON_LABEL} />}
                        </Stack>
                      </Paper>
                    </Fragment>
                  );
                })}
                {needsCallOrText && (
                  <CallOrTextChoice value={callOrText} onChange={setCallOrText} disabled={saving} error={!!err && !callOrText} />
                )}
              </Stack>
            </Box>
          ) : step === 'precheck' ? (
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Please do this before creating a meeting plan with the Agent.
              </Typography>
              <Stack spacing={1.5}>
                {/* ── 1. Ads ─────────────────────────────────────────────── */}
                <Paper variant="outlined" sx={{ p: 1.5, borderColor: adsOk ? undefined : 'warning.main' }}>
                  <Typography variant="subtitle2" fontWeight={700}>1. Ads</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Has a new ad been posted from this agency?
                  </Typography>
                  <YesNo value={pre.ads.answer}
                    onChange={(v) => setAds({ answer: v, ...(v ? {} : { forOurProject: null }) })} />

                  {pre.ads.answer === true && (
                    <Box sx={{ mt: 0.5, pl: 1, borderLeft: '3px solid', borderColor: 'divider' }}>
                      <Typography variant="caption" color="text.secondary" display="block">For our project?</Typography>
                      <YesNo value={pre.ads.forOurProject} onChange={(v) => setAds({ forOurProject: v })} />
                      <PhotoPick file={pre.ads.file} onPick={(f) => setAds({ file: f })} label="Attach photo" />
                    </Box>
                  )}
                </Paper>

                {/* ── 2. Promotion ───────────────────────────────────────── */}
                <Paper variant="outlined" sx={{ p: 1.5, borderColor: promoOk ? undefined : 'warning.main' }}>
                  <Typography variant="subtitle2" fontWeight={700}>2. Promotion</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Has the current promotion been sent to this agency?
                  </Typography>
                  <YesNo value={pre.promotion.answer}
                    onChange={(v) => setPromo({ answer: v, ...(v ? {} : { note: '', file: null }) })} />

                  {pre.promotion.answer === true && (
                    <Box sx={{ mt: 0.5, pl: 1, borderLeft: '3px solid', borderColor: 'divider' }}>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                        Add a note, a photo, or both.
                      </Typography>
                      <TextField size="small" fullWidth multiline minRows={2} label="Note"
                        value={pre.promotion.note}
                        onChange={(e) => setPromo({ note: e.target.value.slice(0, PROMO_NOTE_MAX) })}
                        helperText={`${pre.promotion.note.length} / ${PROMO_NOTE_MAX}`} />
                      <PhotoPick file={pre.promotion.file} onPick={(f) => setPromo({ file: f })} label="Attach photo" />
                    </Box>
                  )}
                </Paper>

                {/* ── 3. Open / Close ────────────────────────────────────── */}
                <Paper variant="outlined" sx={{ p: 1.5, borderColor: openOk ? undefined : 'warning.main' }}>
                  <Typography variant="subtitle2" fontWeight={700}>3. Open / Close</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    Is the agent office open?
                  </Typography>
                  <YesNo value={pre.openClose.answer} onChange={(v) => setOpen({ answer: v })} />

                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                    What did you check?
                  </Typography>
                  <ToggleButtonGroup size="small" exclusive value={pre.openClose.placeType}
                    onChange={(_, v) => v && setOpen({ placeType: v })} sx={{ mt: 0.3 }}>
                    <ToggleButton value="office" sx={{ px: 2 }}>Office</ToggleButton>
                    <ToggleButton value="booths" sx={{ px: 2 }}>Booths</ToggleButton>
                  </ToggleButtonGroup>

                  <PhotoPick file={pre.openClose.file} onPick={(f) => setOpen({ file: f })}
                    label="Attach photo *" required />
                </Paper>
              </Stack>
              {!preComplete && (
                <Alert severity="info" sx={{ mt: 1.5 }}>
                  Answer all three questions before you can proceed to the next step.
                </Alert>
              )}
            </Box>
          ) : (
          <>
          <TextField select size="small" fullWidth label="Status" value={status} disabled={locked}
            onChange={(e) => setStatus(e.target.value)} sx={{ mb: 1.5 }}
            helperText={cell.type === 'plan' && !locked ? 'Record today\'s Call or Visit — the plan (P) will be auto-closed to Done' : undefined}>
            <MenuItem value="planned">Planned</MenuItem>
            <MenuItem value="done">Done</MenuItem>
            <MenuItem value="cancelled">Cancelled</MenuItem>
          </TextField>

          {cell.type === 'bring_customer' && (
            <TextField size="small" fullWidth label="Customer brought" value={customerName} disabled={locked}
              onChange={(e) => setCustomerName(e.target.value)} sx={{ mb: 1.5 }} />
          )}

          {/* #13 — Purpose label ตามชนิดกิจกรรม (Call → Purpose of Call, LINE → Purpose of Texting) */}
          {/* #visit-agency-redesign — Purpose & Notes are no longer collected on the Plan cell; the
              Visit Agency Plan stage owns them. Every other activity type keeps them here. */}
          {cell.type !== 'plan' && (<>
          <Box sx={{ mb: 0.75 }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
              {cell.type === 'call' ? 'Purpose of Call' : cell.type === 'line' ? 'Purpose of Texting'
                : cell.type === 'visit' || cell.type === 'visit_us' || cell.type === 'bring_customer' ? 'Purpose of Visit'
                : 'Purpose'} <span style={{ opacity: 0.7 }}>— you can choose more than one</span>
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6 }}>
              {OFFICE_PURPOSES.map((p) => {
                const list = purpose ? purpose.split(',').map((x) => x.trim()).filter(Boolean) : [];
                const on = list.includes(p);
                return (
                  <Chip
                    key={p}
                    label={p}
                    size="small"
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    disabled={locked}
                    onClick={() => {
                      const next = on ? list.filter((x) => x !== p) : [...list, p];
                      setPurpose(next.join(', '));
                    }}
                    sx={{ fontWeight: on ? 700 : 400 }}
                  />
                );
              })}
            </Box>
          </Box>

          <TextField size="small" fullWidth multiline minRows={2}
            label="Report / Notes" required={status === 'done'} value={note} disabled={locked}
            onChange={(e) => setNote(e.target.value)} sx={{ mb: 0.75 }}
            error={status === 'done' && !note.trim()}
            helperText={status === 'done' && !note.trim() ? 'Required — write the report / notes before saving' : undefined} />
          </>)}

          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
            Type: <b>{m.code} · {m.label}</b>
            {existing?.recordedAt && <> · Created: <b>{new Date(existing.recordedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}</b></>}
          </Typography>

          {status === 'cancelled' && (
            <TextField size="small" fullWidth label="Reason not done (office closed / unavailable...)" required value={reason} disabled={locked}
              onChange={(e) => setReason(e.target.value)} sx={{ mb: 1.5 }}
              error={!reason.trim()}
              helperText={!reason.trim() ? 'Required — write the reason before saving' : undefined} />
          )}

          {existing?.preCheck && (
            <>
              <Divider sx={{ my: 1 }}>
                <Typography variant="caption" color="text.secondary">Checked before planning</Typography>
              </Divider>
              <Stack spacing={0.5} sx={{ mb: 1 }}>
                {Object.keys(PRE_CHECK_LABELS).map((key) => {
                  const v = existing.preCheck?.[key] as PreCheckItemSaved | undefined;
                  if (!v || typeof v.done !== 'boolean') return null;
                  // รายละเอียดเสริมของแต่ละข้อ (ต่างกันตามข้อ)
                  const extra = [
                    v.forOurProject === true ? 'for our project' : v.forOurProject === false ? 'not our project' : null,
                    v.placeType ? (v.placeType === 'booths' ? 'Booths' : 'Office') : null,
                  ].filter(Boolean).join(' · ');
                  return (
                    <Stack key={key} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Chip size="small" label={`${PRE_CHECK_LABELS[key]}: ${v.done ? 'Yes' : 'No'}${extra ? ` (${extra})` : ''}`}
                        color={v.done ? 'success' : 'default'} variant={v.done ? 'filled' : 'outlined'} />
                      {v.note && (
                        <Typography variant="caption" color="text.secondary" sx={{ flexBasis: '100%' }}>{v.note}</Typography>
                      )}
                      {v.photoUrl && (
                        <Button size="small" component="a" href={v.photoUrl} target="_blank">View photo</Button>
                      )}
                    </Stack>
                  );
                })}
              </Stack>
            </>
          )}

          <Divider sx={{ my: 1 }}><Typography variant="caption" color="text.secondary">Evidence</Typography></Divider>
          <Stack direction="row" spacing={1} mb={1}>
            <Button size="small" variant="outlined" disabled={locked} startIcon={gpsLoading ? <CircularProgress size={14} /> : <MyLocation />} onClick={captureGps}>
              {gps ? 'Location set ✓' : 'Get location'}
            </Button>
            {cell.type === 'call' ? (
              <Button size="small" variant="outlined" disabled={locked} startIcon={<UploadFile />} onClick={() => fileRef.current?.click()}>
                {photoBlob ? 'Change photo' : 'Upload photo'}
              </Button>
            ) : (
              <Button size="small" variant="outlined" disabled={locked} startIcon={<CameraAlt />} onClick={() => setCamOpen(true)}>
                {photoBlob ? 'Retake' : 'Take photo'}
              </Button>
            )}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPickFile} />
          </Stack>
          {gps && <Typography variant="caption" color="text.secondary" display="block">📍 {gps.latitude.toFixed(5)}, {gps.longitude.toFixed(5)}</Typography>}
          {photoBlob ? (
            <Box component="img" src={URL.createObjectURL(photoBlob)} sx={{ mt: 1, width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 1 }} />
          ) : existing?.photoUrl ? (
            <Box component="img" src={existing.photoUrl} sx={{ mt: 1, width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 1 }} />
          ) : null}
          {existing?.recordedAt && (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              🕒 Checked in: {formatDateTime(existing.recordedAt)}
            </Typography>
          )}

          {/* Follow-up tags — editable even after the record is locked */}
          <Divider sx={{ my: 1 }}><Typography variant="caption" color="text.secondary">Tags</Typography></Divider>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {TAG_OPTIONS.map((tg) => {
              const on = tags.includes(tg.key);
              return (
                <Chip key={tg.key} label={tg.label} size="small"
                  color={on ? tg.color : 'default'} variant={on ? 'filled' : 'outlined'}
                  onClick={() => toggleTag(tg.key)} />
              );
            })}
          </Stack>
          {locked && existing && (
            <Button size="small" variant="text" sx={{ mt: 0.5 }} disabled={savingTags}
              startIcon={savingTags ? <CircularProgress size={13} /> : undefined}
              onClick={saveTags}>
              Update tags
            </Button>
          )}

          {/* Conversation version control — only for a saved mark (not synthetic vp:/ap:) */}
          {existing && !existing.id.startsWith('vp:') && !existing.id.startsWith('ap:') && !existing.id.startsWith('tk:') && (
            <ConversationVersions activityId={existing.id} agencyId={cell.agency.id} markStatus={status} />
          )}

          {existing && cell.type === 'plan' && existing.status === 'planned' && (
            <>
              <Button fullWidth size="small" color="primary" variant="text" startIcon={<EventRepeatIcon />} sx={{ mt: 1.5 }}
                onClick={() => setRsOpen(true)}>
                Reschedule to another day (this month)
              </Button>
              <Button fullWidth size="small" color="warning" variant="text" startIcon={<SwapHoriz />}
                onClick={() => setSubOpen(true)}>
                Can't make it → book a backup appointment with another agency
              </Button>
            </>
          )}
          </>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between', px: 3, pb: 2 }}>
          {/* #visit-agency-redesign — no silent Delete for Plan/Visit cells: a planned Visit Agency
              must be cancelled (with a reason, preserving the record) via the workflow's Cancel Plan,
              not erased here. Other activity types keep the existing Delete. */}
          {!profileBlocked && !isNewPlan && step === 'form' && existing && cell.type !== 'plan' && cell.type !== 'visit' && (!locked || isManagement)
            ? <Button color="error" startIcon={<Delete />} onClick={del} disabled={saving}>Delete</Button>
            : <span />}
          <Box>
            {!profileBlocked && !isNewPlan && step === 'form' && needsPreCheck && (
              <Button onClick={() => setStep('precheck')} disabled={saving}>Back</Button>
            )}
            <Button onClick={guard(onClose)} disabled={saving}>{locked ? 'Close' : 'Cancel'}</Button>
            {profileBlocked ? null : isNewPlan ? (
              <Button variant="contained" onClick={createPlanWithTemplate} disabled={saving || !selectedTemplate || (needsCallOrText && !callOrText)} startIcon={saving ? <CircularProgress size={16} /> : undefined}>Proceed</Button>
            ) : step === 'precheck' ? (
              <Button variant="contained" onClick={() => setStep('form')} disabled={!preComplete}>Next</Button>
            ) : (
              !locked && <Button variant="contained" onClick={save} disabled={saving || !reportOk} startIcon={saving ? <CircularProgress size={16} /> : undefined}>Save</Button>
            )}
          </Box>
        </DialogActions>
      </Dialog>

      <CameraCapture open={camOpen} onClose={() => setCamOpen(false)} onCapture={(b) => setPhotoBlob(b)} />

      <AgencyInfoDialog agencyId={agencyInfo} onClose={() => setAgencyInfo(null)} onSaved={loadProfile} />

      {/* เติมข้อมูล agency ที่ขาด — ใช้ฟอร์มเดียวกับหน้า /agencies */}
      <AddAgencyDialog
        open={!!fixAgency}
        editFor={fixAgency}
        onClose={() => setFixAgency(null)}
        onSaved={() => { setFixAgency(null); loadProfile(); }}
      />

      {subOpen && (
        <SubstituteDialog
          from={cell.agency}
          date={cell.day}
          agencies={agencies}
          employeeId={employeeId}
          onClose={() => setSubOpen(false)}
          onDone={onSaved}
        />
      )}

      {rsOpen && (
        <RescheduleDialog
          agency={cell.agency}
          date={cell.day.date}
          employeeId={employeeId}
          onClose={() => setRsOpen(false)}
          onDone={onSaved}
        />
      )}
    </>
  );
}

// ─────────── substitute dialog ───────────
function SubstituteDialog({
  from, date, agencies, employeeId, onClose, onDone,
}: {
  from: Agency; date: Day; agencies: Agency[]; employeeId?: string; onClose: () => void; onDone: () => void;
}) {
  const [toId, setToId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    if (!toId) { setErr('Select a backup agency'); return; }
    setSaving(true); setErr('');
    try {
      await api.post('/agency-matrix/substitute', {
        ...(employeeId ? { employeeId } : {}),
        date: date.date, fromAgencyId: from.id, toAgencyId: toId, reason,
      });
      onDone();
    } catch (e) { setErr(errMsg(e)); setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Book backup appointment (Day {date.dom})</DialogTitle>
      <DialogContent>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Typography variant="body2" color="text.secondary" mb={1.5}>
          Replacing <b>{from.name}</b> (couldn't make it) — choose another agency to visit instead on the same day
        </Typography>
        <TextField select size="small" fullWidth required label="Backup agency" value={toId} onChange={(e) => setToId(e.target.value)} sx={{ mb: 1.5 }}>
          {agencies.filter((a) => a.id !== from.id).map((a) => (
            <MenuItem key={a.id} value={a.id}>{a.name}{a.phone ? ` · ${a.phone}` : ''}</MenuItem>
          ))}
        </TextField>
        <TextField size="small" fullWidth label="Reason (office closed / unavailable...)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>Confirm backup</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─────────── reschedule dialog (reschedule within the month) ───────────
function RescheduleDialog({
  agency, date, employeeId, onClose, onDone,
}: { agency: Agency; date: string; employeeId?: string; onClose: () => void; onDone: () => void }) {
  // The old pair built local Dates and read them as UTC: on a device in Bangkok `maxDate` came
  // back as the 29th of a 30-day month, so the last day of the month could not be picked at all.
  const minDate = shiftYmd(date, 1);
  const maxDate = monthRange(date).to;
  const [toDate, setToDate] = useState(minDate);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setSaving(true); setErr('');
    try {
      await api.post('/agency-matrix/reschedule', { ...(employeeId ? { employeeId } : {}), agencyId: agency.id, date, toDate });
      onDone();
    } catch (e) { setErr(errMsg(e)); setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Reschedule — {agency.name}</DialogTitle>
      <DialogContent>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        <Typography variant="body2" color="text.secondary" mb={1.5}>Reschedule from {date} to a new day (within this month only)</Typography>
        <TextField type="date" size="small" fullWidth label="New day" value={toDate}
          onChange={(e) => setToDate(e.target.value)} InputLabelProps={{ shrink: true }}
          inputProps={{ min: minDate, max: maxDate }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !toDate}>Confirm reschedule</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─────────── what a cell shows ───────────
/**
 * The cell's own letter, always (owner, 2026-12-09: "need to write in small plan , call or others tags
 * similar to those write so we can see"). A done cell used to show only ✓ and a photo cell only 📷, so a row of ticks
 * could not be read without the column header. Now the letter leads; ✓ or ✕ says done or cancelled,
 * a small camera says a photo is attached, and the amber dot says it was done without a plan.
 */
function CellFace({ mk, t }: { mk: Mark; t: ActType }) {
  return (
    <>
      <Box component="span" sx={{ textDecoration: mk.status === 'cancelled' ? 'line-through' : undefined }}>{META[t].code}</Box>
      {mk.status === 'done' && <Check sx={{ fontSize: 10, ml: '1px', verticalAlign: 'middle' }} />}
      {mk.status === 'cancelled' && <Close sx={{ fontSize: 10, ml: '1px', verticalAlign: 'middle' }} />}
      {mk.hasPhoto && (
        <Box component="span" aria-hidden sx={{ position: 'absolute', bottom: 0, right: 1, fontSize: 8, lineHeight: 1 }}>📷</Box>
      )}
      {mk.unplanned && <Box component="span" title="Done without a plan" sx={{ ...unplannedDot, position: 'absolute', top: 1, left: 1 }} />}
    </>
  );
}

/** Who did a cell of the agency's other seller (2026-12-22), for its tooltip and its label. */
function partnerTip(mk: Mark, t: ActType): string {
  const who = mk.by?.name || 'the other seller';
  const seat = mk.by?.seat === 'main' ? ' (main seller)' : mk.by?.seat === 'co' ? ' (co-seller)' : '';
  return `${t === 'visit' ? 'Visited' : `${META[t].label} done`} by ${who}${seat}`;
}

/**
 * The other seller's cell gets a tooltip saying who did it (a tap shows it on a phone); every other
 * cell is returned exactly as it is.
 */
function PartnerTip({ mk, t, children }: { mk?: Mark; t: ActType; children: ReactElement }) {
  if (!mk?.by) return children;
  return (
    <Tooltip arrow describeChild enterTouchDelay={0}
      title={<>{partnerTip(mk, t)}{mk.note ? <Box component="span" sx={{ display: 'block', opacity: 0.85 }}>{mk.note}</Box> : null}</>}>
      {children}
    </Tooltip>
  );
}

// ─────────── history search ───────────
interface HistoryRow extends Mark { agency: { id: string; code: string; name: string; phone: string | null } | null }
interface HistoryResp {
  employee: { id: string; name: string; code: string };
  from: string; to: string;
  rows: HistoryRow[]; total: number; truncated: boolean; cap: number; unplannedCount: number;
}

/**
 * Past activities of the seller on screen (owner, 2026-12-09: "be able to search history"), by any
 * keyword or agency name, over up to a year. The server builds the rows exactly as the grid draws its
 * cells, and decides whose history may be read the way it decides whose grid. A row opens that day on
 * the grid; the clock icon opens the agency's own history (its timeline).
 */
function MatrixHistoryDialog({ employeeId, staffId, employeeName, initialQuery, onClose, onOpenDay }: {
  /** The search filter: only a manager narrows by a person. */
  employeeId?: string;
  /** Whose grid this is, for their face in the title (everyone sees whose history it is). */
  staffId?: string;
  employeeName: string; initialQuery: string;
  onClose: () => void; onOpenDay: (day: string) => void;
}) {
  // kept with the box's step, so it comes back searched as it was left
  const [q, setQ] = usePageState('matrixHistory.q', initialQuery);
  const [to, setTo] = usePageState('matrixHistory.to', todayStr());
  const [from, setFrom] = usePageState('matrixHistory.from', shiftYmd(todayStr(), -89));
  const [onlyUnplanned, setOnlyUnplanned] = usePageState('matrixHistory.unplanned', false);
  const [res, setRes] = useState<HistoryResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [timelineFor, setTimelineFor] = usePageState<string | null>('matrixHistory.agency', null, { step: true });

  const search = useCallback(() => {
    setLoading(true); setErr('');
    const params: Record<string, string> = { from, to };
    if (employeeId) params.employeeId = employeeId;
    if (q.trim()) params.q = q.trim();
    if (onlyUnplanned) params.unplanned = 'true';
    api.get<HistoryResp>('/agency-matrix/history', { params })
      .then((r) => setRes(r.data))
      .catch((e) => setErr(errMsg(e)))
      .finally(() => setLoading(false));
  }, [employeeId, q, from, to, onlyUnplanned]);
  // Searches once on opening, with whatever was typed in the grid's box; after that on Search / Enter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { search(); }, []);

  const detail = (r: HistoryRow) => [r.note, r.customerName && `Customer: ${r.customerName}`, r.purpose, r.reason && `Reason: ${r.reason}`,
    ...(r.tags ?? []).map((t) => TAG_LABEL[t] ?? t)].filter(Boolean).join(' · ');

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="lg">
      <DialogTitle>
        History — <span className="notranslate" translate="no"><StaffName inline name={employeeName} employeeId={staffId} size={28} variant="inherit" /></span>
      </DialogTitle>
      <DialogContent dividers>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap mb={1.5}
          component="form" onSubmit={(e: React.FormEvent) => { e.preventDefault(); search(); }}>
          <SearchField value={q} onChange={setQ} placeholder="Agency name, code, phone or any keyword" width={300} autoFocus />
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          <FormControlLabel label="Only without a plan"
            control={<Checkbox size="small" checked={onlyUnplanned} onChange={(e) => setOnlyUnplanned(e.target.checked)} />} />
          <Button type="submit" variant="contained" startIcon={loading ? <CircularProgress size={14} color="inherit" /> : <Search />} disabled={loading}>
            Search
          </Button>
        </Stack>
        {err && <Alert severity="error" sx={{ mb: 1.5 }}>{err}</Alert>}
        {res && (
          <Typography variant="body2" color="text.secondary" mb={1}>
            {res.total.toLocaleString('en-US')} {res.total === 1 ? 'activity' : 'activities'} from {formatDate(res.from)} to {formatDate(res.to)}
            {res.unplannedCount > 0 && ` · ${res.unplannedCount} done without a plan in these dates`}
            {res.truncated && ` · showing the newest ${res.cap} — narrow the dates or add a word to see the rest`}
          </Typography>
        )}
        {loading && !res ? <ListSkeleton rows={6} /> : res && res.rows.length === 0 ? (
          <EmptyState title="Nothing found" message="No activity in these dates matches. Widen the dates or try another word." />
        ) : res && (
          <TableContainer sx={{ maxHeight: '60vh' }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <RowNoHead />
                  <TableCell>Date</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>Activity</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Details</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {res.rows.map((r, i) => {
                  const t = (TYPES.includes(r.activityType) ? r.activityType : 'other') as ActType;
                  return (
                    <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpenDay(r.date)}>
                      <RowNoCell n={i + 1} />
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(r.date)}</TableCell>
                      <TableCell className="notranslate" translate="no" sx={{ maxWidth: 240 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>{r.agency?.name ?? '—'}</Typography>
                        {r.agency?.phone && <Typography variant="caption" color="text.secondary">{r.agency.phone}</Typography>}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Chip size="small" className="notranslate" translate="no" label={`${META[t].code} · ${META[t].label}`}
                          sx={{ bgcolor: META[t].color, color: t === 'visit_us' ? '#000' : '#fff', fontWeight: 700 }} />
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {r.status}
                        {r.unplanned && (
                          <Chip size="small" color="warning" variant="outlined" label="No plan" sx={{ ml: 0.75, height: 20, fontWeight: 700 }} />
                        )}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 360 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                          {detail(r) || '—'}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        <Tooltip title="Open this day on the matrix">
                          <IconButton size="small" aria-label={`Open ${r.date} on the matrix`} onClick={() => onOpenDay(r.date)}>
                            <CalendarMonthIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {r.agency && (
                          <Tooltip title="This agency's whole history">
                            <IconButton size="small" aria-label={`History of ${r.agency.name}`} onClick={() => setTimelineFor(r.agency!.id)}>
                              <HistoryIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
      <AgencyCard agencyId={timelineFor} initialTab={1} onClose={() => setTimelineFor(null)} />
    </Dialog>
  );
}

// ─────────── styles ───────────
const stickyHead = {
  position: 'sticky' as const, top: 0, bgcolor: 'background.paper', zIndex: 3,
  borderBottom: '1px solid', borderColor: 'divider', p: 0.5, fontSize: 12, height: 44,
};
const stickyHeadSub = {
  position: 'sticky' as const, bgcolor: 'background.paper', zIndex: 3,
  borderBottom: '2px solid', borderColor: 'divider', fontWeight: 800, fontSize: 11,
  width: 26, minWidth: 26, textAlign: 'center' as const, p: 0,
};
const stickyCell = {
  position: 'sticky' as const, bgcolor: 'background.paper', zIndex: 2,
  borderBottom: '1px solid', borderColor: 'divider', px: 1.5, py: 0.5, minWidth: 210,
};
const cellBase = {
  width: 26, minWidth: 26, height: 34, textAlign: 'center' as const, cursor: 'pointer',
  borderBottom: '1px solid', borderColor: 'divider', fontSize: 12, fontWeight: 700,
  userSelect: 'none' as const, p: 0,
};

/** The amber dot of an activity done without a plan — ringed in white so it shows on every cell colour. */
const unplannedDot = {
  display: 'inline-block', width: 7, height: 7, borderRadius: '50%', bgcolor: '#F59E0B',
  boxShadow: '0 0 0 1.5px #fff', flexShrink: 0,
};

function cellStyle(mk: Mark | undefined, t: ActType) {
  if (!mk) return {};
  const c = META[t].color;
  // the agency's other seller's done work (2026-12-22): faded and dashed, and not a button
  if (mk.by) return { bgcolor: `${c}14`, color: c, outline: `1px dashed ${c}`, outlineOffset: '-2px', cursor: 'default' };
  if (mk.status === 'cancelled') return { bgcolor: '#EEE', color: '#B0593E' };
  if (mk.status === 'done') return { bgcolor: c, color: t === 'visit_us' ? '#000' : '#fff' };
  // planned
  return { bgcolor: `${c}22`, color: c, outline: `1px solid ${c}` };
}
