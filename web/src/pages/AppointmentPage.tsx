import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { toast } from '../components/toast';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Tabs, Tab, Button, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, Select, MenuItem,
  FormControl, InputLabel, Chip, CircularProgress, Alert, Stack, Divider,
  Table, TableHead, TableBody, TableRow, TableCell, Tooltip,
  ToggleButton, ToggleButtonGroup, Autocomplete, Rating, useMediaQuery, Avatar,
} from '@mui/material';
import {
  Add, CalendarMonth, ViewList, Dashboard as DashboardIcon,
  ChevronLeft, ChevronRight, Close, Business, Schedule, Person,
  MeetingRoom, Login as LoginIcon, Assignment, Edit, Refresh, AccountTree,
} from '@mui/icons-material';
import { api, errMsg } from '../api/client';
import { useRealtime } from '../realtime/realtime';
import { useAuth } from '../auth/AuthContext';
import { ActivityExportDialog } from '../components/ActivityExportDialog';
import { openStyledReport } from '../utils/saleReports';
import CreateWorkflowDialog from '../components/CreateWorkflowDialog';
import AgencyCard from '../components/AgencyCard';
import SalePlanView from './SalePlanView';
import AgencyMatrixPage from './AgencyMatrixPage';
import MeetingLogView from './MeetingLogView';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Download, DeleteOutline } from '@mui/icons-material';
import { officeVisitsApi, OfficeVisit } from '../api/officeVisits';
import { statusLabel } from '../utils/status';
import { formatDate, formatDateTime } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import DrillDown from '../components/DrillDown';
import { type OverviewFilter, OVERVIEW_STATUS_OPTIONS, inOverviewFilter, overviewFilterLine, overviewRange } from '../utils/overviewBuckets';
import {
  type ActivitySource, ACTIVITY_CATEGORIES, LIST_SOURCES, activityCategoryLabel, categoriesSummary, categoryFits,
} from '../utils/activityCategory';
import LoadError from '../components/LoadError';
import ReasonDialog from '../components/ReasonDialog';
import ResponsiveFilters, { countActive } from '../components/ResponsiveFilters';
import PeopleFilterSelect from '../components/PeopleFilterSelect';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { usePageState } from '../hooks/usePageState';
import { useOnChange } from '../hooks/useOnChange';
import GalleryAppointmentDialog from '../components/GalleryAppointmentDialog';
import GalleryAppointmentDetail, { GalleryStatusChip } from '../components/GalleryAppointmentDetail';
import { meetingModeColor, meetingModeLabel } from '../api/galleryAppointments';
// MEETING_TYPES used to be declared here. It moved so that My Day and the Dashboard's Today card
// can label an old-form appointment with the same words this page's picker offers, instead of each
// list keeping its own copy of the list and drifting from it.
import { MEETING_TYPES } from '../api/appointmentKinds';
import StaffName from '../components/StaffName';
import { initialsOf } from '../components/PersonChip';
import { staffPhotoFor, useStaffPhotos } from '../hooks/useStaffPhotos';
import { ADMIN_OR_CLOSER_ROLES, ADMIN_ROLES, can } from '../auth/roleAccess';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { planTypeLabel } from '../utils/reportTypes';
import { MATRIX_META, PLAN_MATRIX_TYPES, matrixCode, matrixLabel, textOn } from '../utils/matrixActivity';
import { type PlanCard } from '../utils/planCard';
import PlanCardInfo, { usePlanCards } from '../components/PlanCardInfo';
import CalendarOfficeVisitDialog from '../components/CalendarOfficeVisitDialog';
import CompleteTaskDialog, { completeTask } from '../components/task/CompleteTaskDialog';
import { type MoveWhat } from '../utils/officeVisitMove';
import { ExportOnly } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

// ─── Constants ───────────────────────────────────────────────────────────────


const MEETING_ROOMS = ['Meeting Room A', 'Meeting Room B', 'Meeting Room C', 'Showroom 1', 'Showroom 2', 'Showroom Area', 'Theater', 'Lobby Marina', 'Showroom LoveIt'];

// Appointment status badge (custom look). Meaning follows utils/status 'plan' domain:
// pending = needs attention, confirmed = committed step, completed = good end, cancelled = neutral stop.
const STATUS: Record<string, { label: string; color: string; bg: string }> = {
  pending:    { label: 'Pending',    color: '#D97706', bg: '#FEF3C7' },
  confirmed:  { label: 'Confirmed',  color: '#2563EB', bg: '#EFF6FF' },
  checked_in: { label: 'Checked In', color: '#7C3AED', bg: '#F5F3FF' },
  completed:  { label: 'Completed',  color: '#16A34A', bg: '#ECFDF5' },
  cancelled:  { label: 'Cancelled',  color: '#475569', bg: '#F1F5F9' },
  no_show:    { label: 'No Show',    color: '#6B7280', bg: '#F9FAFB' },
};

const DAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SLOT_HEIGHT = 40;
const TIME_SLOTS = Array.from({ length: 28 }, (_, i) => {
  const h = Math.floor(i / 2) + 7;
  return `${String(h).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}`;
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmtTime(isoStr?: string) {
  if (!isoStr) return '';
  try { return new Date(isoStr).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; }
}
function toBKKDate(d: Date) {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
}
/** A YYYY-MM-DD kept in the address, or '' (anything else is not a day and is not used). */
function dayParam(v: string | null): string { return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
/** A comma list kept in the address, as ids. */
function listParam(v: string | null): string[] { return (v ?? '').split(',').map((x) => x.trim()).filter(Boolean); }
// Category (owner, 2026-11-18): ONE list for the whole page - utils/activityCategory.ts. The server
// decides each item's category and sends it as `category`; the two-entry workflow list that used to
// live here (Visit Agency / Call / Text) is two of its entries.
const APPT_LIST_PAGE_SIZE = 50;
function categoryLabel(a: { category?: string | null; workflowTemplate?: string | null; meetingType?: string; meetingMode?: string | null }) {
  if (a.category && activityCategoryLabel(a.category)) return activityCategoryLabel(a.category);
  if (a.meetingMode) return meetingModeLabel(a.meetingMode);
  if (planTypeLabel(a)) return planTypeLabel(a);
  return MEETING_TYPES.find(m => m.key === a.meetingType)?.label ?? a.meetingType ?? '—';
}
// #all-appointments-report — presentation labels for the management PDF (structured values → readable text).
const APPT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending', waiting_confirmation: 'Waiting Confirmation', confirmed: 'Confirmed', rescheduled: 'Rescheduled',
  checked_in: 'Checked In', completed: 'Completed', no_show: 'No Show', cancelled: 'Cancelled',
};
function makeBKK(date: string, time: string) {
  return `${date}T${time}:00+07:00`;
}
// Who the appointment is with — the agency, or (Direct Customer gallery appointment) the customer.
function apptWho(a: { agency?: { name?: string } | null; customerName?: string | null; contactPerson?: string | null; identityHidden?: boolean }) {
  // Another seller's customer: the server sends the slot with the customer blanked
  // (api appointment-access.ts maskAppointment) - say so rather than "Direct customer".
  if (a.identityHidden) return 'Booked (customer hidden)';
  return a.agency?.name ?? a.customerName ?? a.contactPerson ?? 'Direct customer';
}
/** A stored key read as words: "bring_customer" → "Bring customer". Text that is already words is left alone. */
function humanKey(k?: string | null) {
  if (!k) return '';
  if (!/_/.test(k) && /[A-Z ]/.test(k)) return k;
  const s = k.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
/**
 * Everything written about one Overview item, as two sections (owner, 2026-12-10: "show report, and
 * activities plan"): what was PLANNED, then what the REPORT says came of it. Empty fields are left
 * out rather than shown as dashes, so a short item stays short. `reportAt` is when the report was
 * written; `reported` is false when nothing has been reported yet, which the row says in words.
 */
type DetailLine = [string, string];
function overviewSections(a: Appointment): { plan: DetailLine[]; report: DetailLine[]; reported: boolean; reportAt: string } {
  const plan: DetailLine[] = [];
  const report: DetailLine[] = [];
  const add = (to: DetailLine[], label: string, v?: string | null) => { const t = (v ?? '').trim(); if (t) to.push([label, t]); };
  const day = (v?: string | null) => (v ? formatDate(v) : '');
  if (a.sourceType === 'site_visit') {
    add(plan, 'Purpose', (a.planPurposes ?? []).map(humanKey).join(', '));
    add(plan, 'Call / text', humanKey(a.plannedCommunicationType));
    add(plan, 'Request', a.requestDetails);
    add(plan, 'Note', a.planNote);
    add(plan, 'Cancel reason', a.cancelNote);
    const r = a.planReport;
    add(report, 'Done by', [humanKey(a.communicationType), a.communicationPlatform].filter(Boolean).join(' · '));
    add(report, 'Spoke with', r?.recipientName);
    add(report, 'Summary', r?.summary);
    add(report, 'Conversation', r?.conversation);
    add(report, 'Problems', r?.problems);
    add(report, 'Interest', humanKey(r?.interestLevel));
    add(report, 'Outcome', [humanKey(a.outcome), a.outcomeNote].filter(Boolean).join(' - '));
    add(report, 'Next plan', r?.actionPlan);
    add(report, 'Next action', [humanKey(a.nextActionType), day(a.nextActionAt)].filter(Boolean).join(' · '));
    add(report, 'Next visit', day(r?.nextVisitDate));
    return { plan, report, reported: !!r || report.length > 0, reportAt: r?.createdAt ? formatDateTime(r.createdAt) : '' };
  }
  add(plan, 'Purpose', a.purpose);
  add(plan, 'Notes', a.notes);
  add(plan, 'Cancel reason', a.cancelReason);
  const r = a.report;
  if (r?.purpose && r.purpose !== a.purpose) add(report, 'Purpose', r.purpose);
  add(report, 'Attendees', r?.attendees);
  add(report, 'Result', r?.result);
  add(report, 'Next action', r?.nextAction);
  add(report, 'Next appointment', day(r?.nextApptDate));
  add(report, 'Remarks', r?.remarks);
  return { plan, report, reported: !!r, reportAt: r?.createdAt ? formatDateTime(r.createdAt) : '' };
}
/** One section of an Overview row - "Plan" or "Report" - as label / text pairs, or a line saying it is empty. */
function OverviewSection({ title, lines, empty, warn }: { title: string; lines: DetailLine[]; empty: string; warn?: boolean }) {
  return (
    <Box sx={{ mt: 1 }}>
      <Typography variant="caption" fontWeight={800} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>{title}</Typography>
      {lines.length ? (
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'max-content 1fr' }, columnGap: 1.5, rowGap: 0.25 }}>
          {lines.map(([label, text]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="body2" color="text.secondary" fontWeight={600}>{label}</Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Typography>
            </Box>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" color={warn ? 'warning.main' : 'text.disabled'} fontWeight={warn ? 600 : 400}>{empty}</Typography>
      )}
    </Box>
  );
}
/**
 * The times of one Overview item (owner, 2026-12-10: "add time of activities"). `main` is the time it
 * was planned for; an item planned without one shows when it was done instead (the call, the check-in
 * or the arrival), so every worked item has a time. `done` is that moment, said in words.
 */
function overviewTimes(a: Appointment): { main: string; mainLabel: string; end: string; done: string } {
  const isPlan = a.sourceType === 'site_visit';
  const planned = isPlan ? (a.planTime ?? '') : fmtTime(a.startTime);
  const end = isPlan ? '' : fmtTime(a.endTime);
  const doneParts: string[] = [];
  if (isPlan && a.communicationAt) doneParts.push(`${a.communicationType === 'text' ? 'Texted' : 'Called'} ${fmtTime(a.communicationAt)}`);
  if (a.checkInAt) doneParts.push(`${isPlan ? 'In' : 'Arrived'} ${fmtTime(a.checkInAt)}`);
  if (a.checkOutAt) doneParts.push(`Out ${fmtTime(a.checkOutAt)}`);
  if (planned) return { main: planned, mainLabel: 'Planned', end, done: doneParts.join(' · ') };
  const first = isPlan && a.communicationAt ? fmtTime(a.communicationAt) : a.checkInAt ? fmtTime(a.checkInAt) : '';
  if (first) return { main: first, mainLabel: isPlan && a.communicationAt ? (a.communicationType === 'text' ? 'Texted' : 'Called') : (isPlan ? 'Checked in' : 'Arrived'), end: '', done: doneParts.slice(1).join(' · ') };
  return { main: '', mainLabel: '', end: '', done: '' };
}
const GALLERY_MODES = ['marina_office', 'online_meeting', 'project_visit'];
// `sale.id` is a User id on an appointment, but on a merged site-visit row whose employee has no
// login the server falls back to the EMPLOYEE id — so a site-visit row's face is looked up by name.
function saleUserId(a: { sourceType?: string; sale?: { id: string } }) {
  return a.sourceType === 'site_visit' ? undefined : a.sale?.id;
}
function getColor(apptType: string, meetingType?: string) {
  // gallery appointments store their meeting mode in apptType
  if (GALLERY_MODES.includes(apptType)) return meetingModeColor(apptType);
  // สีตรงกับ Matrix (V เขียว · C ม่วง · B ชมพู) - the Matrix's own table (utils/matrixActivity.ts), so the
  // green of V is the Matrix's green and not a second one (owner, 2026-12-15)
  if (apptType === 'site_visit') return MATRIX_META.visit.color;
  if (apptType === 'call') return MATRIX_META.call.color;
  if (apptType === 'bring_customer') return MATRIX_META.bring_customer.color;
  return MEETING_TYPES.find(m => m.key === meetingType)?.color ?? '#2563EB';
}
/** A row's colour: a visit plan's Agency Matrix colour when the server sent one, else by its kind. */
function rowColor(a: { sourceType?: string; color?: string | null; apptType: string; meetingType?: string }) {
  return (a.sourceType === 'site_visit' && a.color) || getColor(a.apptType, a.meetingType);
}
function getMonthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const startDay = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const days: Date[] = [];
  for (let i = 0; i < startDay; i++) days.push(new Date(year, month, 1 - (startDay - i)));
  for (let d = 1; d <= daysInMonth; d++) days.push(new Date(year, month, d));
  while (days.length < 42) { const p = days[days.length - 1]; days.push(new Date(p.getFullYear(), p.getMonth(), p.getDate() + 1)); }
  return days;
}
function getWeekDays(date: Date): Date[] {
  const day = date.getDay();
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(date); d.setDate(date.getDate() - day + i); return d; });
}

/**
 * The Category picker - the same list on the Overview, the Calendar and All Appointments. A tab that
 * cannot hold a category (office visits, next plans and tasks are on the Calendar only) shows it
 * greyed as "Calendar only" instead of offering a filter that would always answer zero; one that is
 * already chosen stays enabled so it can be taken off.
 */
function CategorySelect({ value, onChange, sources, minWidth = 170 }: {
  value: string[]; onChange: (v: string[]) => void; sources: readonly ActivitySource[]; minWidth?: number;
}) {
  return (
    <FormControl size="small" sx={{ minWidth }}>
      <InputLabel shrink>Category</InputLabel>
      <Select multiple displayEmpty notched value={value} label="Category"
        onChange={(e) => { const v = e.target.value as unknown as string[] | string; onChange(typeof v === 'string' ? v.split(',').filter(Boolean) : v); }}
        renderValue={(sel) => categoriesSummary(sel as string[])}>
        {ACTIVITY_CATEGORIES.map((c) => {
          const fits = categoryFits(c.key, sources);
          return (
            <MenuItem key={c.key} value={c.key} disabled={!fits && !value.includes(c.key)}>
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: c.color, mr: 1, flexShrink: 0 }} />
              {c.label}{fits ? '' : ' (Calendar only)'}
            </MenuItem>
          );
        })}
      </Select>
    </FormControl>
  );
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface CalendarEvent {
  id: string; sourceType: 'appointment' | 'site_visit' | 'office_visit' | 'task' | 'next_plan';
  title: string; date: string; startTime?: string; endTime?: string;
  status: string; apptType: string; meetingType?: string;
  meetingMode?: string | null; // set = gallery appointment (opens its own dialog)
  agencyId?: string | null; agencyName?: string | null; saleId?: string; saleName?: string;
  color: string; apptNo?: string; meetingRoom?: string;
  purpose?: string; customerName?: string; photoCount?: number;
  // ── next_plan only ──
  // The follow-up written on an office visit, shown on the day it is DUE rather than the day the
  // visit happened. Its `id` is prefixed (`np:<visitId>`) so it cannot collide with the visit's own
  // event on another day; `visitId` is the one to open.
  visitId?: string; nextAction?: string; plannedOn?: string; statusLabel?: string;
  category?: string; // the page's one category list - decided by the server
  // ── site_visit only (owner, 2026-12-15) ──
  // The Agency Matrix letter the server gave the plan; `color` is that letter's Matrix colour.
  // `employeeId` finds the seller's face when the seller has no login (`saleId` is a user id).
  matrixLetter?: string; employeeId?: string;
}
interface Appointment {
  id: string; sourceType?: string; apptNo: string; status: string; apptType: string; meetingType: string;
  workflowTemplate?: string | null; // #all-appointments — Category discriminator (routine_visit / call_appointment)
  category?: string; // utils/activityCategory.ts - decided by the server
  meetingMode?: string | null; customerName?: string | null; // gallery appointments
  apptDate: string; startTime: string; endTime: string;
  // null on a Direct Customer gallery appointment
  agency: { id: string; name: string; code: string; phone?: string } | null;
  sale?: { id: string; name: string };
  closer?: { id: string; name: string };
  createdBy?: { id: string; name: string };
  contactPerson?: string; contactPhone?: string; meetingRoom?: string;
  purpose?: string; participantIds?: string[]; notes?: string;
  checkInAt?: string; checkOutAt?: string; cancelReason?: string;
  receptionName?: string; meetingRoomActual?: string;
  report?: { purpose?: string; attendees?: string; result?: string; nextAction?: string; topics?: string; promotions?: string; projects?: string; newLeads?: number; salesOpportunity?: string; interestScore?: number; nextApptDate?: string; remarks?: string; createdAt?: string };
  // ── a visit plan merged into the Overview (sourceType 'site_visit') - the plan's own words ──
  planTime?: string | null; planNote?: string | null; planPurposes?: string[]; requestDetails?: string | null;
  priority?: string | null; communicationType?: string | null; outcome?: string | null; outcomeNote?: string | null;
  plannedCommunicationType?: string | null; communicationPlatform?: string | null; communicationAt?: string | null;
  cancelNote?: string | null; nextActionType?: string | null; nextActionAt?: string | null;
  planReport?: { summary?: string | null; conversation?: string | null; problems?: string | null; actionPlan?: string | null; interestLevel?: string | null; nextVisitDate?: string | null; recipientName?: string | null; createdAt?: string | null } | null;
  // a plan's Agency Matrix letter and colour, and its card (owner, 2026-12-15) - api plan-card.ts
  matrixLetter?: string | null; color?: string | null; planCard?: PlanCard | null; employeeId?: string | null;
}
interface DashboardData {
  total: number; confirmed: number; pending: number; cancelled: number;
  completed: number; noShow: number; todayItems: Appointment[];
  /** Open items dated before `today` - overlaps the figures above, so it is never summed. */
  overdue?: number;
  /** The server's Bangkok day, which the Overdue rule compares with (not the browser's clock). */
  today?: string;
  /** The period the server actually counted, so the cards can be labelled with it. */
  range?: { from: string; to: string; isToday: boolean };
}
interface AgencyOpt { id: string; name: string; code: string; phone?: string; managerName?: string; assignments?: { employee?: { name?: string } | null }[]; }
const agencySeller = (o?: AgencyOpt | string | null) => {
  if (!o || typeof o === 'string') return '';
  const names = (o.assignments ?? []).map(a => a.employee?.name).filter(Boolean);
  return names.length ? ` — ${names.join(', ')}` : '';
};
// `/users/options` returns id + name only; role filtering is applied server-side.
interface UserOpt { id: string; name: string; }

const blankForm = () => ({
  agencyId: '', agencyName: '', contactPerson: '', contactPhone: '',
  saleId: '', saleName: '', closerId: '', closerName: '',
  apptType: 'showroom', meetingType: 'project_presentation',
  meetingRoom: '', apptDate: toBKKDate(new Date()),
  startTime: '09:00', endTime: '10:00', purpose: '', notes: '',
  projectId: '', projectName: '', customerName: '',
});

// ─── Component ────────────────────────────────────────────────────────────────

export default function AppointmentPage() {
  const { user } = useAuth();
  const photos = useStaffPhotos();
  const isAdmin = can(user, ADMIN_ROLES);
  // ลบงานได้เฉพาะ Agency Support Manager ขึ้นไป — เช็คจาก role ถาวร (ไม่ใช่ activeRole) เหมือนฝั่ง API
  const canDeleteAppt = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '')
    || ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '');
  const isCloser = can(user, ADMIN_OR_CLOSER_ROLES);

  const [searchParams, setSearchParams] = useSearchParams();
  const initialView = (['dashboard', 'calendar', 'list', 'saleplan', 'meetinglog'].includes(searchParams.get('view') ?? '')
    ? searchParams.get('view')
    : 'dashboard') as 'dashboard' | 'calendar' | 'list' | 'saleplan' | 'matrix' | 'meetinglog';
  // Each view switch is its own entry (below); the view is kept with it, so Back to an entry shows the
  // view it was on and not the last one chosen (usePageState).
  const [view, setView] = usePageState<'dashboard' | 'calendar' | 'list' | 'saleplan' | 'matrix' | 'meetinglog'>('appointments.view', initialView);
  const isMobile = useMediaQuery('(max-width:600px)');
  // Pushes: switching view is one deliberate click, so Back should return to the view you left.
  // The `?appointment=` cleanup below still replaces — pushing there would make Back reopen the
  // dialog you just closed.
  const changeView = (v: 'dashboard' | 'calendar' | 'list' | 'saleplan' | 'matrix' | 'meetinglog') => {
    setView(v);
    setSearchParams((p) => { p.set('view', v); return p; });
  };
  // ?date=YYYY-MM-DD opens the calendar on that day: a planned step on a lead links to its own day
  const linkedDay = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get('date') ?? '') ? new Date(`${searchParams.get('date')}T12:00:00`) : null;
  const openDay = linkedDay && !Number.isNaN(linkedDay.getTime()) ? linkedDay : null;
  // ?cal= keeps the calendar's mode across a visit to another page and Back (owner, 2026-12-10:
  // "when we click on activities and go back need to show same date we was before").
  const linkedMode = (['month', 'week', 'day'] as const).find((m) => m === searchParams.get('cal'));
  const [calMode, setCalMode] = useState<'month' | 'week' | 'day'>(linkedMode ?? (openDay ? 'day' : 'month'));
  const [curDate, setCurDate] = useState(openDay ?? new Date());

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  // Which overview figure is filtering the list under it - 'all' is none (see overviewBuckets.ts).
  const [overviewFilter, setOverviewFilter] = useState<OverviewFilter>(() =>
    (['confirmed', 'pending', 'completed', 'no_show', 'cancelled', 'overdue'] as const).find((f) => f === searchParams.get('ovFig')) ?? 'all');
  // Overview search (owner, 2026-11-18: "by day, by sales"). Blank dates = the period the
  // Calendar tab is showing, as before; a date typed here overrides it for the overview only.
  const [ovFrom, setOvFrom] = useState(() => dayParam(searchParams.get('ovFrom')));
  const [ovTo, setOvTo] = useState(() => dayParam(searchParams.get('ovTo')));
  const [ovSellers, setOvSellers] = useState<string[]>(() => listParam(searchParams.get('ovSales')));
  // ... and by closer, category and status (same day). All four are applied by the SERVER to every
  // figure and to the list, so a clicked figure still lists exactly as many rows as it shows.
  const [ovClosers, setOvClosers] = useState<string[]>(() => listParam(searchParams.get('ovClosers')));
  const [ovCategories, setOvCategories] = useState<string[]>(() => listParam(searchParams.get('ovCats')));
  const [ovStatus, setOvStatus] = useState(() => searchParams.get('ovStatus') ?? '');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [appts, setAppts] = useState<Appointment[]>([]);
  const [apptTotal, setApptTotal] = useState(0);

  const addOpen = false; // the old create form is retired — New Appointment opens the gallery booking form
  const [editOpen, setEditOpen] = useState(false);
  // An appointment opened on the page is a step of the history: Back from a page opened in it comes
  // back to it, and Back with it open closes it. One a link opened (`?appointment=`) is shown on the
  // link's own entry, as before (`shownHere`).
  const [detailId, stepDetailId, setDetailIdHere] = usePageState<string | null>('appointments.detail', null, { step: true });
  const routerNav = useNavigate();
  // Rows can be real appointments or site-visit plans (from "+ Add Plan") — open the right screen
  // Gallery appointments (meetingMode set) open their own dialog — history, postpone, cancel with reason.
  const [galleryNewOpen, setGalleryNewOpen] = useState(false);
  const [galleryDetailId, stepGalleryDetailId, setGalleryDetailIdHere] = usePageState<string | null>('appointments.galleryDetail', null, { step: true });
  const linkOpens = useRef(false);
  const setDetailId = (id: string | null) => (linkOpens.current ? setDetailIdHere : stepDetailId)(id);
  const setGalleryDetailId = (id: string | null) => (linkOpens.current ? setGalleryDetailIdHere : stepGalleryDetailId)(id);
  /** What `open` shows goes on the entry on screen: no step of the history is added for it. */
  const shownHere = (open: () => void) => { linkOpens.current = true; try { open(); } finally { linkOpens.current = false; } };
  // Notifications (alarm, booked, postponed, cancelled) link to /appointments?appointment=<id>,
  // and so do the two lists that hold BOTH kinds of row — My Day and the Dashboard's Today card.
  const linkedAppointment = searchParams.get('appointment');
  const dropLinkParam = () => {
    if (linkedAppointment) setSearchParams((p) => { p.delete('appointment'); return p; }, { replace: true });
  };
  const closeGalleryDetail = () => { setGalleryDetailId(null); dropLinkParam(); };
  const closeOldDetail = () => { setDetailId(null); setDetail(null); dropLinkParam(); };
  const openAppointment = (id: string, meetingMode?: string | null) => {
    if (meetingMode) { setGalleryDetailId(id); return; }
    setDetailId(id); setDetail(null);
  };
  /**
   * A link carries an id and nothing else, so the kind has to be looked up before a dialog is
   * chosen. `GET /appointments/:id` answers for both kinds and returns `meetingMode`; the gallery
   * one would refuse an old-form row with "This is an appointment from the old form."
   *
   * This used to open the gallery dialog unconditionally, so every link to an old-form appointment
   * opened a dialog that could only show that error. Nothing linked to one until the lists started
   * holding both kinds — which is exactly what this round added.
   */
  useEffect(() => {
    if (!linkedAppointment) return;
    let cancelled = false;
    api.get(`/appointments/${linkedAppointment}`)
      .then((r) => { if (!cancelled) shownHere(() => openAppointment(linkedAppointment, r.data?.meetingMode)); })
      // The id may be gone or unreadable; the gallery dialog reports that case properly already.
      .catch(() => { if (!cancelled) setGalleryDetailIdHere(linkedAppointment); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedAppointment]);
  const openRow = (a: { id: string; sourceType?: string; meetingMode?: string | null }) => {
    if (a.sourceType === 'site_visit') { routerNav(`/visits/${a.id}`); return; }
    openAppointment(a.id, a.meetingMode);
  };
  const [detail, setDetail] = useState<Appointment | null>(null);
  const [ovDetail, setOvDetail] = useState<OfficeVisit | null>(null);
  // Which calendar entry opened it: the visit, or the next plan written on it (that one is moved as
  // the next plan - components/CalendarOfficeVisitDialog.tsx).
  const [ovOpenedFrom, setOvOpenedFrom] = useState<MoveWhat>('visit');
  const openOfficeVisit = (id: string, from: MoveWhat = 'visit') => {
    officeVisitsApi.get(id).then((v) => { setOvOpenedFrom(from); setOvDetail(v); }).catch((e) => toast.error(errMsg(e)));
  };
  // แก้ site-visit plan ในปฏิทินโดยตรง (สถานะ / เลื่อนวัน) — docx 114
  const [planEditId, setPlanEditId] = useState<string | null>(null);
  const [taskEdit, setTaskEdit] = useState<CalendarEvent | null>(null);

  /**
   * One place that knows what clicking a calendar event does.
   *
   * There were five copies of this decision — the month chip, the week cell, the day cell, the day
   * detail's View button, and the list row — and they had drifted: the week and day cells handled
   * two of the four sources and silently did nothing for the other two, and the day detail's `else`
   * branch opened an APPOINTMENT detail for whatever id it was given. Adding a fifth source to four
   * of those and missing the fifth is exactly how a feature ships half-working, so they collapse to
   * this. A next plan opens the office visit it was written on — that is where the date, the status
   * and the plan text are edited.
   */
  const openCalendarEvent = (ev: CalendarEvent, after?: () => void) => {
    switch (ev.sourceType) {
      case 'appointment': openAppointment(ev.id, ev.meetingMode); break;
      case 'office_visit': openOfficeVisit(ev.id); break;
      case 'next_plan': openOfficeVisit(ev.visitId ?? ev.id, 'next_plan'); break;
      case 'site_visit': setPlanEditId(ev.id); break;
      case 'task': setTaskEdit(ev); break;
      default: return; // an unknown source does nothing rather than opening the wrong dialog
    }
    after?.();
  };

  // ลบงาน (soft delete) — ระบบเก็บ log ว่าใครลบไว้ และงานจะหายจากทุกหน้า/รายงาน
  const [deleteTarget, setDeleteTarget] = useState<Appointment | null>(null);
  const deleteAppt = (a: Appointment) => setDeleteTarget(a);
  const confirmDeleteAppt = async (reason: string) => {
    const a = deleteTarget;
    setDeleteTarget(null);
    if (!a) return;
    try {
      await api.delete(`/appointments/${a.id}`, { params: reason ? { reason } : undefined });
      fetchDashboard(); fetchEvents(); if (view === 'list') fetchList();
    } catch (e) { toast.error(errMsg(e)); }
  };
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [cancelOldOpen, setCancelOldOpen] = useState(false); // old-form appointment: cancel needs a reason
  const [reportOpen, setReportOpen] = useState(false);
  const [workflowOpen, setWorkflowOpen] = useState(false);
  const [dayDetailOpen, setDayDetailOpen] = useState(false);
  const [dayDetailDate, setDayDetailDate] = useState<string | null>(null);
  const [dayDetailEvents, setDayDetailEvents] = useState<CalendarEvent[]>([]);
  // The cards of the plans on the opened day, read when the day is opened - never for the month.
  const dayCards = usePlanCards(dayDetailOpen ? dayDetailEvents.filter((e) => e.sourceType === 'site_visit').map((e) => e.id) : []);
  const [agencyDetailOpen, setAgencyDetailOpen] = useState(false);
  const [selectedAgencyId, setSelectedAgencyId] = useState<string | null>(null);

  const [form, setForm] = useState(blankForm());
  const [formInitial, setFormInitial] = useState(form);
  const [checkinForm, setCheckinForm] = useState({ receptionName: '', meetingRoomActual: '', notes: '' });
  const [reportForm, setReportForm] = useState({ purpose: '', attendees: '', result: '', nextAction: '', topics: '', promotions: '', projects: '', newLeads: 0, salesOpportunity: '', interestScore: 3, nextApptDate: '', remarks: '' });
  const [reportInitial, setReportInitial] = useState(reportForm);
  // Unsaved-changes guards for the long appointment + meeting-notes forms
  const formDirty = (addOpen || editOpen) && JSON.stringify(form) !== JSON.stringify(formInitial);
  const guardForm = useUnsavedGuard(formDirty);
  const guardReport = useUnsavedGuard(reportOpen && JSON.stringify(reportForm) !== JSON.stringify(reportInitial));
  // Draft only for a new appointment
  const apptDraft = useDraft<ReturnType<typeof blankForm>>('appointment-new', form, addOpen && formDirty);
  const [apptDraftHandled, setApptDraftHandled] = useState(false);
  // "New Appointment" books a gallery appointment. The old U/V/C/B create form is retired (it wrote to
  // the Agency Matrix); its edit form stays for appointments created with it.
  const openCreate = () => setGalleryNewOpen(true);
  const openReportForm = (next: typeof reportForm) => { setReportForm(next); setReportInitial(next); setReportOpen(true); };

  const [filterStatus, setFilterStatus] = useState(() => searchParams.get('status') ?? '');
  const [filterSearch, setFilterSearch] = useState(() => searchParams.get('q') ?? '');
  // Default = today (Thai timezone) so the page doesn't show everything on open. A date kept in the
  // address (even a cleared one, `from=`) wins, so Back shows the list that was left.
  const [filterFrom, setFilterFrom] = useState(() => (searchParams.has('from') ? dayParam(searchParams.get('from')) : toBKKDate(new Date())));
  const [filterTo, setFilterTo] = useState(() => (searchParams.has('to') ? dayParam(searchParams.get('to')) : toBKKDate(new Date())));
  // Several sellers at once (owner, 2026-10-02 - stage 2). An empty list means everyone, exactly
  // as the single empty value did, so an unfiltered page behaves as before.
  const [filterSellers, setFilterSellers] = useState<string[]>(() => listParam(searchParams.get('sales')));
  const [filterAgency, setFilterAgency] = useState(() => searchParams.get('agency') ?? '');
  // Several categories at once, from the page's one list (utils/activityCategory.ts). Empty = all.
  const [filterCategories, setFilterCategories] = useState<string[]>(() => listParam(searchParams.get('cats')));
  // #all-appointments — 0-based page for server pagination; kept for Back, Forward and a reload (usePageState)
  const [listPage, setListPage] = usePageState('appointments.listPage', 0);

  /**
   * The dates and filters live in the address too (owner, 2026-12-10: "when we click on activities
   * and go back need to show same date we was before"). Opening a plan goes to its own page; Back
   * comes here again and the state above is read back from these keys. Replaced, never pushed, so a
   * date picked here is not a step of its own in Back. A key at its default is left out.
   */
  useEffect(() => {
    const today = toBKKDate(new Date());
    // `date` alone opens the day view (a lead's planned step links that way), so a kept day always
    // carries its mode with it.
    const keepDay = toBKKDate(curDate) !== today || calMode !== 'month';
    const keep: Record<string, string | null> = {
      cal: keepDay ? calMode : null,
      date: keepDay ? toBKKDate(curDate) : null,
      ovFrom: ovFrom || null, ovTo: ovTo || null,
      ovSales: ovSellers.join(',') || null, ovClosers: ovClosers.join(',') || null,
      ovCats: ovCategories.join(',') || null, ovStatus: ovStatus || null,
      ovFig: overviewFilter !== 'all' ? overviewFilter : null,
      from: filterFrom !== today ? filterFrom : null, to: filterTo !== today ? filterTo : null,
      status: filterStatus || null, q: filterSearch || null, sales: filterSellers.join(',') || null,
      agency: filterAgency || null, cats: filterCategories.join(',') || null,
    };
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(keep)) { if (v === null) next.delete(k); else next.set(k, v); }
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [calMode, curDate, ovFrom, ovTo, ovSellers, ovClosers, ovCategories, ovStatus, overviewFilter,
    filterFrom, filterTo, filterStatus, filterSearch, filterSellers, filterAgency, filterCategories, searchParams, setSearchParams]);

  const [agencyOpts, setAgencyOpts] = useState<AgencyOpt[]>([]);
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);
  // sales + closers only, for the Sales filter (see loadUsers)
  const [sellerOpts, setSellerOpts] = useState<UserOpt[]>([]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30): the calendar and
  // list's days and sellers, and the overview's, follow the one choice
  usePageScope({
    dates: { value: { from: filterFrom, to: filterTo }, set: (d) => { setFilterFrom(d.from); setFilterTo(d.to); } },
    seller: { people: sellerOpts, current: filterSellers, set: (id) => setFilterSellers(id ? [id] : []) },
  });
  usePageScope({
    dates: { value: { from: ovFrom, to: ovTo }, set: (d) => { setOvFrom(d.from); setOvTo(d.to); } },
    seller: { people: sellerOpts, current: ovSellers, set: (id) => setOvSellers(id ? [id] : []) },
  });
  // Phase 2: Location master (#8) + Projects (#7)
  const [locations, setLocations] = useState<{ id: string; name: string; type: string }[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [locDlgOpen, setLocDlgOpen] = useState(false);
  const [newLocName, setNewLocName] = useState('');
  const reloadLocations = () => api.get('/locations').then((r) => setLocations(r.data)).catch(() => {});
  useEffect(() => {
    reloadLocations();
    api.get('/projects').then((r) => setProjects(r.data)).catch(() => {});
  }, []);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  /**
   * The window the Calendar tab is showing, in ONE place.
   *
   * The Overview counts the same window now (owner, 2026-10-26), and two copies of this
   * arithmetic would be two answers to one question the first time somebody edits one of them.
   */
  const calRange = useMemo(() => {
    let from: Date, to: Date;
    if (calMode === 'month') { from = new Date(curDate.getFullYear(), curDate.getMonth(), 1); to = new Date(curDate.getFullYear(), curDate.getMonth() + 1, 0); }
    else if (calMode === 'week') { const w = getWeekDays(curDate); from = w[0]; to = w[6]; }
    else { from = to = curDate; }
    return { from: toBKKDate(from), to: toBKKDate(to) };
  }, [calMode, curDate]);

  const overviewItems = useMemo(
    () => (dashboard ? dashboard.todayItems.filter((a) => inOverviewFilter(a, overviewFilter, dashboard.today)) : []),
    [dashboard, overviewFilter],
  );

  const ovRange = overviewRange(ovFrom, ovTo, calRange);
  const fetchDashboard = useCallback(async () => {
    setDashError(null);
    // The same window the Calendar tab is showing (owner, 2026-10-26) unless dates are typed on
    // the overview. A range whose end is before its start is said, not sent: the server would
    // answer it with an empty period that reads as "nothing happened".
    if (ovRange.error) { setDashboard(null); return; }
    const p = new URLSearchParams({ from: ovRange.from, to: ovRange.to });
    if (ovSellers.length) p.set('saleIds', ovSellers.join(','));
    if (ovClosers.length) p.set('closerIds', ovClosers.join(','));
    if (ovCategories.length) p.set('categories', ovCategories.join(','));
    if (ovStatus) p.set('status', ovStatus);
    try { const r = await api.get<DashboardData>(`/appointments/dashboard?${p}`); setDashboard(r.data); } catch (e) { setDashError(errMsg(e)); }
  }, [ovRange.from, ovRange.to, ovRange.error, ovSellers, ovClosers, ovCategories, ovStatus]);

  const fetchEvents = useCallback(async () => {
    try {
      const p = new URLSearchParams({ from: calRange.from, to: calRange.to });
      if (filterSearch) p.set('search', filterSearch);
      if (filterSellers.length) p.set('saleIds', filterSellers.join(','));
      // The calendar honours the Category now (owner, 2026-11-18) - the same list as the other tabs.
      if (filterCategories.length) p.set('categories', filterCategories.join(','));
      const r = await api.get<CalendarEvent[]>(`/appointments/calendar?${p}`);
      setEvents(r.data);
      setEventsError(null);
    } catch (e) { setEventsError(errMsg(e)); }
  }, [calRange, filterSearch, filterSellers, filterCategories]);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      const p = new URLSearchParams({ limit: String(APPT_LIST_PAGE_SIZE), offset: String(listPage * APPT_LIST_PAGE_SIZE) });
      if (filterStatus) p.set('status', filterStatus);
      if (filterSearch) p.set('search', filterSearch);
      if (filterFrom) p.set('from', filterFrom);
      if (filterTo) p.set('to', filterTo);
      if (filterSellers.length) p.set('saleIds', filterSellers.join(','));
      if (filterAgency) p.set('agencyId', filterAgency);
      // Category: the page's one list, applied by the server before it pages.
      if (filterCategories.length) p.set('category', filterCategories.join(','));
      const r = await api.get<{ total: number; items: Appointment[] }>(`/appointments?${p}`);
      setAppts(r.data.items);
      setApptTotal(r.data.total);
    } catch (e) { setListError(errMsg(e)); }
    finally { setLoading(false); }
  }, [filterStatus, filterSearch, filterFrom, filterTo, filterSellers, filterAgency, filterCategories, listPage]);

  // #all-appointments-report (Phase 2) — management PDF from the SAME filtered dataset as the list,
  // guided workflows only (Visit Agency / Call/Text). Requires a From/To range of at most 3 months.
  // #acal1 — All Appointments exports actual appointments now (routine visits & calls export from
  // Activity Plan → Routine Visits, Calls & Text). Same styled look, appointment-relevant columns.
  const exportAppointmentReport = async () => {
    if (!filterFrom || !filterTo) { setError('Select a From and To date (max 3 months) to export the report.'); return; }
    const f = new Date(`${filterFrom}T00:00:00.000Z`), t = new Date(`${filterTo}T00:00:00.000Z`);
    if (t < f) { setError('The To date is before the From date.'); return; }
    const maxT = new Date(f); maxT.setUTCMonth(maxT.getUTCMonth() + 3);
    if (t > maxT) { setError('The export date range cannot exceed 3 months.'); return; }
    try {
      const p = new URLSearchParams({ from: filterFrom, to: filterTo });
      if (filterStatus) p.set('status', filterStatus);
      if (filterSearch) p.set('search', filterSearch);
      if (filterSellers.length) p.set('saleIds', filterSellers.join(','));
      if (filterAgency) p.set('agencyId', filterAgency);
      const r = await api.get<{ from: string; to: string; rows: any[] }>(`/appointments/appointment-export?${p}`);
      const rows = r.data.rows ?? [];
      const dstr = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB') : '—');
      const timeStr = (x: any) => (x.startTime ? `${fmtTime(x.startTime)}–${fmtTime(x.endTime)}` : '—');
      openStyledReport({
        title: 'Appointments Report',
        subtitle: `${filterFrom} — ${filterTo}`,
        note: `Total ${rows.length}`,
        columns: [
          { label: 'Date', get: (x) => dstr(x.date) },
          { label: 'Time', get: (x) => timeStr(x) },
          { label: 'Salesperson', get: (x) => x.salesperson ?? '—' },
          { label: 'Closer', get: (x) => x.closer ?? '—' },
          { label: 'Agency / Customer', get: (x) => (x.agency ? `${x.agency.name}${x.agency.code ? ` (${x.agency.code})` : ''}` : x.source === 'direct' ? `${x.customer ?? '—'} (Direct)` : '—') },
          { label: 'Contact', get: (x) => [x.contactPerson, x.contactPhone].filter(Boolean).join(' · ') || '—' },
          { label: 'Category', get: (x) => categoryLabel(x) },
          { label: 'Location / Room', get: (x) => x.location ?? '—' },
          { label: 'Customer', get: (x) => x.customer ?? '—' },
          { label: 'Purpose', get: (x) => x.purpose ?? '—' },
          { label: 'Status', get: (x) => (APPT_STATUS_LABELS[x.status] ?? x.status ?? '—') },
        ],
        rows,
      });
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setError(msg ?? 'Failed to export report.');
    }
  };

  const fetchDetail = useCallback(async (id: string) => {
    setDetailError(null);
    try { const r = await api.get<Appointment>(`/appointments/${id}`); setDetail(r.data); } catch (e) { setDetailError(errMsg(e)); }
  }, []);

  useEffect(() => { fetchDashboard(); }, [fetchDashboard]);
  useEffect(() => { if (view === 'calendar' || exportDialogOpen) fetchEvents(); }, [view, exportDialogOpen, fetchEvents]);
  useEffect(() => { if (view === 'list') fetchList(); }, [view, fetchList]);
  // #all-appointments — any filter change returns to the first page (avoids landing on an out-of-range offset);
  // not when the page appears with the page it came Back with (useOnChange)
  useOnChange(() => { setListPage(0); }, [filterStatus, filterSearch, filterFrom, filterTo, filterSellers, filterAgency, filterCategories]);
  // a list that shrank under the page: its last page, once the server has said how many there are
  useEffect(() => {
    const last = Math.max(0, Math.ceil(apptTotal / APPT_LIST_PAGE_SIZE) - 1);
    if (apptTotal > 0 && listPage > last) setListPage(last);
  }, [apptTotal, listPage, setListPage]);
  useEffect(() => { if (detailId) fetchDetail(detailId); }, [detailId, fetchDetail]);
  // real-time: refetch the current view + dashboard when data changes from another device
  useRealtime(['appointments', 'plans', 'visits', 'matrix'], () => {
    fetchDashboard();
    if (view === 'calendar') fetchEvents();
    if (view === 'list') fetchList();
    if (detailId) fetchDetail(detailId);
  });

  const searchAgencies = useCallback(async (q: string) => {
    try {
      const r = await api.get<AgencyOpt[] | { items: AgencyOpt[] }>(`/agencies?q=${encodeURIComponent(q)}&limit=30`);
      const data = r.data as any;
      setAgencyOpts(Array.isArray(data) ? data : (data?.items ?? []));
    } catch { /* ignore */ }
  }, []);

  /**
   * Two lists, on purpose.
   *
   * `/users` is admin-only and was refused 9 times a day here. Its replacement returns names
   * without `role`, and this page needs both the whole roster (the Sale and Closer pickers, which
   * must keep offering everyone they offer today) and just sales+closers (the Sales filter, which
   * used to narrow `u.role` in the browser). Since `role` is no longer in the payload, the subset
   * has to be asked for separately rather than derived — which is the honest trade for not
   * handing every authenticated caller the role of every member of staff.
   */
  const loadUsers = useCallback(async () => {
    try {
      const [all, sellers] = await Promise.all([
        api.get<UserOpt[]>('/users/options'),
        api.get<UserOpt[]>('/users/options', { params: { role: 'sales,closer' } }),
      ]);
      setUserOpts(all.data ?? []);
      setSellerOpts(sellers.data ?? []);
    } catch { /* ignore */ }
  }, []);

  // Load the initial Sales + Agency lists on page entry (so filters/dropdowns have data immediately without opening a dialog)
  useEffect(() => { loadUsers(); searchAgencies(''); }, [loadUsers, searchAgencies]);

  const handleUpdate = async () => {
    if (!detail) return;
    setSaving(true); setError('');
    try {
      await api.patch(`/appointments/${detail.id}`, {
        ...form,
        startTime: makeBKK(form.apptDate, form.startTime),
        endTime: makeBKK(form.apptDate, form.endTime),
      });
      setEditOpen(false);
      fetchDetail(detail.id); fetchDashboard(); fetchEvents();
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const handleAction = async (action: string, data?: any) => {
    if (!detail) return;
    setSaving(true);
    try {
      await api.post(`/appointments/${detail.id}/${action}`, data ?? {});
      fetchDetail(detail.id); fetchDashboard(); fetchEvents();
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const handleCheckin = async () => { await handleAction('check-in', checkinForm); setCheckinOpen(false); };

  const handleReport = async () => {
    if (!detail) return;
    setSaving(true); setError('');
    try {
      await api.post(`/appointments/${detail.id}/report`, {
        ...reportForm,
        nextApptDate: reportForm.nextApptDate ? makeBKK(reportForm.nextApptDate, '09:00') : null,
      });
      setReportOpen(false);
      fetchDetail(detail.id);
    } catch (e) { setError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const openEdit = () => {
    if (!detail) return;
    const next = {
      agencyId: detail.agency?.id ?? '', agencyName: detail.agency?.name ?? '',
      contactPerson: detail.contactPerson ?? '', contactPhone: detail.contactPhone ?? '',
      saleId: detail.sale?.id ?? '', saleName: detail.sale?.name ?? '',
      closerId: detail.closer?.id ?? '', closerName: detail.closer?.name ?? '',
      apptType: detail.apptType, meetingType: detail.meetingType,
      meetingRoom: detail.meetingRoom ?? '',
      projectId: (detail as { projectId?: string }).projectId ?? '',
      projectName: (detail as { projectName?: string }).projectName ?? '',
      customerName: (detail as { customerName?: string }).customerName ?? '',
      apptDate: new Date(detail.startTime).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }),
      startTime: fmtTime(detail.startTime),
      endTime: fmtTime(detail.endTime),
      purpose: detail.purpose ?? '', notes: detail.notes ?? '',
    };
    setForm(next); setFormInitial(next); setError('');
    setEditOpen(true);
  };

  const navigate = (dir: -1 | 1) => {
    const d = new Date(curDate);
    if (calMode === 'month') d.setMonth(d.getMonth() + dir);
    else if (calMode === 'week') d.setDate(d.getDate() + dir * 7);
    else d.setDate(d.getDate() + dir);
    setCurDate(d);
  };

  const eventsOnDate = (dateStr: string) => events.filter(e => e.date === dateStr);

  const listEmpty = (filterStatus || filterSearch || filterSellers.length || filterAgency || filterCategories.length)
    ? <EmptyState title="No matching appointments" message="Try clearing the status, search, seller, agency or category filters." />
    : <EmptyState title="No appointments in this date range" message="Try a wider date range, or create a new appointment." onCreate={openCreate} createLabel="New Appointment" />;

  const StatusChip = ({ s }: { s: string }) => {
    const st = STATUS[s] ?? { label: s, color: '#6B7280', bg: '#F9FAFB' };
    return <Chip label={st.label} size="small" sx={{ bgcolor: st.bg, color: st.color, fontWeight: 600, border: `1px solid ${st.color}40` }} />;
  };
  // a gallery appointment speaks its own status words (Upcoming / Arrived / No-show / Cancelled)
  const RowStatus = ({ a }: { a: { status: string; meetingMode?: string | null } }) =>
    a.meetingMode ? <GalleryStatusChip status={a.status} /> : <StatusChip s={a.status} />;

  /**
   * The seller's face on every calendar entry (owner, 2026-12-15: "show the seller's photo on each
   * activity"). A plan is found by its employee id, the rest by the user id; initials when no photo.
   */
  const SellerFace = ({ ev, size = 14 }: { ev: CalendarEvent; size?: number }) => (ev.saleName ? (
    <Avatar src={staffPhotoFor(photos, { employeeId: ev.employeeId, userId: ev.saleId, name: ev.saleName })} alt="" title={ev.saleName}
      sx={{ width: size, height: size, fontSize: Math.round(size * 0.5), flexShrink: 0, bgcolor: 'grey.300', color: 'text.secondary', border: '1px solid rgba(255,255,255,0.85)' }}>
      {initialsOf(ev.saleName)}
    </Avatar>
  ) : null);

  // A plan carries its Agency Matrix letter and colour (owner, 2026-12-15); the text colour follows
  // the block, because the Matrix's U is a yellow that white text cannot be read on.
  const EventChip = ({ ev }: { ev: CalendarEvent }) => (
    <Box
      sx={{
        bgcolor: ev.color, color: textOn(ev.color), borderRadius: 0.5, px: 0.5, py: 0.15, mb: 0.25, fontSize: 10, fontWeight: 600,
        overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', display: 'flex', gap: 0.25, alignItems: 'center'
      }}
    >
      <SellerFace ev={ev} />
      {ev.matrixLetter && <span style={{ fontWeight: 800 }} title={matrixLabel(ev.matrixLetter)}>{matrixCode(ev.matrixLetter)}</span>}
      {ev.startTime && <span>{ev.startTime}</span>}
      <span onClick={e => { e.stopPropagation(); openCalendarEvent(ev); }} style={{ cursor: 'pointer', flex: 1, minWidth: 0, textOverflow: 'ellipsis', overflow: 'hidden' }} title={ev.sourceType === 'next_plan' ? [ev.title, ev.statusLabel, ev.nextAction, ev.plannedOn ? `from visit ${ev.plannedOn}` : ''].filter(Boolean).join(' • ') : ev.title}>
        {ev.title}
      </span>
      {!!ev.photoCount && <span style={{ whiteSpace: 'nowrap' }} title={`${ev.photoCount} photos`}>📷{ev.photoCount}</span>}
      {ev.agencyId && <span onClick={e => { e.stopPropagation(); setSelectedAgencyId(ev.agencyId ?? null); setAgencyDetailOpen(true); }} style={{ cursor: 'pointer', whiteSpace: 'nowrap' }} title="Agency details" role="button" aria-label="Agency details">📌</span>}
    </Box>
  );

  const FormDialog = ({ open, title, onClose, onSave, isNew }: { open: boolean; title: string; onClose: () => void; onSave: () => void; isNew?: boolean }) => (
    <Dialog open={open} maxWidth="md" fullWidth onClose={guardForm(onClose)}>
      <DialogTitle>
        <Box display="flex" justifyContent="space-between" alignItems="center">
          <Typography fontWeight={700}>{title}</Typography>
          <IconButton aria-label="Close" onClick={guardForm(onClose)}><Close /></IconButton>
        </Box>
      </DialogTitle>
      <DialogContent dividers>
        {isNew && !apptDraftHandled && !!apptDraft.saved && (
          <Alert severity="info" sx={{ mb: 2 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (apptDraft.saved) setForm(apptDraft.saved); setApptDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { apptDraft.clear(); setApptDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved appointment draft from before.
          </Alert>
        )}
        {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={2} mt={0}>
          <Grid item xs={12} sm={8}>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Autocomplete
                sx={{ flex: 1 }}
                freeSolo options={agencyOpts}
                getOptionLabel={o => typeof o === 'string' ? o : `${o.name} (${o.code})${agencySeller(o)}`}
                inputValue={form.agencyName}
                onInputChange={(_, v) => { setForm(f => ({ ...f, agencyName: v })); searchAgencies(v); }}
                onChange={(_, v) => {
                  if (v && typeof v !== 'string') {
                    setForm(f => ({ ...f, agencyId: v.id, agencyName: v.name, contactPerson: v.managerName ?? f.contactPerson, contactPhone: v.phone ?? f.contactPhone }));
                  }
                }}
                renderInput={p => <TextField {...p} label="Agency *" size="small" fullWidth />}
              />
              {/* แว่นขยาย — ดูข้อมูล agency ที่เลือก */}
              <IconButton size="small" color="primary" aria-label="View agency details" disabled={!form.agencyId} title="View agency details"
                onClick={() => { if (form.agencyId) { setSelectedAgencyId(form.agencyId); setAgencyDetailOpen(true); } }}>
                <SearchRoundedIcon />
              </IconButton>
            </Stack>
          </Grid>
          <Grid item xs={12} sm={4}>
            <FormControl size="small" fullWidth>
              <InputLabel>Appointment Type</InputLabel>
              <Select value={form.apptType} label="Appointment Type" onChange={e => setForm(f => ({ ...f, apptType: e.target.value }))}>
                {/* ใช้ชื่อ/โค้ดเดียวกับ Matrix (P·C·V·U·B) เพื่อให้เลือกแล้วรู้ว่าจะไปลงช่องไหน */}
                <MenuItem value="site_visit">🚗 V · Visit Agency — we visit the Agency</MenuItem>
                <MenuItem value="showroom">🏢 U · Visit Us — the Agency comes to us</MenuItem>
                <MenuItem value="call">📞 C · Call / LINE — appointment by phone/LINE</MenuItem>
                <MenuItem value="bring_customer">💗 B · Bring Customer — the Agency brings a customer</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField size="small" fullWidth label="Contact Person" value={form.contactPerson} onChange={e => setForm(f => ({ ...f, contactPerson: e.target.value }))} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField size="small" fullWidth label="Phone Number" value={form.contactPhone} onChange={e => setForm(f => ({ ...f, contactPhone: e.target.value }))} />
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField size="small" fullWidth label="Date *" type="date" value={form.apptDate} onChange={e => setForm(f => ({ ...f, apptDate: e.target.value }))} InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField size="small" fullWidth label="Start Time" type="time" value={form.startTime} onChange={e => setForm(f => ({ ...f, startTime: e.target.value }))} InputLabelProps={{ shrink: true }} inputProps={{ step: 900 }} />
          </Grid>
          <Grid item xs={12} sm={4}>
            <TextField size="small" fullWidth label="End Time" type="time" value={form.endTime} onChange={e => setForm(f => ({ ...f, endTime: e.target.value }))} InputLabelProps={{ shrink: true }} inputProps={{ step: 900 }} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl size="small" fullWidth>
              <InputLabel>Meeting Type</InputLabel>
              <Select value={form.meetingType} label="Meeting Type" onChange={e => setForm(f => ({ ...f, meetingType: e.target.value }))}>
                {MEETING_TYPES.map(m => <MenuItem key={m.key} value={m.key}>{m.label}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl size="small" fullWidth>
              <InputLabel>Location / Showroom</InputLabel>
              <Select value={form.meetingRoom} label="Location / Showroom"
                onChange={e => { if (e.target.value === '__manage__') { setLocDlgOpen(true); return; } setForm(f => ({ ...f, meetingRoom: e.target.value })); }}>
                <MenuItem value="">—</MenuItem>
                {(locations.length ? locations.map(l => l.name) : MEETING_ROOMS).map(r => <MenuItem key={r} value={r}>{r}</MenuItem>)}
                <MenuItem value="__manage__" sx={{ color: 'primary.main', fontStyle: 'italic' }}>+ Manage locations…</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6}>
            <FormControl size="small" fullWidth>
              <InputLabel>Project</InputLabel>
              <Select value={form.projectId || (form.projectName ? '__other__' : '')} label="Project"
                onChange={e => { const v = e.target.value; if (v === '__other__') setForm(f => ({ ...f, projectId: '', projectName: f.projectName || ' ' })); else setForm(f => ({ ...f, projectId: v, projectName: '' })); }}>
                <MenuItem value="">—</MenuItem>
                {projects.map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
                <MenuItem value="__other__">Other (type manually)…</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          {(form.projectName || (!form.projectId && form.projectName === ' ')) && (
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth autoFocus label="Project Name (Other)" value={form.projectName.trim() === '' ? '' : form.projectName}
                onChange={e => setForm(f => ({ ...f, projectName: e.target.value }))} />
            </Grid>
          )}
          <Grid item xs={12} sm={6}>
            <TextField size="small" fullWidth label="Customer Name (brought by agency)" value={form.customerName}
              onChange={e => setForm(f => ({ ...f, customerName: e.target.value }))} />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              options={userOpts} getOptionLabel={o => o.name}
              value={userOpts.find(u => u.id === form.saleId) ?? null}
              onChange={(_, v) => setForm(f => ({ ...f, saleId: v?.id ?? '', saleName: v?.name ?? '' }))}
              renderInput={p => <TextField {...p} label="Sales" size="small" fullWidth />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              options={userOpts} getOptionLabel={o => o.name}
              value={userOpts.find(u => u.id === form.closerId) ?? null}
              onChange={(_, v) => setForm(f => ({ ...f, closerId: v?.id ?? '', closerName: v?.name ?? '' }))}
              renderInput={p => <TextField {...p} label="Closer (optional)" size="small" fullWidth />}
            />
          </Grid>
          <Grid item xs={12}>
            <TextField size="small" fullWidth label="Purpose" value={form.purpose} onChange={e => setForm(f => ({ ...f, purpose: e.target.value }))} />
          </Grid>
          <Grid item xs={12}>
            <TextField size="small" fullWidth label="Notes" value={form.notes} multiline rows={2} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={guardForm(onClose)}>Cancel</Button>
        <Button variant="contained" onClick={onSave} disabled={saving || !form.agencyId}>
          {saving ? <CircularProgress size={20} /> : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );

  return (
    <Box p={3}>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Activity Calendar</Typography>
          <Typography variant="body2" color="text.secondary">Combined Calendar · Showroom Appointments · Field Visits</Typography>
        </Box>
        <Box display="flex" gap={1} alignItems="center">
          <PageHistoryButton />
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>New Appointment</Button>
        </Box>
      </Box>

      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}

      {/* Tabs */}
      <Paper sx={{ mb: 2 }}>
        <Tabs value={view} onChange={(_, v) => changeView(v)} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: '1px solid #E2E8F0', px: 2 }}>
          <Tab value="dashboard" label="Overview" icon={<DashboardIcon />} iconPosition="start" />
          <Tab value="calendar" label="Calendar" icon={<CalendarMonth />} iconPosition="start" />
          <Tab value="list" label="All Appointments" icon={<ViewList />} iconPosition="start" />
          <Tab value="saleplan" label="Sale Plan" icon={<CalendarMonth />} iconPosition="start" />
          <Tab value="meetinglog" label="Meeting Log" icon={<ViewList />} iconPosition="start" />
        </Tabs>
      </Paper>

      {/* ── DASHBOARD ── */}
      {view === 'dashboard' && (
        <Box>
          {/* Search the overview by day and by seller. The figures AND the list follow it - the
              server counts with the same filter it lists with. */}
          <Paper sx={{ p: 1.5, mb: 2, bgcolor: 'action.hover' }}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
              <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} sx={{ width: 150 }}
                value={ovFrom || calRange.from} onChange={(e) => { setOvFrom(e.target.value); if (!ovTo) setOvTo(calRange.to); }} inputProps={{ 'aria-label': 'Overview from date' }} />
              <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} sx={{ width: 150 }}
                value={ovTo || calRange.to} onChange={(e) => { setOvTo(e.target.value); if (!ovFrom) setOvFrom(calRange.from); }} inputProps={{ 'aria-label': 'Overview to date' }} />
              <Button size="small" onClick={() => { const t = toBKKDate(new Date()); setOvFrom(t); setOvTo(t); }}>Today</Button>
              {/* A search box and an "All Sales" line in the list (owner, 2026-12-15). */}
              <PeopleFilterSelect label="Sales" allLabel="All Sales" noun="seller" people={sellerOpts} known={userOpts}
                value={ovSellers} onChange={setOvSellers} />
              {/* Appointment.closerId is a user id and the booking form lets anyone be the closer,
                  so the whole roster is offered - the same list the form picks from. */}
              <PeopleFilterSelect label="Closer" allLabel="All Closers" noun="closer" people={userOpts}
                value={ovClosers} onChange={setOvClosers} />
              <CategorySelect value={ovCategories} onChange={setOvCategories} sources={LIST_SOURCES} />
              <FormControl size="small" sx={{ minWidth: 140 }}>
                <InputLabel shrink>Status</InputLabel>
                <Select displayEmpty notched value={ovStatus} label="Status" onChange={(e) => setOvStatus(e.target.value)}>
                  <MenuItem value="">All statuses</MenuItem>
                  {OVERVIEW_STATUS_OPTIONS.map((o) => <MenuItem key={o.key} value={o.key}>{o.label}</MenuItem>)}
                </Select>
              </FormControl>
              {countActive(ovFrom, ovTo, ovSellers, ovClosers, ovCategories, ovStatus) > 0 && (
                <Button size="small" onClick={() => { setOvFrom(''); setOvTo(''); setOvSellers([]); setOvClosers([]); setOvCategories([]); setOvStatus(''); }}>Clear</Button>
              )}
            </Stack>
            {ovClosers.length > 0 && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                A visit plan has no closer, so with a closer chosen only appointments are counted.
              </Typography>
            )}
            {(ovStatus === 'overdue' || overviewFilter === 'overdue') && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                Overdue: not completed, cancelled or a no-show (a visit plan: not done or cancelled), dated before today.
              </Typography>
            )}
            {ovRange.error && <Alert severity="warning" sx={{ mt: 1 }}>{ovRange.error}</Alert>}
          </Paper>
          {ovRange.error ? null : dashboard ? (
            <>
              <Box display="grid" gap={2} mb={3}
                gridTemplateColumns={{ xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)', md: 'repeat(7, 1fr)' }}>
                {[
                  // The label follows the period the SERVER counted, not a word left over from
                  // when this was a today-only view. A card saying "Today" over a month's
                  // figures is the kind of wrong a reader has no way to notice.
                  { label: dashboard.range?.isToday === false ? 'Appointments in view' : "Today's Appointments", value: dashboard.total, color: '#4F46E5', filter: 'all' as const },
                  { label: 'Confirmed',             value: dashboard.confirmed, color: '#2563EB', filter: 'confirmed' as const },
                  { label: 'Pending',               value: dashboard.pending,   color: '#D97706', filter: 'pending' as const },
                  { label: 'Completed',             value: dashboard.completed, color: '#16A34A', filter: 'completed' as const },
                  { label: 'No Show',               value: dashboard.noShow,    color: '#6B7280', filter: 'no_show' as const },
                  { label: 'Cancelled',             value: dashboard.cancelled, color: '#DC2626', filter: 'cancelled' as const },
                  // Overdue overlaps the figures before it (an overdue item is also pending or
                  // confirmed) - its own figure, never part of a sum. Rule: utils/overviewBuckets.ts.
                  { label: 'Overdue',               value: dashboard.overdue ?? 0, color: '#B91C1C', filter: 'overdue' as const },
                ].map(k => (
                  <Box key={k.label}>
                    {/* A figure filters the list below it - the same response the figure was counted
                        from, so the list shows exactly that many (overviewBuckets.ts). A second click,
                        or the total, shows everything again. */}
                    <DrillDown
                      onClick={() => setOverviewFilter(overviewFilter === k.filter ? 'all' : k.filter)}
                      active={k.filter !== 'all' && overviewFilter === k.filter}
                      label={k.filter === 'all' ? `Show all ${k.value} appointments in view` : `Show the ${k.value} ${k.label.toLowerCase()}`}>
                      <Card variant="outlined" sx={{ borderTop: `3px solid ${k.color}` }}>
                        <CardContent sx={{ py: 1.5, px: 2, '&:last-child': { pb: 1.5 } }}>
                          <Typography variant="caption" color="text.secondary" display="block">{k.label}</Typography>
                          <Typography variant="h4" fontWeight={700} sx={{ color: k.color }}>{k.value}</Typography>
                        </CardContent>
                      </Card>
                    </DrillDown>
                  </Box>
                ))}
              </Box>

              <Paper variant="outlined" sx={{ p: 2 }}>
                <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
                  <Typography variant="subtitle1" fontWeight={700}>
                    {dashboard.range && !dashboard.range.isToday
                      ? `📅 ${formatDate(dashboard.range.from)} — ${formatDate(dashboard.range.to)}`
                      : `📅 Today — ${formatDate(new Date())}`}
                  </Typography>
                  <Tooltip title="Refresh"><IconButton size="small" aria-label="Refresh today's appointments" onClick={fetchDashboard}><Refresh /></IconButton></Tooltip>
                </Box>
                {overviewFilter !== 'all' && (
                  <Alert severity="info" sx={{ mb: 1.5 }}
                    action={<Button color="inherit" size="small" onClick={() => setOverviewFilter('all')}>Show all</Button>}>
                    {overviewFilterLine(overviewFilter, overviewItems.length, dashboard.todayItems.length)}
                  </Alert>
                )}
                {overviewFilter !== 'all' && overviewItems.length === 0 && dashboard.todayItems.length > 0 ? (
                  <EmptyState title="Nothing here in this period" message="No appointment or visit in this period is counted under this figure." />
                ) : dashboard.todayItems.length === 0 ? (
                  <EmptyState title="No appointments today" message="Appointments booked for today will appear here." onCreate={openCreate} createLabel="New Appointment" />
                ) : (
                  <Stack spacing={1.5}>
                    {overviewItems.map(a => {
                      // Owner, 2026-12-10: "add full data of this activities texts and information,
                      // and make the profile picture bigger". Every line written about the activity
                      // is shown in full (no clipping), and the people are shown with their faces.
                      const isPlan = a.sourceType === 'site_visit';
                      const t = overviewTimes(a);
                      const phone = a.contactPhone || a.agency?.phone;
                      const sec = overviewSections(a);
                      return (
                      <Box key={a.id} display="flex" gap={2} alignItems="flex-start"
                        sx={{ p: 1.5, border: '1px solid #E2E8F0', borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
                        onClick={() => openRow(a)}>
                        {/* a plan in its Agency Matrix colour, sent by the server (owner, 2026-12-15) */}
                        <Box sx={{ bgcolor: rowColor(a), color: textOn(rowColor(a)), borderRadius: 1, px: 1.5, py: 0.75, minWidth: 96, textAlign: 'center', flexShrink: 0 }}>
                          {isPlan && a.matrixLetter && <Typography variant="caption" display="block" fontWeight={800}>{matrixCode(a.matrixLetter)} · {matrixLabel(a.matrixLetter)}</Typography>}
                          <Typography variant="caption" display="block" fontWeight={600}>{a.apptDate ? formatDate(a.apptDate) : ''}</Typography>
                          {t.mainLabel && <Typography variant="caption" display="block" sx={{ opacity: 0.9 }}>{t.mainLabel}</Typography>}
                          <Typography variant="body1" fontWeight={800} lineHeight={1.2}>{t.main || 'No time set'}</Typography>
                          {t.end && <Typography variant="caption" display="block">to {t.end}</Typography>}
                          {t.done && <Typography variant="caption" display="block" fontWeight={600}>{t.done}</Typography>}
                        </Box>
                        <Box flex={1} minWidth={0}>
                          <Typography fontWeight={700}>{apptWho(a)}{a.agency?.code ? ` (${a.agency.code})` : ''}</Typography>
                          <Typography variant="body2" color="text.secondary">
                            {a.apptNo} · {categoryLabel(a)}
                            {a.meetingRoom && ` · ${a.meetingRoom}`}
                            {a.contactPerson && ` · Contact: ${a.contactPerson}`}
                            {phone && ` · ${phone}`}
                            {isPlan && a.priority && a.priority !== 'medium' && ` · ${humanKey(a.priority)} priority`}
                          </Typography>
                          <Stack direction="row" spacing={2.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                            {a.sale && <StaffName name={a.sale.name} userId={saleUserId(a)} employeeId={isPlan ? a.employeeId : undefined} size={40} sub="Sales" bold />}
                            {a.closer && <StaffName name={a.closer.name} userId={a.closer.id} size={40} sub="Closer" bold />}
                            {a.createdBy && a.createdBy.id !== a.sale?.id && <StaffName name={a.createdBy.name} userId={a.createdBy.id} size={40} sub="Booked by" />}
                          </Stack>
                          {isPlan && a.planCard && (
                            <PlanCardInfo card={a.planCard} planId={a.id} agencyId={a.agency?.id} agencyName={a.agency?.name} />
                          )}
                          <OverviewSection title="Plan" lines={sec.plan} empty="Nothing written on the plan" />
                          <OverviewSection
                            title={sec.reported ? `Report${sec.reportAt ? ` · written ${sec.reportAt}` : ''}` : 'Report'}
                            lines={sec.report}
                            empty={sec.reported ? 'Reported, nothing written' : 'No report yet'}
                            warn={!sec.reported && ['done', 'completed'].includes(a.status)}
                          />
                        </Box>
                        <Stack alignItems="flex-end" spacing={0.75} sx={{ flexShrink: 0 }}>
                          <RowStatus a={a} />
                          <Chip size="small" variant="outlined" color={sec.reported ? 'success' : 'default'}
                            label={sec.reported ? '✓ Report' : 'No report'} />
                        </Stack>
                        {canDeleteAppt && a.sourceType !== 'site_visit' && (
                          <Tooltip title="Delete appointment">
                            <IconButton size="small" color="error" aria-label="Delete appointment"
                              onClick={(e) => { e.stopPropagation(); deleteAppt(a); }}>
                              <DeleteOutline fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>
                      );
                    })}
                  </Stack>
                )}
              </Paper>
            </>
          ) : dashError ? (
            <LoadError what="today's appointments" error={dashError} onRetry={fetchDashboard} />
          ) : (
            <Box textAlign="center" py={8}><CircularProgress /></Box>
          )}
        </Box>
      )}

      {/* ── CALENDAR ── */}
      {view === 'calendar' && (
        <Box>
          {/* Nav */}
          <Box display="flex" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
            <Box display="flex" alignItems="center" gap={1}>
              <Tooltip title={`Previous ${calMode}`}><IconButton aria-label={`Previous ${calMode}`} onClick={() => navigate(-1)}><ChevronLeft /></IconButton></Tooltip>
              <Typography variant="h6" fontWeight={700} sx={{ minWidth: { xs: 130, sm: 240 } }} textAlign="center">
                {calMode === 'month' && formatDate(curDate, { month: 'short', year: 'numeric' })}
                {calMode === 'week' && (() => { const w = getWeekDays(curDate); return `${formatDate(w[0])} — ${formatDate(w[6])}`; })()}
                {calMode === 'day' && formatDate(curDate)}
              </Typography>
              <Tooltip title={`Next ${calMode}`}><IconButton aria-label={`Next ${calMode}`} onClick={() => navigate(1)}><ChevronRight /></IconButton></Tooltip>
              <Button size="small" variant="outlined" onClick={() => setCurDate(new Date())}>Today</Button>
            </Box>
            <Box display="flex" gap={1} alignItems="center">
              <ToggleButtonGroup value={calMode} exclusive onChange={(_, v) => v && setCalMode(v)} size="small">
                <ToggleButton value="month">Month</ToggleButton>
                <ToggleButton value="week">Week</ToggleButton>
                <ToggleButton value="day">Day</ToggleButton>
              </ToggleButtonGroup>
              <Tooltip title="Refresh"><IconButton size="small" aria-label="Refresh calendar" onClick={fetchEvents}><Refresh /></IconButton></Tooltip>
              <ExportOnly><Button size="small" variant="outlined" startIcon={<Download />} onClick={() => setExportDialogOpen(true)}>Export</Button></ExportOnly>
            </Box>
          </Box>

          {/* Filters & Legend */}
          <Paper sx={{ p: 1.5, mb: 1.5, bgcolor: 'action.hover' }}>
            <Stack spacing={1.5}>
              {/* Filter Controls */}
              <ResponsiveFilters
                activeCount={countActive(filterSearch, filterFrom, filterTo, filterSellers, filterCategories)}
                onClear={() => { setFilterSearch(''); setFilterFrom(''); setFilterTo(''); setFilterSellers([]); setFilterCategories([]); }}
              >
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                <TextField
                  size="small" label="Search" placeholder="Agency, person..."
                  value={filterSearch} onChange={e => setFilterSearch(e.target.value)}
                  sx={{ minWidth: 150 }}
                />
                <TextField
                  size="small" type="date" label="From"
                  InputLabelProps={{ shrink: true }}
                  value={filterFrom} onChange={e => setFilterFrom(e.target.value)}
                  sx={{ width: 140 }}
                />
                <TextField
                  size="small" type="date" label="To"
                  InputLabelProps={{ shrink: true }}
                  value={filterTo} onChange={e => setFilterTo(e.target.value)}
                  sx={{ width: 140 }}
                />
                <PeopleFilterSelect label="Sales" allLabel="All Sales" noun="seller" people={sellerOpts} known={userOpts}
                  value={filterSellers} onChange={setFilterSellers} minWidth={140} />
                {/* Every category the calendar shows (owner, 2026-11-18) - the calendar holds every kind. */}
                <CategorySelect value={filterCategories} onChange={setFilterCategories}
                  sources={['appointment', 'site_visit', 'office_visit', 'task', 'next_plan']} />
                <Button size="small" variant="contained" onClick={fetchEvents}>Search</Button>
                {(filterSearch || filterFrom || filterTo || filterSellers.length || filterCategories.length) && (
                  <Button size="small" variant="outlined" onClick={() => {
                    setFilterSearch(''); setFilterFrom(''); setFilterTo(''); setFilterSellers([]); setFilterCategories([]);
                  }}>Clear</Button>
                )}
              </Stack>
              </ResponsiveFilters>

              {/* Clickable Legend */}
              <Stack direction="row" spacing={0.5} flexWrap="wrap">
                <Typography variant="caption" sx={{ alignSelf: 'center', mr: 0.5 }}>Quick filter:</Typography>
                {/* The same list as the Category picker. These chips used to send keys the server
                    did not know (site_visit, showroom ...), so a chip that lit up filtered nothing. */}
                {ACTIVITY_CATEGORIES.map(({ key: k, label: l, color: c }) => {
                  const on = filterCategories.includes(k);
                  return (
                    <Chip
                      key={k} size="small" label={l}
                      clickable
                      onClick={() => setFilterCategories(on ? filterCategories.filter((x) => x !== k) : [...filterCategories, k])}
                      sx={{ bgcolor: on ? c : '#E2E8F0', color: on ? '#fff' : '#334155', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}
                    />
                  );
                })}
              </Stack>
              {/* A visit plan is painted as the Agency Matrix paints it (owner, 2026-12-15). */}
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center">
                <Typography variant="caption" sx={{ mr: 0.5 }}>Visit plans, as on the Agency Matrix:</Typography>
                {PLAN_MATRIX_TYPES.map((t) => (
                  <Chip key={t} size="small" label={`${MATRIX_META[t].code} · ${MATRIX_META[t].label}`}
                    sx={{ bgcolor: MATRIX_META[t].color, color: textOn(MATRIX_META[t].color), fontWeight: 600, fontSize: 11 }} />
                ))}
              </Stack>
            </Stack>
          </Paper>

          {eventsError && <LoadError what="calendar events" error={eventsError} onRetry={fetchEvents} />}

          {/* Month View */}
          {calMode === 'month' && (
            <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
              <Box display="grid" gridTemplateColumns="repeat(7, 1fr)" sx={{ borderBottom: '1px solid #E2E8F0' }}>
                {DAY_ABBR.map(d => <Box key={d} sx={{ p: 1, textAlign: 'center', fontWeight: 700, fontSize: 12, bgcolor: 'action.hover' }}>{d}</Box>)}
              </Box>
              <Box display="grid" gridTemplateColumns="repeat(7, 1fr)">
                {getMonthGrid(curDate.getFullYear(), curDate.getMonth()).map((day, i) => {
                  const ds = toBKKDate(day);
                  const dayEvts = eventsOnDate(ds);
                  const isToday = ds === toBKKDate(new Date());
                  const isCur = day.getMonth() === curDate.getMonth();
                  return (
                    <Box
                      key={i}
                      onClick={() => { setDayDetailDate(ds); setDayDetailEvents(dayEvts); setDayDetailOpen(true); }}
                      sx={{
                        minHeight: { xs: 62, sm: 90 }, p: 0.5, borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0',
                        bgcolor: isToday ? '#EFF6FF' : 'transparent', opacity: isCur ? 1 : 0.4,
                        cursor: 'pointer', '&:hover': { bgcolor: isToday ? '#DEE9F7' : '#F1F5F9' }
                      }}>
                      <Typography variant="caption" fontWeight={isToday ? 700 : 400} sx={{ display: 'block', mb: 0.25, color: isToday ? 'primary.main' : 'text.primary' }}>
                        {day.getDate()}
                      </Typography>
                      {dayEvts.slice(0, 3).map(ev => <EventChip key={ev.id} ev={ev} />)}
                      {dayEvts.length > 3 && <Typography variant="caption" color="text.secondary">+{dayEvts.length - 3}</Typography>}
                    </Box>
                  );
                })}
              </Box>
            </Paper>
          )}

          {/* Week View */}
          {calMode === 'week' && (
            <Paper variant="outlined" sx={{ overflow: 'auto' }}>
              <Box display="flex" minWidth={700}>
                <Box sx={{ width: 56, flexShrink: 0, borderRight: '1px solid #E2E8F0' }}>
                  <Box sx={{ height: 52, borderBottom: '1px solid #E2E8F0' }} />
                  <Box sx={{ height: 64, borderBottom: '2px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Typography sx={{ fontSize: 9 }} color="text.secondary">All day</Typography>
                  </Box>
                  {TIME_SLOTS.map(ts => (
                    <Box key={ts} sx={{ height: SLOT_HEIGHT, borderBottom: '1px solid #F1F5F9', px: 0.5, display: 'flex', alignItems: 'flex-start', pt: 0.25 }}>
                      {ts.endsWith('00') && <Typography sx={{ fontSize: 10 }} color="text.secondary">{ts}</Typography>}
                    </Box>
                  ))}
                </Box>
                {getWeekDays(curDate).map((day, di) => {
                  const ds = toBKKDate(day);
                  const dayEvts = eventsOnDate(ds).filter(e => e.startTime);
                  const allDayEvts = eventsOnDate(ds).filter(e => !e.startTime);
                  const isToday = ds === toBKKDate(new Date());
                  return (
                    <Box key={di} sx={{ flex: 1, borderRight: '1px solid #E2E8F0', minWidth: 90 }}>
                      <Box sx={{ height: 52, borderBottom: '1px solid #E2E8F0', textAlign: 'center', p: 0.5, bgcolor: isToday ? '#EFF6FF' : '#F8FAFC' }}>
                        <Typography variant="caption" display="block">{DAY_ABBR[di]}</Typography>
                        <Typography fontWeight={isToday ? 700 : 400} color={isToday ? 'primary' : 'text.primary'} sx={{ fontSize: 15 }}>{day.getDate()}</Typography>
                      </Box>
                      <Box sx={{ height: 64, overflowY: 'auto', borderBottom: '2px solid #E2E8F0', p: 0.25, bgcolor: '#FAFCFF' }}>
                        {allDayEvts.map(ev => <EventChip key={ev.id} ev={ev} />)}
                      </Box>
                      <Box sx={{ position: 'relative', height: TIME_SLOTS.length * SLOT_HEIGHT }}>
                        {TIME_SLOTS.map((_, si) => <Box key={si} sx={{ height: SLOT_HEIGHT, borderBottom: '1px solid #F1F5F9' }} />)}
                        {dayEvts.map(ev => {
                          const [sh, sm] = (ev.startTime ?? '07:00').split(':').map(Number);
                          const [eh, em] = (ev.endTime ?? '08:00').split(':').map(Number);
                          const topPx = ((sh - 7) * 2 + (sm >= 30 ? 1 : 0)) * SLOT_HEIGHT;
                          const hPx = Math.max(((eh - 7) * 2 + (em >= 30 ? 1 : 0) - ((sh - 7) * 2 + (sm >= 30 ? 1 : 0))) * SLOT_HEIGHT, SLOT_HEIGHT);
                          return (
                            <Box key={ev.id} onClick={() => openCalendarEvent(ev)}
                              sx={{ position: 'absolute', top: topPx, left: 2, right: 2, height: hPx, bgcolor: ev.color, color: textOn(ev.color), borderRadius: 0.5, p: 0.5, fontSize: 11, fontWeight: 600, overflow: 'hidden', cursor: 'pointer', '&:hover': { opacity: 0.85 }, zIndex: 1 }}>
                              <Box component="span" sx={{ display: 'inline-flex', verticalAlign: 'middle', mr: 0.5 }}><SellerFace ev={ev} size={16} /></Box>
                              {ev.startTime} {ev.title}
                            </Box>
                          );
                        })}
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            </Paper>
          )}

          {/* Day View */}
          {calMode === 'day' && (
            <Paper variant="outlined" sx={{ overflow: 'auto' }}>
              <Box display="flex" minWidth={320}>
                <Box sx={{ width: 56, flexShrink: 0, borderRight: '1px solid #E2E8F0' }}>
                  <Box sx={{ height: 52, borderBottom: '1px solid #E2E8F0' }} />
                  <Box sx={{ height: 72, borderBottom: '2px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Typography sx={{ fontSize: 9 }} color="text.secondary">All day</Typography>
                  </Box>
                  {TIME_SLOTS.map(ts => (
                    <Box key={ts} sx={{ height: SLOT_HEIGHT, borderBottom: '1px solid #F1F5F9', px: 0.5, display: 'flex', alignItems: 'flex-start', pt: 0.25 }}>
                      {ts.endsWith('00') && <Typography sx={{ fontSize: 10 }} color="text.secondary">{ts}</Typography>}
                    </Box>
                  ))}
                </Box>
                <Box flex={1}>
                  <Box sx={{ height: 52, borderBottom: '1px solid #E2E8F0', p: 1, textAlign: 'center', bgcolor: '#EFF6FF' }}>
                    <Typography fontWeight={700}>{formatDate(curDate)}</Typography>
                  </Box>
                  <Box sx={{ height: 72, overflowY: 'auto', borderBottom: '2px solid #E2E8F0', p: 0.5, bgcolor: '#FAFCFF' }}>
                    {eventsOnDate(toBKKDate(curDate)).filter(e => !e.startTime).map(ev => <EventChip key={ev.id} ev={ev} />)}
                  </Box>
                  <Box sx={{ position: 'relative', height: TIME_SLOTS.length * SLOT_HEIGHT }}>
                    {TIME_SLOTS.map((_, si) => <Box key={si} sx={{ height: SLOT_HEIGHT, borderBottom: '1px solid #F1F5F9' }} />)}
                    {eventsOnDate(toBKKDate(curDate)).filter(e => e.startTime).map(ev => {
                      const [sh, sm] = (ev.startTime ?? '07:00').split(':').map(Number);
                      const [eh, em] = (ev.endTime ?? '08:00').split(':').map(Number);
                      const topPx = ((sh - 7) * 2 + (sm >= 30 ? 1 : 0)) * SLOT_HEIGHT;
                      const hPx = Math.max(((eh - 7) * 2 + (em >= 30 ? 1 : 0) - ((sh - 7) * 2 + (sm >= 30 ? 1 : 0))) * SLOT_HEIGHT, SLOT_HEIGHT);
                      return (
                        <Box key={ev.id} onClick={() => openCalendarEvent(ev)}
                          sx={{ position: 'absolute', top: topPx, left: 4, right: 4, height: hPx, bgcolor: ev.color, color: textOn(ev.color), borderRadius: 0.5, p: 1, cursor: 'pointer', '&:hover': { opacity: 0.85 }, zIndex: 1 }}>
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <SellerFace ev={ev} size={20} />
                            <Typography variant="body2" fontWeight={700}>{ev.title}</Typography>
                          </Stack>
                          <Typography variant="caption">{ev.startTime}–{ev.endTime}{ev.meetingRoom && ` · ${ev.meetingRoom}`}</Typography>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              </Box>
            </Paper>
          )}
        </Box>
      )}

      {/* ── LIST ── */}
      {view === 'saleplan' && <Box sx={{ p: 2 }}><SalePlanView /></Box>}

      {view === 'matrix' && <AgencyMatrixPage />}

      {view === 'meetinglog' && <MeetingLogView />}

      {view === 'list' && (
        <Box>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <ResponsiveFilters
              activeCount={countActive(filterStatus, filterSearch, filterFrom, filterTo, filterSellers, filterAgency, filterCategories)}
              onClear={() => { setFilterStatus(''); setFilterSearch(''); setFilterFrom(''); setFilterTo(''); setFilterSellers([]); setFilterAgency(''); setFilterCategories([]); }}
            >
            <Stack spacing={1.5}>
              {/* First Row: Search and Status */}
              <Box display="flex" gap={1.5} flexWrap="wrap" alignItems="flex-end">
                <TextField size="small" placeholder="Search Agency, number..." value={filterSearch}
                  onChange={e => setFilterSearch(e.target.value)} onKeyDown={e => e.key === 'Enter' && fetchList()}
                  sx={{ minWidth: 200 }} />
                <FormControl size="small" sx={{ minWidth: 140 }}>
                  <InputLabel>Status</InputLabel>
                  <Select value={filterStatus} label="Status" onChange={e => setFilterStatus(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    {/* Management dropdown: only these business statuses (Checked In / No Show intentionally omitted). STATUS map left intact for row chips. */}
                    {['pending', 'confirmed', 'completed', 'cancelled'].map(k => <MenuItem key={k} value={k}>{STATUS[k].label}</MenuItem>)}
                  </Select>
                </FormControl>
                <TextField size="small" label="From" type="date" value={filterFrom}
                  onChange={e => setFilterFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
                <TextField size="small" label="To" type="date" value={filterTo}
                  onChange={e => setFilterTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ width: 150 }} />
              </Box>

              {/* Second Row: Seller, Agency, Category */}
              <Box display="flex" gap={1.5} flexWrap="wrap" alignItems="flex-end">
                <Autocomplete
                  size="small" options={userOpts} getOptionLabel={o => o.name}
                  multiple
                  disableCloseOnSelect
                  value={userOpts.filter(u => filterSellers.includes(u.id))}
                  onChange={(_, v) => setFilterSellers((v as typeof userOpts).map(u => u.id))}
                  sx={{ minWidth: 180, maxWidth: 320 }}
                  renderInput={p => <TextField {...p} label="Seller" placeholder={filterSellers.length ? '' : 'Everyone'} />}
                />
                <Autocomplete
                  size="small" options={agencyOpts} getOptionLabel={o => `${o.name} (${o.code})`}
                  value={agencyOpts.find(a => a.id === filterAgency) ?? null}
                  onChange={(_, v) => setFilterAgency(v?.id ?? '')}
                  onInputChange={(_, v) => searchAgencies(v)}
                  sx={{ minWidth: 200, maxWidth: 280 }}
                  renderInput={p => <TextField {...p} label="Agency" />}
                />
                <CategorySelect value={filterCategories} onChange={setFilterCategories} sources={LIST_SOURCES} />

                {/* Action Buttons */}
                <Button variant="contained" size="small" onClick={fetchList}>Search</Button>
                <IconButton size="small" aria-label="Refresh appointments" onClick={fetchList} title="Refresh"><Refresh /></IconButton>
                <ExportOnly><Button size="small" variant="outlined" startIcon={<Download />} onClick={exportAppointmentReport}>Export PDF</Button></ExportOnly>

                {/* Clear/Reset Button - Show if any filters are active */}
                {(filterStatus || filterSearch || filterFrom || filterTo || filterSellers.length || filterAgency || filterCategories.length) && (
                  <Button variant="outlined" size="small" onClick={() => {
                    setFilterStatus('');
                    setFilterSearch('');
                    setFilterFrom('');
                    setFilterTo('');
                    setFilterSellers([]);
                    setFilterAgency('');
                    setFilterCategories([]);
                  }}>
                    Clear Filters
                  </Button>
                )}
              </Box>
            </Stack>
            </ResponsiveFilters>
          </Paper>
          <Paper sx={{ overflowX: 'auto' }}>
            {listError && !loading ? <Box px={2}><LoadError what="appointments" error={listError} onRetry={fetchList} /></Box>
            : loading ? (isMobile ? <ListSkeleton /> : <Table size="small"><TableBody><TableSkeleton cols={7} /></TableBody></Table>) : (
              <>
                <Stack direction="row" alignItems="center" justifyContent="space-between" px={2} py={1} flexWrap="wrap" gap={1}>
                  <Typography variant="caption" color="text.secondary">
                    Total {apptTotal} records{apptTotal > 0 ? ` · showing ${listPage * APPT_LIST_PAGE_SIZE + 1}–${Math.min((listPage + 1) * APPT_LIST_PAGE_SIZE, apptTotal)}` : ''}
                  </Typography>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Button size="small" disabled={listPage === 0} onClick={() => setListPage(p => Math.max(0, p - 1))}>Prev</Button>
                    <Typography variant="caption" color="text.secondary">Page {listPage + 1} / {Math.max(1, Math.ceil(apptTotal / APPT_LIST_PAGE_SIZE))}</Typography>
                    <Button size="small" disabled={(listPage + 1) * APPT_LIST_PAGE_SIZE >= apptTotal} onClick={() => setListPage(p => p + 1)}>Next</Button>
                  </Stack>
                </Stack>
                {isMobile ? (
                  /* ── Mobile: card view ── */
                  <Stack spacing={1} sx={{ p: 1.5 }}>
                    {appts.length === 0 ? listEmpty : appts.map(a => (
                      <Paper key={a.id} variant="outlined" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => openRow(a)}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={0.5}>
                          <Typography variant="body2" fontWeight={700} color="primary">{a.apptNo}</Typography>
                          <RowStatus a={a} />
                        </Stack>
                        <Typography variant="subtitle2" fontWeight={700} noWrap>{apptWho(a)}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block">{a.agency?.code}</Typography>
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                          {formatDate(a.apptDate)} · {fmtTime(a.startTime)}–{fmtTime(a.endTime)}
                        </Typography>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap mt={0.75}>
                          <Chip label={categoryLabel(a)}
                            size="small" sx={{ bgcolor: rowColor(a), color: textOn(rowColor(a)), fontWeight: 600 }} />
                          {a.meetingRoom && <Typography variant="caption" color="text.secondary">🚪 {a.meetingRoom}</Typography>}
                          {a.sale?.name && <Typography variant="caption" color="text.secondary"><StaffName name={a.sale.name} userId={saleUserId(a)} inline variant="caption" size={18} /></Typography>}
                        </Stack>
                      </Paper>
                    ))}
                  </Stack>
                ) : (
                <Table id="appointments-table" size="small" sx={{ minWidth: 680 }}>
                  <TableHead>
                    <TableRow sx={{ bgcolor: 'action.hover' }}>
                      {['Date','Time','Salesperson','Agency','Category','Status','Report'].map(h => (
                        <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {appts.length === 0 ? (
                      <TableRow><TableCell colSpan={7}>{listEmpty}</TableCell></TableRow>
                    ) : appts.map(a => (
                      <TableRow key={a.id} hover sx={{ cursor: 'pointer' }} onClick={() => openRow(a)}>
                        <TableCell><Typography variant="body2">{formatDate(a.apptDate)}</Typography></TableCell>
                        <TableCell><Typography variant="body2">{a.startTime ? `${fmtTime(a.startTime)}–${fmtTime(a.endTime)}` : '—'}</Typography></TableCell>
                        <TableCell><StaffName name={a.sale?.name} userId={saleUserId(a)} /></TableCell>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>{apptWho(a)}</Typography>
                          <Typography variant="caption" color="text.secondary">{a.agency?.code ?? (a.meetingMode && !a.agency ? 'Direct customer' : '')}</Typography>
                        </TableCell>
                        <TableCell>
                          <Chip label={categoryLabel(a)}
                            size="small" sx={{ bgcolor: rowColor(a), color: textOn(rowColor(a)), fontWeight: 600 }} />
                        </TableCell>
                        <TableCell><RowStatus a={a} /></TableCell>
                        <TableCell><Tooltip title="Report"><IconButton size="small" aria-label={`Open ${a.apptNo}`}><Assignment /></IconButton></Tooltip></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                )}
              </>
            )}
          </Paper>
        </Box>
      )}

      {/* ── ADD/EDIT DIALOGS ── */}
      {/* Called as a function (inline JSX) instead of <FormDialog/> to avoid remount + broken transitions */}
      {/* The create form is retired (New Appointment books a gallery appointment); edit stays for old ones. */}
      {FormDialog({ open: editOpen, title: 'Edit Appointment', onClose: () => setEditOpen(false), onSave: handleUpdate })}

      {/* #8 Manage locations / Showroom */}
      <Dialog open={locDlgOpen} onClose={() => setLocDlgOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Manage Locations / Showroom</DialogTitle>
        <DialogContent dividers>
          <Stack direction="row" spacing={1} mb={2}>
            <TextField size="small" fullWidth label="Location name (e.g. Marina, Aree, Showroom 1)" value={newLocName}
              onChange={(e) => setNewLocName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && newLocName.trim()) { api.post('/locations', { name: newLocName.trim() }).then(() => { setNewLocName(''); reloadLocations(); }).catch((err) => toast.error(errMsg(err))); } }} />
            <Button variant="contained" disabled={!newLocName.trim()} onClick={() => api.post('/locations', { name: newLocName.trim() }).then(() => { setNewLocName(''); reloadLocations(); }).catch((err) => toast.error(errMsg(err)))}>Add</Button>
          </Stack>
          <Stack spacing={0.5}>
            {locations.length === 0 && <Typography variant="body2" color="text.disabled">No locations yet (using defaults)</Typography>}
            {locations.map((l) => (
              <Stack key={l.id} direction="row" alignItems="center" spacing={1} sx={{ p: 0.5, borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>
                <Typography variant="body2" flex={1}>{l.name}</Typography>
                <Tooltip title="Delete location"><IconButton size="small" color="error" aria-label={`Delete location ${l.name}`}
                  onClick={async () => {
                    if (!(await confirmAction({ title: `Delete location "${l.name}"?`, message: "It will no longer be offered as an appointment location. This can't be undone.", destructive: true }))) return;
                    api.delete(`/locations/${l.id}`).then(reloadLocations).catch((err) => toast.error(errMsg(err)));
                  }}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
              </Stack>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions><Button onClick={() => setLocDlgOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      {/* ── OFFICE VISIT (Walk-in / customer visits office) - open, update, @mention, task, move (2026-12-15) ── */}
      <CalendarOfficeVisitDialog visit={ovDetail} from={ovOpenedFrom} onClose={() => setOvDetail(null)}
        onChanged={() => { fetchEvents(); fetchDashboard(); }} />

      {/* ── PLAN QUICK-EDIT (site-visit plan clicked in calendar) ── */}
      {planEditId && (
        <PlanQuickEditDialog planId={planEditId}
          onClose={() => setPlanEditId(null)}
          onSaved={() => { setPlanEditId(null); fetchEvents(); fetchDashboard(); }} />
      )}

      {/* ── TASK QUICK-EDIT (task clicked in calendar) — docx 114 ── */}
      {taskEdit && (
        <TaskQuickEditDialog task={taskEdit}
          onClose={() => setTaskEdit(null)}
          onSaved={() => { setTaskEdit(null); fetchEvents(); fetchDashboard(); }} />
      )}

      {/* ── DETAIL DIALOG ── */}
      {detailId && (
        <Dialog open maxWidth="sm" fullWidth onClose={closeOldDetail}>
          <DialogTitle>
            <Box display="flex" justifyContent="space-between" alignItems="center">
              <Box display="flex" alignItems="center" gap={1}>
                <Typography fontWeight={700}>{detail?.apptNo ?? '...'}</Typography>
                {detail && <StatusChip s={detail.status} />}
              </Box>
              <IconButton aria-label="Close" onClick={closeOldDetail}><Close /></IconButton>
            </Box>
          </DialogTitle>
          {!detail ? (
            <DialogContent>
              {detailError
                ? <LoadError compact what="this appointment" error={detailError} onRetry={() => fetchDetail(detailId)} />
                : <Box p={4} textAlign="center"><CircularProgress /></Box>}
            </DialogContent>
          ) : (
            <>
              <DialogContent dividers>
                <Stack spacing={1.5}>
                  {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
                  <Box display="flex" gap={1} alignItems="center">
                    <Business sx={{ color: 'text.secondary', fontSize: 20 }} />
                    <Box>
                      <Typography fontWeight={700}>{detail.agency?.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{detail.agency?.code}</Typography>
                    </Box>
                  </Box>
                  <Box display="flex" gap={1} alignItems="center">
                    <Schedule sx={{ color: 'text.secondary', fontSize: 20 }} />
                    <Typography variant="body2">
                      {formatDate(detail.apptDate, { dateStyle: 'long', timeZone: 'Asia/Bangkok' })} · {fmtTime(detail.startTime)} – {fmtTime(detail.endTime)}
                    </Typography>
                  </Box>
                  {detail.meetingRoom && (
                    <Box display="flex" gap={1} alignItems="center">
                      <MeetingRoom sx={{ color: 'text.secondary', fontSize: 20 }} />
                      <Typography variant="body2">{detail.meetingRoom}</Typography>
                    </Box>
                  )}
                  {detail.contactPerson && (
                    <Box display="flex" gap={1} alignItems="center">
                      <Person sx={{ color: 'text.secondary', fontSize: 20 }} />
                      <Typography variant="body2">{detail.contactPerson}{detail.contactPhone && ` (${detail.contactPhone})`}</Typography>
                    </Box>
                  )}
                  <Divider />
                  <Box display="flex" gap={1} flexWrap="wrap">
                    <Chip label={MEETING_TYPES.find(m => m.key === detail.meetingType)?.label ?? detail.meetingType}
                      size="small" sx={{ bgcolor: getColor(detail.apptType, detail.meetingType), color: '#fff' }} />
                    {detail.sale && <Chip label={`Sales: ${detail.sale.name}`} size="small" variant="outlined"
                      avatar={<Avatar src={staffPhotoFor(photos, { userId: saleUserId(detail), name: detail.sale.name })} alt="">{initialsOf(detail.sale.name)}</Avatar>} />}
                    {detail.closer && <Chip label={`Closer: ${detail.closer.name}`} size="small" variant="outlined"
                      avatar={<Avatar src={staffPhotoFor(photos, { userId: detail.closer.id })} alt="">{initialsOf(detail.closer.name)}</Avatar>} />}
                  </Box>
                  {detail.purpose && <Typography variant="body2"><strong>Purpose:</strong> {detail.purpose}</Typography>}
                  {detail.checkInAt && (
                    <Alert severity="success" sx={{ py: 0.5 }}>
                      Check-in: {formatDate(detail.checkInAt, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}
                      {detail.receptionName && ` · Received by: ${detail.receptionName}`}
                      {detail.meetingRoomActual && ` · ${detail.meetingRoomActual}`}
                    </Alert>
                  )}
                  {detail.report && (
                    <Paper variant="outlined" sx={{ p: 1.5 }}>
                      <Typography variant="subtitle2" fontWeight={700} mb={1}>📋 Meeting Notes</Typography>
                      {detail.report.interestScore != null && (
                        <Box display="flex" alignItems="center" gap={1} mb={0.5}>
                          <Typography variant="caption">Interest:</Typography>
                          <Rating value={detail.report.interestScore} max={5} readOnly size="small" />
                        </Box>
                      )}
                      {detail.report.topics && <Typography variant="body2"><strong>Topics:</strong> {detail.report.topics}</Typography>}
                      {!!detail.report.newLeads && <Typography variant="body2"><strong>New Leads:</strong> {detail.report.newLeads}</Typography>}
                      {detail.report.salesOpportunity && <Typography variant="body2"><strong>Sales Opportunity:</strong> {detail.report.salesOpportunity}</Typography>}
                      {detail.report.remarks && <Typography variant="body2"><strong>Remarks:</strong> {detail.report.remarks}</Typography>}
                    </Paper>
                  )}
                </Stack>
              </DialogContent>
              <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5, p: 1.5 }}>
                {isAdmin && detail.status === 'pending' && (
                  <Button size="small" variant="outlined" color="primary" onClick={() => handleAction('confirm')} disabled={saving}>✅ Confirm</Button>
                )}
                {['pending', 'confirmed'].includes(detail.status) && (
                  <Button size="small" variant="outlined" color="secondary" startIcon={<LoginIcon />} onClick={() => setCheckinOpen(true)}>Check In</Button>
                )}
                {detail.status === 'checked_in' && (
                  <>
                    <Button size="small" variant="contained" color="success" onClick={() => handleAction('complete')} disabled={saving}>✅ Complete</Button>
                    <Button size="small" variant="outlined" startIcon={<Assignment />}
                      onClick={() => openReportForm({ purpose: detail.report?.purpose ?? '', attendees: detail.report?.attendees ?? '', result: detail.report?.result ?? '', nextAction: detail.report?.nextAction ?? '', topics: detail.report?.topics ?? '', promotions: detail.report?.promotions ?? '', projects: detail.report?.projects ?? '', newLeads: detail.report?.newLeads ?? 0, salesOpportunity: detail.report?.salesOpportunity ?? '', interestScore: detail.report?.interestScore ?? 3, nextApptDate: '', remarks: detail.report?.remarks ?? '' })}>
                      Save Meeting Notes
                    </Button>
                  </>
                )}
                {detail.status === 'completed' && (
                  <Button size="small" variant="outlined" startIcon={<Assignment />}
                    onClick={() => openReportForm({ purpose: detail.report?.purpose ?? '', attendees: detail.report?.attendees ?? '', result: detail.report?.result ?? '', nextAction: detail.report?.nextAction ?? '', topics: detail.report?.topics ?? '', promotions: detail.report?.promotions ?? '', projects: detail.report?.projects ?? '', newLeads: detail.report?.newLeads ?? 0, salesOpportunity: detail.report?.salesOpportunity ?? '', interestScore: detail.report?.interestScore ?? 3, nextApptDate: '', remarks: detail.report?.remarks ?? '' })}>
                    {detail.report ? 'Edit Report' : 'Save Meeting Notes'}
                  </Button>
                )}
                {isCloser && ['pending', 'confirmed', 'checked_in'].includes(detail.status) && (
                  <Button size="small" color="error" onClick={() => setCancelOldOpen(true)}>Cancel Appointment</Button>
                )}
                {isAdmin && (
                  <Button size="small" startIcon={<Edit />} onClick={openEdit}>Edit</Button>
                )}
                <Button size="small" startIcon={<AccountTree />} onClick={() => setWorkflowOpen(true)}>Create Task/Workflow</Button>
              </DialogActions>
            </>
          )}
        </Dialog>
      )}

      {/* ── CHECK-IN DIALOG ── */}
      <Dialog open={checkinOpen} maxWidth="xs" fullWidth onClose={() => setCheckinOpen(false)}>
        <DialogTitle>
          <Box display="flex" justifyContent="space-between">
            <Typography fontWeight={700}>Agency Check-In</Typography>
            <IconButton aria-label="Close" onClick={() => setCheckinOpen(false)}><Close /></IconButton>
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} mt={0.5}>
            {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
            <TextField size="small" fullWidth label="Receptionist Name" value={checkinForm.receptionName}
              onChange={e => setCheckinForm(f => ({ ...f, receptionName: e.target.value }))} />
            <FormControl size="small" fullWidth>
              <InputLabel>Actual Meeting Room</InputLabel>
              <Select value={checkinForm.meetingRoomActual} label="Actual Meeting Room"
                onChange={e => setCheckinForm(f => ({ ...f, meetingRoomActual: e.target.value }))}>
                <MenuItem value="">—</MenuItem>
                {MEETING_ROOMS.map(r => <MenuItem key={r} value={r}>{r}</MenuItem>)}
              </Select>
            </FormControl>
            <TextField size="small" fullWidth label="Notes" value={checkinForm.notes}
              onChange={e => setCheckinForm(f => ({ ...f, notes: e.target.value }))} multiline rows={2} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCheckinOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCheckin} disabled={saving}>Check In</Button>
        </DialogActions>
      </Dialog>

      {/* ── MEETING REPORT DIALOG ── */}
      {workflowOpen && detail && (
        <CreateWorkflowDialog
          entityType="appointment"
          entityId={detail.id}
          entityName={detail.agency?.name ?? 'Appointment'}
          agencyId={detail.agency?.id}
          agencyName={detail.agency?.name}
          onClose={() => setWorkflowOpen(false)}
        />
      )}
      <Dialog open={reportOpen} maxWidth="sm" fullWidth onClose={guardReport(() => setReportOpen(false))}>
        <DialogTitle>
          <Box display="flex" justifyContent="space-between">
            <Typography fontWeight={700}>Meeting Notes</Typography>
            <IconButton aria-label="Close" onClick={guardReport(() => setReportOpen(false))}><Close /></IconButton>
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
          <Grid container spacing={2} mt={0}>
            <Grid item xs={12}>
              <TextField size="small" fullWidth label="Purpose" value={reportForm.purpose}
                onChange={e => setReportForm(f => ({ ...f, purpose: e.target.value }))} multiline rows={2} placeholder="This meeting is for..." />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Attendees" value={reportForm.attendees}
                onChange={e => setReportForm(f => ({ ...f, attendees: e.target.value }))} placeholder="Attendee names (comma-separated)" />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Next Action" value={reportForm.nextAction}
                onChange={e => setReportForm(f => ({ ...f, nextAction: e.target.value }))} />
            </Grid>
            <Grid item xs={12}>
              <TextField size="small" fullWidth label="Result" value={reportForm.result}
                onChange={e => setReportForm(f => ({ ...f, result: e.target.value }))} multiline rows={2} />
            </Grid>
            <Grid item xs={12}>
              <TextField size="small" fullWidth label="Topics Discussed" value={reportForm.topics}
                onChange={e => setReportForm(f => ({ ...f, topics: e.target.value }))} multiline rows={2} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Promotions" value={reportForm.promotions}
                onChange={e => setReportForm(f => ({ ...f, promotions: e.target.value }))} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Projects Presented" value={reportForm.projects}
                onChange={e => setReportForm(f => ({ ...f, projects: e.target.value }))} />
            </Grid>
            <Grid item xs={12} sm={4}>
              <TextField size="small" fullWidth label="New Leads" type="number" value={reportForm.newLeads}
                onChange={e => setReportForm(f => ({ ...f, newLeads: parseInt(e.target.value) || 0 }))} inputProps={{ min: 0 }} />
            </Grid>
            <Grid item xs={12} sm={8}>
              <TextField size="small" fullWidth label="Sales Opportunity" value={reportForm.salesOpportunity}
                onChange={e => setReportForm(f => ({ ...f, salesOpportunity: e.target.value }))} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <Box>
                <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>Interest Score</Typography>
                <Rating value={reportForm.interestScore} max={5} onChange={(_, v) => setReportForm(f => ({ ...f, interestScore: v ?? 3 }))} />
              </Box>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField size="small" fullWidth label="Next Appointment" type="date" value={reportForm.nextApptDate}
                onChange={e => setReportForm(f => ({ ...f, nextApptDate: e.target.value }))} InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid item xs={12}>
              <TextField size="small" fullWidth label="Remarks" value={reportForm.remarks}
                onChange={e => setReportForm(f => ({ ...f, remarks: e.target.value }))} multiline rows={2} />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={guardReport(() => setReportOpen(false))}>Cancel</Button>
          <Button variant="contained" onClick={handleReport} disabled={saving}>
            {saving ? <CircularProgress size={20} /> : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      <ActivityExportDialog
        open={exportDialogOpen}
        onClose={() => setExportDialogOpen(false)}
        employees={userOpts.map(u => ({ id: u.id, name: u.name }))}
        activities={events.map(e => ({ ...e, agencyId: e.agencyId ?? '', agencyName: e.agencyName ?? e.customerName ?? e.title }))}
        defaultDate={toBKKDate(curDate)}
      />

      {/* Day Detail Modal */}
      <Dialog open={dayDetailOpen} maxWidth="sm" fullWidth onClose={() => setDayDetailOpen(false)}>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography fontWeight={700}>Tasks for {dayDetailDate ? formatDate(dayDetailDate, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : ''}</Typography>
          <IconButton aria-label="Close" onClick={() => setDayDetailOpen(false)} size="small"><Close /></IconButton>
        </DialogTitle>
        <DialogContent>
          {dayDetailEvents.length === 0 ? (
            <EmptyState title="No appointments for this day" message="Pick another day on the calendar." />
          ) : (
            <Stack spacing={1.5}>
              {dayDetailEvents.map(ev => (
                <Paper key={ev.id} sx={{ p: 1.5, bgcolor: 'action.hover', borderLeft: `4px solid ${ev.color}` }}>
                  <Box display="flex" justifyContent="space-between" alignItems="start" gap={1}>
                    <Box flex={1}>
                      <Typography variant="subtitle2" fontWeight={700}>
                        {ev.sourceType === 'office_visit' ? `🏢 ${ev.customerName || ev.title}`
                          : ev.sourceType === 'next_plan' ? `🔁 ${ev.customerName || ev.agencyName || 'Next plan'}`
                          : ev.agencyName}
                      </Typography>
                      {/* A next plan has no clock time and `title` only repeats the name, so it says
                          what the plan IS and which visit it came from instead of "undefined • 🔁 X". */}
                      {ev.sourceType === 'next_plan' ? (
                        <>
                          <Typography variant="caption" color="text.secondary">
                            {/* `T00:00:00` on purpose: a bare 'YYYY-MM-DD' parses as UTC midnight and
                                would render as the day BEFORE in any zone west of UTC. */}
                            {['Next plan', ev.statusLabel, ev.plannedOn ? `from visit ${formatDate(ev.plannedOn + 'T00:00:00')}` : ''].filter(Boolean).join(' • ')}
                          </Typography>
                          {ev.nextAction && <Typography variant="caption" display="block" color="text.secondary">📝 {ev.nextAction}</Typography>}
                        </>
                      ) : (
                        <Typography variant="caption" color="text.secondary">{ev.startTime} • {ev.title}{ev.photoCount ? ` • 📷 ${ev.photoCount}` : ''}</Typography>
                      )}
                      {ev.saleName && <Typography variant="caption" display="block" color="text.secondary"><StaffName name={ev.saleName} userId={ev.saleId} employeeId={ev.employeeId} inline variant="caption" size={18} /></Typography>}
                      {ev.sourceType === 'site_visit' && (
                        <>
                          {ev.matrixLetter && (
                            <Chip size="small" label={`${matrixCode(ev.matrixLetter)} · ${matrixLabel(ev.matrixLetter)}`}
                              sx={{ mt: 0.5, height: 20, fontSize: 11, fontWeight: 600, bgcolor: ev.color, color: textOn(ev.color) }} />
                          )}
                          <PlanCardInfo card={dayCards.cards[ev.id]} loading={dayCards.loading} planId={ev.id}
                            agencyId={ev.agencyId} agencyName={ev.agencyName} />
                        </>
                      )}
                    </Box>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => {
                        if (ev.sourceType === 'appointment') { setDetailId(ev.id); setDetail(null); }
                        else { openCalendarEvent(ev); }
                        setDayDetailOpen(false);
                      }}
                    >
                      View
                    </Button>
                  </Box>
                </Paper>
              ))}
            </Stack>
          )}
        </DialogContent>
      </Dialog>

      {/* การ์ด agency ตัวเต็ม — ของเดิมโชว์แค่ 4 ฟิลด์จากข้อมูลที่ preload ไว้ */}
      <AgencyCard agencyId={agencyDetailOpen ? selectedAgencyId : null} onClose={() => setAgencyDetailOpen(false)} />

      {/* ── GALLERY APPOINTMENTS — booking form + detail (history, postpone, cancel, no-show) ── */}
      <GalleryAppointmentDialog open={galleryNewOpen} onClose={() => setGalleryNewOpen(false)}
        onSaved={(a) => {
          setGalleryNewOpen(false);
          fetchDashboard(); fetchEvents(); if (view === 'list') fetchList();
          setGalleryDetailId(a.id);
        }} />
      {galleryDetailId && (
        <GalleryAppointmentDetail id={galleryDetailId} onClose={closeGalleryDetail}
          onChanged={() => { fetchDashboard(); fetchEvents(); if (view === 'list') fetchList(); }} />
      )}

      <ReasonDialog
        open={cancelOldOpen}
        title="Cancel this appointment?"
        label="Reason"
        required
        destructive
        description="The appointment will be marked Cancelled."
        confirmLabel="Cancel appointment"
        onCancel={() => setCancelOldOpen(false)}
        onConfirm={(reason) => { setCancelOldOpen(false); handleAction('cancel', { reason }); }}
      />

      <ReasonDialog
        open={!!deleteTarget}
        title={`Delete appointment ${deleteTarget?.apptNo ?? ''}?`}
        label="Reason"
        description={`${deleteTarget?.agency?.name ? `${deleteTarget.agency.name}\n\n` : ''}The appointment is hidden from every page and report, but the system keeps a record that you deleted it.`}
        confirmLabel="Delete"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteAppt}
      />

    </Box>
  );
}

// แก้ site-visit plan จากปฏิทินโดยตรง — อัปเดตสถานะ + เลื่อนวัน (docx 114)
const PLAN_STATUSES = ['pending', 'waiting_confirmation', 'confirmed', 'on_route', 'done', 'rescheduled', 'cancelled'];
function PlanQuickEditDialog({ planId, onClose, onSaved }: { planId: string; onClose: () => void; onSaved: () => void }) {
  const [plan, setPlan] = useState<any>(null);
  const [status, setStatus] = useState('');
  const [newDate, setNewDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // the plan's card (owner, 2026-12-15): read for this one plan when its dialog opens
  const card = usePlanCards([planId]);

  useEffect(() => {
    api.get(`/visits/plans/${planId}`).then((r) => {
      setPlan(r.data);
      setStatus(r.data?.status ?? 'pending');
      setNewDate(r.data?.planDate ? String(r.data.planDate).slice(0, 10) : '');
    }).catch((e) => setErr(e?.response?.data?.message ?? 'Load failed'));
  }, [planId]);

  const saveStatus = async () => {
    setBusy(true); setErr('');
    try { await api.patch(`/visits/plans/${planId}/status`, { status }); onSaved(); }
    catch (e: any) { setErr(e?.response?.data?.message ?? 'Save failed'); setBusy(false); }
  };
  const reschedule = async () => {
    if (!newDate) return;
    setBusy(true); setErr('');
    try { await api.post(`/visits/plans/${planId}/reschedule`, { reason: reason || 'Rescheduled from calendar', newDate: new Date(newDate).toISOString() }); onSaved(); }
    catch (e: any) { setErr(e?.response?.data?.message ?? 'Reschedule failed'); setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Edit plan{plan?.agency?.name ? ` — ${plan.agency.name}` : ''}</DialogTitle>
      <DialogContent dividers>
        {!plan && !err && <Typography variant="body2" color="text.secondary">Loading…</Typography>}
        {plan && (
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="caption" color="text.secondary">
              {plan.planDate ? formatDate(plan.planDate) : ''}{plan.note ? ` · ${plan.note}` : ''}
            </Typography>
            <PlanCardInfo card={card.cards[planId]} loading={card.loading} planId={planId}
              agencyId={plan.agencyId ?? plan.agency?.id} agencyName={plan.agency?.name} />
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} fullWidth>
              {PLAN_STATUSES.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
            </TextField>
            <Button variant="contained" size="small" disabled={busy || status === plan.status} onClick={saveStatus}>Update status</Button>
            <Divider>reschedule</Divider>
            <TextField type="date" size="small" label="New date" InputLabelProps={{ shrink: true }} value={newDate} onChange={(e) => setNewDate(e.target.value)} fullWidth />
            <TextField size="small" label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth />
            <Button variant="outlined" size="small" disabled={busy || !newDate} onClick={reschedule}>Move date</Button>
            {err && <Typography variant="caption" color="error">{err}</Typography>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// แก้ task จากปฏิทินโดยตรง — อัปเดตสถานะ + เลื่อนวัน (docx 114)
const TASK_STATUSES = ['pending', 'in_progress', 'done', 'cancelled'];
function TaskQuickEditDialog({ task, onClose, onSaved }: { task: { id: string; title: string; status: string; date: string }; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(task.status || 'pending');
  const [dueDate, setDueDate] = useState(task.date || '');
  // Cancelling asks why (owner, 2026-11-30) - PATCH /tasks/:id refuses a cancel without a reason.
  const [reason, setReason] = useState('');
  const cancelling = status === 'cancelled' && task.status !== 'cancelled';
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Done asks for the completion report first (owner, 2026-12-24; one box since 2026-12-29)
  const [completing, setCompleting] = useState(false);
  const doneChosen = status === 'done' && task.status !== 'done';
  const save = async () => {
    if (doneChosen) { setCompleting(true); return; }
    setBusy(true); setErr('');
    try {
      await api.patch(`/tasks/${task.id}`, { status, dueDate: dueDate || undefined, reason: cancelling ? reason.trim() : undefined });
      onSaved();
    } catch (e: any) { setErr(e?.response?.data?.message ?? 'Save failed'); setBusy(false); }
  };
  const markDone = () => setCompleting(true);

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>Edit task
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" fontWeight={600}>{task.title.replace(/^📋\s*/, '')}</Typography>
          <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} fullWidth>
            {TASK_STATUSES.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
          </TextField>
          {cancelling && (
            <TextField size="small" label="Reason for cancelling" required value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} />
          )}
          <TextField type="date" size="small" label="Due date" InputLabelProps={{ shrink: true }} value={dueDate} onChange={(e) => setDueDate(e.target.value)} fullWidth />
          {err && <Typography variant="caption" color="error">{err}</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button color="success" disabled={busy || task.status === 'done'} onClick={markDone}>Mark done</Button>
        <Button variant="contained" disabled={busy || (cancelling && !reason.trim())} onClick={save}>Save</Button>
      </DialogActions>
      <CompleteTaskDialog open={completing} onClose={() => setCompleting(false)} taskIds={[task.id]} title={task.title.replace(/^📋\s*/, '')}
        save={(c) => completeTask(task.id, c, dueDate && dueDate !== task.date ? { dueDate } : {})} onDone={onSaved} />
    </Dialog>
  );
}
