import { useEffect, useRef, useState, useMemo } from 'react';
import { toast } from '../components/toast';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControl, FormControlLabel, InputLabel, LinearProgress,
  MenuItem, Paper, Select, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography, Autocomplete, IconButton, useMediaQuery,
  ToggleButton, ToggleButtonGroup,
} from '@mui/material';
import { Download, Phone, SwapHoriz, DeleteOutline } from '@mui/icons-material';
import AddIcon from '@mui/icons-material/Add';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ViewListIcon from '@mui/icons-material/ViewList';
import SearchIcon from '@mui/icons-material/Search';
import AgencyInfoDialog from '../components/AgencyInfoDialog';
import Attachments from '../components/Attachments';
import MonthCalendar from '../components/MonthCalendar';
import VisitWizard from '../components/VisitWizard';
import { api, errMsg } from '../api/client';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import AgencyChatLinks from '../components/agency/AgencyChatLinks';
import type { AgencyChatFields } from '../utils/agencyChat';
import AgencyCard from '../components/AgencyCard';
import { useRealtime } from '../realtime/realtime';
import { useT } from '../i18n';
import { useAuth } from '../auth/AuthContext';
import { openStyledReport, activityReportColumns, ACTIVITY_REPORT_TITLE } from '../utils/saleReports';
import { ddmmyy } from '../utils/exportName';
import { businessDaysAgo, businessToday } from '../utils/today';
import { planQueryFromUrl, planQueryToParams } from '../api/planQuery';
import { VISIT_STATUS_NAMES, VISIT_TILES, VISIT_TILE_LABEL, visitTileMatches, type VisitTile } from '../api/todayVisits';
import { statusColor, statusLabel } from '../utils/status';
import AssignmentRoundedIcon from '@mui/icons-material/AssignmentRounded';
import { tasksForSellers } from '../api/planTasks';
import { PLAN_CATEGORY_OPTIONS, SpreadLayout, SpreadRow, layoutToRows, perDayFor, rowsMissingCallOrText, rowsMissingCategory, rowsToItems } from '../api/planSpread';
import CallOrTextChoice from '../components/CallOrTextChoice';
import { CALL_TEXT_TEMPLATE, type CallOrText } from '../utils/callOrText';
import PlanSpreadReview from '../components/PlanSpreadReview';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import ResponsiveFilters, { countActive } from '../components/ResponsiveFilters';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { ADMIN_ROLES, can, isAboveSales } from '../auth/roleAccess';
import ClearOldOverdueDialog from '../components/ClearOldOverdueDialog';
import WrittenReport from '../components/WrittenReport';
import StaffName from '../components/StaffName';
import ChooseCallOrText from '../components/ChooseCallOrText';
import ReportMark, { reportMarkText, type ReportState } from '../components/ReportMark';
import { REPORT_TYPES, planReportType, reportTypeByKey } from '../utils/reportTypes';
import { PLAN_CATEGORIES, callOrTextOpen, countByCategory, planCategoryKey, planCategoryName } from '../utils/planCategory';
import { textMatches } from '../utils/textMatch';
import { usePageState } from '../hooks/usePageState';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';
import { ExportOnly } from '../auth/exportAccess';
import { usePageScope } from '../components/pageBar/PageScope';

const blankPlanForm = () => ({
  agencyId: '', employeeId: '', date: todayStr(), time: '', note: '',
  /** The category: a key of REPORT_TYPES (utils/reportTypes.ts), Call Agency and Text Agency included. Required (2026-12-15). */
  category: '',
  actionType: '', customerType: '', requestDetails: '', priority: 'medium',
  isRecurring: false, recurringFreq: 'monthly', recurringUntil: '',
});

interface Opt { id: string; code: string; name: string; }

interface Plan {
  id: string;
  planDate: string;
  /** #activity-report-time — scheduled time of day, "HH:MM". Null on plans made before it existed. */
  planTime?: string | null;
  /** When a Call / Text actually happened; a visit's equivalent is checkin.checkinAt. */
  communicationAt?: string | null;
  /** #fix-wrong-category — the Category the report prints. Correctable from this list. */
  workflowTemplate?: string | null;
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
  status: string;
  actionType?: string | null;
  customerType?: string | null;
  requestDetails?: string | null;
  priority?: string;
  callConfirmResult?: string | null;
  callConfirmAt?: string | null;
  /** With its chat channels (2026-12-15) for the Chat column. */
  agency: { id: string; code: string; name: string; phone?: string | null } & AgencyChatFields;
  employee: { id: string; name: string; code: string };
  checkin?: { withinRadius: boolean; distanceMeters: number; checkinAt?: string | null; checkOutAt?: string | null } | null;
  report?: { id: string; summary?: string | null } | null;
  /** Whole days past the plan date, worked out by the server. 0 = not late, or already settled. */
  overdueDays?: number;
  /** What the seller wrote, in one text (api/src/common/written-report.ts). */
  written?: string | null;
  note?: string | null;
  /** Was it made, is the report written (api/src/common/activity-progress.ts). */
  reportState?: ReportState;
  worked?: boolean;
  followUpMissing?: boolean;
}

/**
 * A task as `GET /tasks` returns it. Only the fields this page shows, plus the origin ids it needs
 * to link back - the endpoint returns every scalar column, so no server change was needed for this.
 */
interface PlanTask {
  id: string;
  title: string;
  status: string;
  priority?: string | null;
  dueDate: string | null;
  tag?: string | null;
  customerName?: string | null;
  assigneeIds?: string[];
  assignedTo?: { id: string; name: string; code?: string } | null;
  agency?: { id: string; name: string } | null;
  /** Where it was raised from. `dealId` is what the deal dialog's Add Task button sets. */
  dealId?: string | null;
  customerLeadId?: string | null;
}

interface Suggestion {
  id: string; code: string; name: string; zone?: string | null; tier?: string;
  distanceMeters: number | null; phone?: string | null;
}

/** #activity-report-time — a timestamp as a 24h clock time; '' when there is nothing to show. */
const clockOf = (v?: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

/**
 * When the activity really happened: a check-in (optionally through check-out) for a visit, a
 * single stamp for a call or text, and '' for anything recorded before either existed — shown as a
 * dash rather than filled in from a timestamp that means something else.
 */
const actualOf = (p: Plan) => {
  const from = clockOf(p.checkin?.checkinAt) || clockOf(p.communicationAt);
  if (!from) return '';
  const to = clockOf(p.checkin?.checkOutAt);
  return to && to !== from ? `${from} – ${to}` : from;
};

const todayStr = () => businessToday();
// default filter = today + the past 2 days (today − 2 days → today) to keep the initial pull small / avoid lag
const defaultFromStr = () => businessDaysAgo(2);

export default function PlansPage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const { t } = useT();
  const { user } = useAuth();
  const isManager = isAboveSales(user);
  // "Clear old overdue..." - company-level sight only (manager, admin, super admin), the same three
  // roles the server's work-visibility check names. `isManager` above also admits closers.
  const canClearOverdue = can(user, ADMIN_ROLES);
  const [clearOpen, setClearOpen] = useState(false);
  // ลบแผนได้เฉพาะ manager/super_admin/admin หรือ Agency Support Manager (position)
  const canDeletePlan = ['manager', 'super_admin', 'admin'].includes(user?.role ?? '')
    || ['agency_support_manager', 'businessman'].includes(user?.employee?.position ?? '');
  const tableRef = useRef<HTMLDivElement>(null);
  const isMobile = useMediaQuery('(max-width:600px)');

  // Purpose of Visit — Sales เลือกจุดประสงค์การเข้าพบจากลิสต์นี้
  const ACTION_TYPES = [
    'Talk about how easy to close deal with us',
    'Offer cash bonus to the agent',
    'Offer cash back to the agency',
    'See agency marketing materials in the office',
    'Offer marketing materials (signs or stickers)',
    'Bring marketing materials (Sales Kit, Brochure, Flyers)',
    'Inform about new project',
    'Update project construction progress',
    'Invite for project orientation',
    'Invite for new project pre-sale event',
    'Invitation for VIP promotion',
    'Invitation for EIA approval party',
    'Invitation for Construction Completion Party',
    'Invitation for Project Grand Opening / Project Launching',
    'Make new agency agreement',
    'Renew agency agreement',
    'Meet the management for special offer',
  ].map((v) => ({ value: v, label: v }));

  // Type of Customer
  const CUSTOMER_TYPES = [
    'Online Customer',
    'Walk-in Customer',
    'Old Customer',
    'Agency with Customer',
    'Agency with Online Customer',
    'Agency Only',
  ].map((v) => ({ value: v, label: v }));

  const CALL_RESULTS = [
    { value: 'confirmed', label: t('pl2.callConfirmed') },
    { value: 'rescheduled', label: t('pl2.callRescheduled') },
    { value: 'no_answer', label: t('pl2.callNoAnswer') },
    { value: 'cancelled', label: t('pl2.callCancelled') },
  ];

  const PRIORITIES = [
    { value: 'high', label: t('pl.priorityHigh') },
    { value: 'medium', label: t('pl.priorityMedium') },
    { value: 'low', label: t('pl.priorityLow') },
  ];

  // ─── Data ───────────────────────────────────────────────────────────────────
  const [agencies, setAgencies] = useState<Opt[]>([]);
  const [employees, setEmployees] = useState<Opt[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // ─── Filters ─────────────────────────────────────────────────────────────────
  /**
   * The filters come from the URL (owner, 2026-11-11), so `/plans?from=…&to=…` opens the days it
   * names. They used to be seeded from the defaults alone and the query string was ignored, which
   * is why the Dashboard's visits figures had no destination: a link from a one-day figure landed on
   * a three-day window. See `api/planQuery.ts` for what a malformed or backwards range does.
   *
   * Read ONCE, in the initialiser. Re-reading on every render would fight the sync effect below:
   * that effect rewrites the URL from the state, so a two-way binding would turn one keystroke into
   * a loop. The URL is the way in; after that the controls own the values.
   */
  const [params, setParams] = useSearchParams();
  const [q0] = useState(() => planQueryFromUrl(params, { from: defaultFromStr(), to: todayStr() }));
  const [dateFrom, setDateFrom] = useState(q0.from);
  // Calendar view (owner, stage 2). Starts on the month the date filter starts in, so opening it
  // shows the period already being looked at rather than jumping to today.
  const navigate = useNavigate();
  const [planView, setPlanView] = usePageState<'list' | 'calendar'>('plans.view', 'list');
  const [planMonth, setPlanMonth] = usePageState('plans.month', () => q0.from.slice(0, 7));
  const [dateTo, setDateTo] = useState(q0.to);
  // Several sellers at once (owner, 2026-10-02 - stage 2), the most repeated ask in management's
  // document. An empty list means everyone, exactly as the single empty value did.
  const [filterEmployees, setFilterEmployees] = useState<string[]>(q0.employeeIds);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from: dateFrom, to: dateTo }, set: (d) => { setDateFrom(d.from); setDateTo(d.to); } },
    seller: isManager ? { people: employees, current: filterEmployees, set: (id) => setFilterEmployees(id ? [id] : []) } : undefined,
  });
  const [filterAction, setFilterAction] = useState(q0.actionType);
  const [filterStatus, setFilterStatus] = useState(q0.status);
  // both are read off the rows that came back, so they need no second request
  const [filterCategory, setFilterCategory] = useState(q0.category);
  const [filterProgress, setFilterProgress] = useState<VisitTile | ''>(q0.progress);
  const [searchText, setSearchText] = useState(q0.search);

  // every word typed, anywhere in what the row shows
  const foundPlans = plans.filter((p) => (!filterProgress || visitTileMatches(filterProgress, p)) && textMatches([
    p.agency?.name, p.agency?.code, p.agency?.phone, p.employee?.name, p.employee?.code, p.note, p.written, p.actionType,
    planCategoryName(p), p.customerType, p.requestDetails, PRIORITIES.find((x) => x.value === p.priority)?.label, statusLabel(p.status), p.status, reportMarkText(p),
    formatDate(p.planDate), p.planTime, CALL_RESULTS.find((r) => r.value === p.callConfirmResult)?.label,
  ], searchText));
  const perCategory = countByCategory(foundPlans);
  const filteredPlans = filterCategory ? foundPlans.filter((p) => planCategoryKey(p) === filterCategory) : foundPlans;
  const pg = usePagination(filteredPlans, 'plans');
  const hasListFilters = !!(searchText.trim() || filterEmployees.length || filterAction || filterStatus || filterCategory || filterProgress);

  // ─── Create form ─────────────────────────────────────────────────────────────
  const [openAdd, setOpenAdd] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [dash, setDash] = useState<{ todayVisits: number; completedToday: number; todayFollowUp: number; overdueFollowUp: number; tomorrowFollowUp: number; overduePlans?: number } | null>(null);
  const loadDash = () => { api.get('/automation/dashboard').then((r) => setDash(r.data)).catch(() => {}); };
  useEffect(loadDash, []);
  const [form, setForm] = useState(blankPlanForm);
  // Unsaved-changes guard + draft for the Add Plan dialog
  const planFormDirty = JSON.stringify(form) !== JSON.stringify(blankPlanForm());
  const guardAdd = useUnsavedGuard(openAdd && planFormDirty);
  const planDraft = useDraft<ReturnType<typeof blankPlanForm>>('visit-plan-new', form, openAdd && planFormDirty);
  const [planDraftHandled, setPlanDraftHandled] = useState(false);
  const [agencySearch, setAgencySearch] = useState('');
  const [infoAgencyId, setInfoAgencyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // เฟส 2 — report ค้าง บล็อกสร้างแผนใหม่
  const [pendingBlock, setPendingBlock] = useState<{ message: string; pending: { planId: string; agency: string; missing: string[] }[] } | null>(null);
  const [createLoading, setCreateLoading] = useState(false);

  // ─── Call Confirm ─────────────────────────────────────────────────────────
  const [callFor, setCallFor] = useState<Plan | null>(null);
  const [callResult, setCallResult] = useState('confirmed');
  const [callNote, setCallNote] = useState('');
  const [rescheduleTo, setRescheduleTo] = useState('');
  const [callLoading, setCallLoading] = useState(false);
  const [callErr, setCallErr] = useState('');

  // ─── Bulk Create ────────────────────────────────────────────────────────
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkAgencySearch, setBulkAgencySearch] = useState('');
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkForm, setBulkForm] = useState({ employeeId: '', date: todayStr(), actionType: '', priority: 'medium', note: '' });
  // Laying the chosen agencies out over days (owner, 2026-11-17). `perDay` blank = all of them on
  // the date above, which is what this dialog has always done. `bulkRows` is the layout once it
  // has been asked for: null means the person is still choosing, an array means they are reviewing.
  // callOrText: the default for every Call / Text row (owner, 2026-11-30) - each row can change it on review.
  const [bulkPlan, setBulkPlan] = useState<{ perDay: string; skipWeekends: boolean; category: string; content: string; callOrText: CallOrText | '' }>({ perDay: '', skipWeekends: true, category: '', content: '', callOrText: '' });
  const [bulkLayout, setBulkLayout] = useState<SpreadLayout | null>(null);
  const [bulkRows, setBulkRows] = useState<SpreadRow[] | null>(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

  const bulkFilteredAgencies = agencies.filter((a) => {
    if (!bulkAgencySearch) return true;
    const q = bulkAgencySearch.toLowerCase();
    return a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);
  });

  const closeBulk = () => { setBulkOpen(false); setBulkMsg(''); setBulkSelected([]); setBulkRows(null); setBulkLayout(null); };

  /**
   * Ask the server how these agencies fall across days. Nothing is created.
   *
   * The server does the layout because it knows the days the seller is off; doing it here would
   * show a week that the save then refuses.
   */
  const reviewBulk = async () => {
    if (!bulkForm.employeeId) { setBulkMsg('Choose the seller for these plans'); return; }
    if (!bulkForm.date) { setBulkMsg('Choose the first day of the plan'); return; }
    if (!bulkSelected.length) { setBulkMsg('Select at least one agency'); return; }
    if (!bulkPlan.category) { setBulkMsg('Choose the category of these plans'); return; }
    if (bulkPlan.category === CALL_TEXT_TEMPLATE && !bulkPlan.callOrText) { setBulkMsg('Choose Call or Text for these Call / Text plans'); return; }
    const perDay = perDayFor(bulkPlan.perDay, bulkSelected.length);
    if (perDay === null) { setBulkMsg('Agencies per day must be a whole number, 1 or more'); return; }
    setBulkLoading(true); setBulkMsg('');
    try {
      const { data } = await api.post<SpreadLayout>('/visits/plans/bulk/preview', {
        employeeId: bulkForm.employeeId, startDate: bulkForm.date, perDay,
        agencyIds: bulkSelected,
        // Only meaningful when the plan runs over more than one day; a single chosen date is the
        // choice of the person planning and is not second-guessed for falling on a Saturday.
        skipWeekends: bulkPlan.perDay.trim() !== '' && bulkPlan.skipWeekends,
      });
      setBulkLayout(data);
      setBulkRows(layoutToRows(data, { category: bulkPlan.category, note: bulkPlan.content, callOrText: bulkPlan.callOrText }));
    } catch (e) { setBulkMsg(errMsg(e)); }
    finally { setBulkLoading(false); }
  };

  const doBulkCreate = async () => {
    if (!bulkRows?.length) return;
    if (rowsMissingCategory(bulkRows).length) { setBulkMsg('Choose the category of every plan'); return; }
    if (rowsMissingCallOrText(bulkRows).length) { setBulkMsg('Choose Call or Text for every Call / Text plan'); return; }
    setBulkLoading(true); setBulkMsg('');
    try {
      const { employeeId, actionType, priority } = bulkForm;
      const { data } = await api.post('/visits/plans/bulk', {
        employeeId, actionType, priority,
        // Each row carries its own day, category and content. Rows already planned are left in:
        // the server skips and COUNTS them, so the message below can say so.
        items: rowsToItems(bulkRows),
      });
      const skipped = data?.skippedExisting ? ` (${data.skippedExisting} already planned, skipped)` : '';
      setBulkMsg(`Created ${data.created} plans successfully${skipped}`);
      setBulkSelected([]); setBulkRows(null); setBulkLayout(null);
      if (data?.pendingWarning) setPendingBlock({ message: data.pendingWarning.message, pending: data.pendingWarning.pending ?? [] });
      loadPlans();
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.code === 'PENDING_REPORTS') { setPendingBlock({ message: d.message, pending: d.pending ?? [] }); setBulkMsg(d.message); }
      else setBulkMsg(errMsg(e));
    }
    finally { setBulkLoading(false); }
  };

  // ─── Smart Replacement ────────────────────────────────────────────────────
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [suggestFor, setSuggestFor] = useState<Plan | null>(null);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestPlanDate, setSuggestPlanDate] = useState('');
  const [applyingId, setApplyingId] = useState<string | null>(null);

  const loadPlans = () => {
    setLoading(true); setLoadError(null);
    const params: Record<string, string> = { from: dateFrom, to: dateTo };
    if (filterEmployees.length) params.employeeIds = filterEmployees.join(',');
    if (filterAction) params.actionType = filterAction;
    if (filterStatus) params.status = filterStatus;
    api.get('/visits/plans', { params })
      .then((r) => setPlans(r.data))
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  };

  /**
   * Tasks due in the same period (owner, 2026-11-17).
   *
   * FR10 says a created task "appears once in the assignee's schedule, activity plan and calendar".
   * Two of those three were true: the calendar merges tasks by `dueDate` and My Day lists them.
   * The activity plan did not read tasks at all, so a follow-up raised from a deal was invisible on
   * the page a salesperson uses to lay out their week.
   *
   * It is a SEPARATE list, not rows mixed into the visit-plan table. A task and a visit plan are
   * different things with different columns and different actions, and merging them would make
   * every count on this page ambiguous - "how many plans this week" is a question the table above
   * already answers, and it must keep answering only that.
   */
  const [tasks, setTasks] = useState<PlanTask[]>([]);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const loadTasks = () => {
    setTasksError(null);
    // `dueDate` is `@db.Date`, so the midnight gte/lte pair the endpoint uses covers whole days -
    // the usual last-day trap does not apply here, and converting it to instants would break it.
    api.get<PlanTask[]>('/tasks', { params: { from: dateFrom, to: dateTo } })
      .then((r) => setTasks(Array.isArray(r.data) ? r.data : []))
      .catch((e) => { setTasks([]); setTasksError(errMsg(e)); });
  };

  // The rule lives in api/planTasks.ts so it can be tested on its own — see the note there about
  // the two id fields a task carries.
  const visibleTasks = useMemo(() => tasksForSellers(tasks, filterEmployees), [tasks, filterEmployees]);

  // ─── #fix-wrong-category — correct a mis-filed Category without leaving the list ────────────
  // (owner, 2026-10-30, circled on a printed report: "+ fix wrong category".) A wrong Category only
  // becomes visible once the activity is written up, and the workflow page's selector locks on
  // exactly that progress — so until now the rows worth correcting were the ones nobody could.
  // The API decides who may: a manager always, a salesperson only before the work starts.
  const [savingCat, setSavingCat] = useState<string | null>(null);
  // The Categories are the ten types of report (owner, 2026-12-08), from utils/reportTypes.ts, which
  // the Management Activity Report reads too.
  const changeCategory = async (p: Plan, key: string) => {
    const next = reportTypeByKey(key);
    if (!next || next.key === planReportType(p)?.key) return;
    setSavingCat(p.id);
    // Optimistic, then reconciled by loadPlans() — the row is one cell in a long table and a
    // half-second of the old value reads as the click not having registered.
    setPlans((rows) => rows.map((r) => (r.id === p.id
      ? { ...r, workflowTemplate: next.template, ...(next.callOrText ? { communicationType: next.callOrText } : {}) } : r)));
    try {
      await api.patch(`/visits/plans/${p.id}/workflow/template`, {
        template: next.template, ...(next.callOrText ? { callOrText: next.callOrText } : {}),
      });
      toast.success(`Category changed to ${next.label}`);
      loadPlans();
    } catch (e) {
      toast.error(errMsg(e));
      loadPlans(); // put the real value back; the optimistic one was wrong
    } finally {
      setSavingCat(null);
    }
  };

  const choseCallOrText = (id: string, v: CallOrText) =>
    setPlans((rows) => rows.map((r) => (r.id === id ? { ...r, plannedCommunicationType: v } : r)));

  const deletePlanRow = async (p: Plan) => {
    if (!(await confirmAction({
      title: 'Delete this visit plan?',
      message: `${p.agency?.name ?? ''} · ${p.employee?.name ?? ''}\nThe plan, its check-in and its report are permanently deleted. This can't be undone.`,
      destructive: true,
    }))) return;
    try { await api.delete(`/visits/plans/${p.id}`); loadPlans(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  useEffect(() => {
    api.get('/agencies').then((r) => setAgencies(r.data)).catch(() => {});
    // `isManager` includes roles the admin/closer-only `/employees` refuses; `options` has the
    // id/name/code the seller pickers show.
    if (isManager) api.get('/employees/options').then((r) => setEmployees(r.data)).catch(() => {});
  }, [isManager]);

  useEffect(() => { loadPlans(); }, [dateFrom, dateTo, filterEmployees, filterAction, filterStatus]);
  // Only the dates: the seller filter is applied in `visibleTasks`, and the action/status
  // filters are about visit plans and mean nothing to a task.
  useEffect(() => { loadTasks(); }, [dateFrom, dateTo]);
  // real-time: refetch เมื่อแผน/การเยี่ยมเปลี่ยนจากเครื่องอื่น
  useRealtime(['plans', 'visits', 'matrix'], loadPlans);

  /**
   * Keep the URL saying what is on screen, so the link in the address bar is the list being looked
   * at and can be sent to someone.
   *
   * `replace`, not push: a date picker emits a value per keystroke and pushing would bury the
   * previous page under a dozen history entries — the same choice `VisitsPage` made, and the
   * opposite of `ActivityPlanPage`'s tab, which is one deliberate click and does push.
   *
   * The updater form takes the CURRENT params rather than a closure over them, and
   * `planQueryToParams` only touches the keys it owns, so `?tab=` and anything else a caller
   * attached survive a keystroke.
   */
  useEffect(() => {
    setParams(
      (prev) => planQueryToParams(
        {
          from: dateFrom, to: dateTo, status: filterStatus, actionType: filterAction, employeeIds: filterEmployees,
          category: filterCategory, progress: filterProgress, search: searchText,
        },
        prev,
      ),
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, filterStatus, filterAction, filterEmployees, filterCategory, filterProgress, searchText]);

  const create = async () => {
    setError('');
    if (!form.agencyId) { setError('Choose the agency to visit'); return; }
    if (!form.employeeId) { setError('Choose the seller for this plan'); return; }
    if (!form.date) { setError('Choose the plan date'); return; }
    // Every plan says what it is (owner, 2026-12-15: "category must be required"; the report showed
    // "Call or text not chosen"). Call Agency and Text Agency are the Call / Text plan with its choice.
    const category = reportTypeByKey(form.category);
    if (!category) { setError('Choose the category of the plan'); return; }
    if (form.isRecurring && !form.recurringUntil) { setError(t('pl.recurringUntilRequired') || 'Please select recurring until date'); return; }

    setCreateLoading(true);
    try {
      const { data: created } = await api.post('/visits/plans', {
        agencyId: form.agencyId,
        employeeId: form.employeeId,
        planDate: form.date,
        planTime: form.time || undefined,
        note: form.note || undefined,
        actionType: form.actionType || undefined,
        workflowTemplate: category.template,
        ...(category.callOrText ? { plannedCommunicationType: category.callOrText } : {}),
        customerType: form.customerType || undefined,
        requestDetails: form.requestDetails || undefined,
        priority: form.priority,
        isRecurring: form.isRecurring,
        recurringFreq: form.isRecurring ? form.recurringFreq : undefined,
        recurringUntil: form.isRecurring ? form.recurringUntil : undefined,
      });
      setOpenAdd(false);
      setForm(blankPlanForm());
      planDraft.clear();
      setAgencySearch('');
      setError('');
      // สร้างแผนสำเร็จแล้ว — ถ้ามี report ค้าง แค่เตือน (ไม่บล็อก)
      if (created?.pendingWarning) setPendingBlock({ message: created.pendingWarning.message, pending: created.pendingWarning.pending ?? [] });
      loadPlans();
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.code === 'PENDING_REPORTS') { setPendingBlock({ message: d.message, pending: d.pending ?? [] }); setError(d.message); }
      else setError(errMsg(e) || 'Failed to create plan');
    } finally {
      setCreateLoading(false);
    }
  };

  // ─── Management Activity Report — the exact All-Appointments format (Visit Agency & Call / Text) ───
  // Both PDF and CSV pull the identical dataset (/appointments/report-export) + column set so they match.
  const fetchActivityRows = async () => {
    const p = new URLSearchParams({ from: dateFrom, to: dateTo });
    // The export has to match the screen: with several sellers picked, send all of them rather
    // than quietly exporting everyone.
    if (filterEmployees.length) p.set('employeeIds', filterEmployees.join(','));
    if (filterStatus) p.set('status', filterStatus);
    const r = await api.get<{ from: string; to: string; rows: any[] }>(`/appointments/report-export?${p}`);
    // Search, category, purpose and report are applied here by row, so the file is the list on screen
    // and not a second idea of the same filters.
    const shown = new Set(filteredPlans.map((x) => x.id));
    return (r.data.rows ?? []).filter((x) => shown.has(x.id));
  };

  // ─── Export CSV (same columns/data as the PDF) ─────────────────────────────
  const exportCsv = async () => {
    try {
      const rows = await fetchActivityRows();
      const cols = activityReportColumns();
      const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [
        cols.map((c) => cell(c.label)).join(','),
        ...rows.map((r, i) => cols.map((c) => cell(c.get(r, i))).join(',')),
      ].join('\n');
      const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `activity-report-${dateFrom}-to-${dateTo}-${ddmmyy()}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e)); }
  };

  // ─── Export PDF — Management Activity Report (styled, print-to-PDF) ─────────
  const exportPdfReport = async () => {
    try {
      const rows = await fetchActivityRows();
      const ok = openStyledReport({
        title: ACTIVITY_REPORT_TITLE,
        subtitle: `${dateFrom} — ${dateTo}`,
        note: `Total ${rows.length}`,
        columns: activityReportColumns(),
        rows,
      });
      if (!ok) toast.warning('Please allow popups to open the PDF report');
    } catch (e) { toast.error(errMsg(e)); }
  };

  // ─── Call Confirm ─────────────────────────────────────────────────────────
  const openCall = (p: Plan) => {
    setCallFor(p); setCallResult('confirmed'); setCallNote(''); setRescheduleTo(''); setCallErr('');
  };

  const submitCall = async () => {
    if (!callFor) return;
    setCallLoading(true); setCallErr('');
    try {
      await api.post(`/visits/plans/${callFor.id}/call-confirm`, {
        result: callResult,
        note: callNote || undefined,
        rescheduledTo: callResult === 'rescheduled' && rescheduleTo ? rescheduleTo : undefined,
      });
      setCallFor(null);
      loadPlans();
    } catch (e) { setCallErr(errMsg(e)); } finally { setCallLoading(false); }
  };

  // ─── Smart Replacement ────────────────────────────────────────────────────
  const openSuggestions = async (p: Plan) => {
    setSuggestFor(p); setSuggestLoading(true); setSuggestions([]);
    try {
      const { data } = await api.get(`/visits/plans/${p.id}/suggestions`);
      setSuggestions(data.suggestions ?? []);
      setSuggestPlanDate(data.planDate ?? p.planDate.slice(0, 10));
    } catch (e) { toast.error(errMsg(e)); } finally { setSuggestLoading(false); }
  };

  const applyReplacement = async (agencyId: string) => {
    if (!suggestFor) return;
    // The replacement is the same kind of activity as the plan it replaces: every plan says what it
    // is (owner, 2026-12-15). An older plan with no category is a visit, as the workflow reads it,
    // unless it was a call - which then has to be given its category first.
    const template = suggestFor.workflowTemplate || (suggestFor.actionType === 'call' ? '' : 'routine_visit');
    const oneOfTwo = (v?: string | null) => (v === 'call' || v === 'text' ? v : '');
    const callOrText = template === CALL_TEXT_TEMPLATE ? oneOfTwo(suggestFor.plannedCommunicationType) || oneOfTwo(suggestFor.communicationType) : '';
    if (!template || (template === CALL_TEXT_TEMPLATE && !callOrText)) {
      toast.error(template ? 'Choose Call or Text on this plan first, then choose its replacement' : 'Choose the category of this plan first, then choose its replacement');
      return;
    }
    setApplyingId(agencyId);
    try {
      await api.post('/visits/plans', {
        agencyId,
        employeeId: suggestFor.employee.id,
        planDate: suggestPlanDate,
        note: `${t('pl2.replaceNotePrefix')} ${suggestFor.agency.code} ${t('pl2.replaceNoteSuffix')}`,
        workflowTemplate: template,
        ...(callOrText ? { plannedCommunicationType: callOrText } : {}),
        ...(suggestFor.actionType ? { actionType: suggestFor.actionType } : {}),
      });
      setSuggestFor(null);
      loadPlans();
    } catch (e) { toast.error(errMsg(e)); } finally { setApplyingId(null); }
  };

  const actionLabel = (type?: string | null) =>
    ACTION_TYPES.find((a) => a.value === type)?.label ?? type ?? '';

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>{t('pl2.title')}</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <ExportOnly>
          <Tooltip title={t('pl.exportCsv')}>
            <span>{/* a tooltip needs a child that is not disabled */}
              <Button size="small" variant="outlined" startIcon={<Download />} disabled={loading || !!loadError} onClick={exportCsv}>CSV</Button>
            </span>
          </Tooltip>
          <Tooltip title="Export PDF (Management Activity Report)">
            <span>{/* a tooltip needs a child that is not disabled */}
              <Button size="small" variant="outlined" startIcon={<Download />} disabled={loading || !!loadError} onClick={exportPdfReport}>PDF</Button>
            </span>
          </Tooltip>
          </ExportOnly>
          {canClearOverdue && (
            <Button variant="outlined" color="warning" onClick={() => setClearOpen(true)}>
              Clear old overdue…
            </Button>
          )}
          {isManager && (
            <Button variant="outlined" color="secondary" startIcon={<AddIcon />} onClick={() => setBulkOpen(true)}>
              Add Multiple Agencies
            </Button>
          )}
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setWizardOpen(true)}>
            Log Visit
          </Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setOpenAdd(true); setError(''); }}>
            {t('pl2.add')}
          </Button>
        </Stack>
      </Stack>

      {canClearOverdue && (
        <ClearOldOverdueDialog open={clearOpen} onClose={() => setClearOpen(false)} onChanged={() => { loadDash(); loadPlans(); }} />
      )}

      {/* ─── Activity Dashboard (WF14) ─── */}
      {dash && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(6,1fr)' }, gap: 1, mb: 2 }}>
          {([
            ['Today\'s Visits', dash.todayVisits, 'primary.main'],
            ['Completed', dash.completedToday, 'success.main'],
            ['Follow-up Today', dash.todayFollowUp, 'info.main'],
            // This one counts customer LEADS whose next follow-up has passed, not plans — which is
            // why it reads in the thousands above a table of a few dozen plans. Renamed to say so,
            // with the plans themselves counted beside it.
            ['Overdue Plans', dash.overduePlans ?? 0, dash.overduePlans ? 'error.main' : 'text.primary'],
            ['Overdue Lead Follow-up', dash.overdueFollowUp, dash.overdueFollowUp ? 'warning.main' : 'text.primary'],
            ['Tomorrow', dash.tomorrowFollowUp, 'warning.main'],
          ] as [string, number, string][]).map(([label, val, color]) => (
            <Paper key={label} variant="outlined" sx={{ p: 1.2 }}>
              <Typography sx={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1, color }}>{val}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap>{label}</Typography>
            </Paper>
          ))}
        </Box>
      )}

      {/* ─── Filters ─── */}
      <Paper sx={{ p: 2, mb: 2 }}>
        <ResponsiveFilters
          activeCount={countActive(searchText, filterEmployees, filterAction, filterStatus, filterCategory, filterProgress)}
          onClear={() => { setSearchText(''); setFilterEmployees([]); setFilterAction(''); setFilterStatus(''); setFilterCategory(''); setFilterProgress(''); }}
        >
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap" useFlexGap>
          <TextField size="small" placeholder="Search (multiple words) — agency/seller/category/report/status" value={searchText}
            onChange={(e) => setSearchText(e.target.value)} sx={{ minWidth: 280, flexGrow: 1 }} />
          <TextField size="small" type="date" label={t('pl.dateFrom')} value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('pl.dateTo')} value={dateTo}
            onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          {isManager && (
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel shrink>{t('c.seller')}</InputLabel>
              <Select
                multiple
                notched
                value={filterEmployees}
                label={t('c.seller')}
                onChange={(e) => {
                  const v = e.target.value as unknown as string[];
                  setFilterEmployees(typeof v === 'string' ? (v as string).split(',').filter(Boolean) : v);
                }}
                renderValue={(sel) => {
                  const picked = sel as string[];
                  if (!picked.length) return t('pl.allSellers');
                  if (picked.length === 1) return employees.find((e) => e.id === picked[0])?.name ?? '1 seller';
                  return picked.length + ' sellers';
                }}
                displayEmpty
              >
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
              </Select>
            </FormControl>
          )}
          <TextField select size="small" label="Category" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}
            SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 230 }}>
            <MenuItem value="">All categories ({foundPlans.length})</MenuItem>
            {PLAN_CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label} ({perCategory[c.key] ?? 0})</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Report" value={filterProgress} onChange={(e) => setFilterProgress(e.target.value as VisitTile | '')}
            SelectProps={{ displayEmpty: true }} InputLabelProps={{ shrink: true }} sx={{ minWidth: 170 }}>
            <MenuItem value="">Made or not</MenuItem>
            {VISIT_TILES.map((k) => <MenuItem key={k} value={k}>{VISIT_TILE_LABEL[k]}</MenuItem>)}
          </TextField>
          <FormControl size="small" sx={{ minWidth: 170 }}>
            <InputLabel>{t('pl.actionType')}</InputLabel>
            <Select value={filterAction} label={t('pl.actionType')} onChange={(e) => setFilterAction(e.target.value)}>
              <MenuItem value="">{t('pl.allTypes')}</MenuItem>
              {ACTION_TYPES.map((a) => <MenuItem key={a.value} value={a.value}>{a.label}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel>{t('c.status')}</InputLabel>
            <Select value={filterStatus} label={t('c.status')} onChange={(e) => setFilterStatus(e.target.value)}>
              <MenuItem value="">{t('pl.allStatuses')}</MenuItem>
              {/*
                All eight `VisitStatus` members, from the one list the card and the URL also use.
                It used to be a hand-written five, which left `waiting_confirmation`, `on_route` and
                `postponed` impossible to filter for although rows hold them — and, now that
                `?status=` is read from the URL, would have handed this Select a value it has no
                option for: MUI then renders the control blank while the filter is applied, so the
                list is filtered by something the screen does not name.
              */}
              {VISIT_STATUS_NAMES.map((s) => (
                <MenuItem key={s} value={s}>{s}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>
        </ResponsiveFilters>
      </Paper>

      {/*
        Calendar view (owner, stage 2). The list stays the list; this is the same rows laid out by
        day. It is fed `filteredPlans`, not `plans`, so the calendar and the table below it can
        never show different sets — a calendar quietly showing something the list does not is worse
        than no calendar.
      */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={planView}
          onChange={(_, v) => { if (v) setPlanView(v); }}>
          <ToggleButton value="list" aria-label="List view"><ViewListIcon fontSize="small" /></ToggleButton>
          <ToggleButton value="calendar" aria-label="Calendar view"><CalendarMonthIcon fontSize="small" /></ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="caption" color="text.secondary">
          {planView === 'calendar' ? 'Same plans as the list, by day' : `${filteredPlans.length} plans`}
        </Typography>
      </Stack>

      {planView === 'calendar' && (
        <Box sx={{ mb: 2 }}>
          <MonthCalendar
            month={planMonth}
            onMonthChange={setPlanMonth}
            items={filteredPlans.map((p) => ({
              id: p.id,
              date: p.planDate,
              label: p.agency.name,
              sub: `${p.employee.name}${p.actionType ? ` · ${p.actionType}` : ''}`,
              color: visitTileMatches('done', p) ? 'success' : p.status === 'cancelled' ? 'error' : 'primary',
            }))}
            onItemClick={(it) => navigate(`/visits/${it.id}`)}
            emptyHint="No plans fall in this month. The filters above apply here too."
          />
        </Box>
      )}

      {/* ─── Plan list ─── */}
      {loading && plans.length > 0 && <LinearProgress sx={{ mb: 1 }} />}
      {loadError && <LoadError what="visit plans" error={loadError} onRetry={loadPlans} />}
      <Paper ref={tableRef} id="plans-table" sx={{ overflowX: 'auto' }}>
        {isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {loading && plans.length === 0 && <ListSkeleton />}
            {filteredPlans.length === 0 && !loading && !loadError && (
              hasListFilters
                ? <EmptyState title="No matching plans" message="Try clearing the search, seller, category, report, purpose or status filters." />
                : <EmptyState title={t('pl2.noPlanToday')} message="Try a wider date range, or add a visit plan." onCreate={() => { setOpenAdd(true); setError(''); }} createLabel={t('pl2.add')} />
            )}
            {pg.pageRows.map((p) => (
              <Paper key={p.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2" fontWeight={700}
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    {p.agency.code} — {p.agency.name}
                  </Typography>
                  <Tooltip title="Open agency card">
                    <IconButton size="small" aria-label="Open agency card" onClick={() => setCardFor(p.agency.id)} sx={{ p: 0.2 }}>
                      <InfoOutlinedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                  <Chip size="small" label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} />
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">
                    {t('pl2.date')}: {formatDate(p.planDate)}{p.planTime ? ` · ${p.planTime}` : ''}
                    {actualOf(p) ? ` (actual ${actualOf(p)})` : ''}
                  </Typography>
                  {p.agency.phone && (
                    <Typography variant="caption" color="text.secondary">{t('pl.phone')}: {p.agency.phone}</Typography>
                  )}
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Typography variant="caption" color="text.secondary">Chat:</Typography>
                    <AgencyChatLinks agency={p.agency} size={18} />
                  </Stack>
                  {isManager && (
                    <Typography variant="caption" color="text.secondary">{t('c.seller')}: <StaffName name={p.employee.name} employeeId={p.employee.id} inline variant="caption" size={18} /></Typography>
                  )}
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    {callOrTextOpen(p) ? (
                      <ChooseCallOrText planId={p.id} sellerId={p.employee.id} onChosen={(v) => choseCallOrText(p.id, v)} />
                    ) : planCategoryName(p) && (
                      <Chip size="small" color="primary" variant="outlined" label={planCategoryName(p)} />
                    )}
                    {p.actionType && <Chip size="small" label={actionLabel(p.actionType)} variant="outlined" />}
                    {p.customerType && <Chip size="small" color="info" variant="outlined" label={p.customerType} />}
                    {p.priority && (
                      <Chip size="small" label={PRIORITIES.find((x) => x.value === p.priority)?.label ?? p.priority}
                        color={statusColor(p.priority, 'priority')} />
                    )}
                    {p.callConfirmResult && (
                      <Chip size="small" variant="outlined"
                        label={CALL_RESULTS.find((r) => r.value === p.callConfirmResult)?.label ?? p.callConfirmResult}
                        color={statusColor(p.callConfirmResult)} />
                    )}
                    <ReportMark reportState={p.reportState} followUpMissing={p.followUpMissing} />
                  </Stack>
                  {p.written && <WrittenReport text={p.written} query={searchText} />}
                  {p.requestDetails && (
                    <Typography variant="caption" color="text.secondary">{t('pl.requestDetails')}: {p.requestDetails}</Typography>
                  )}
                  {p.checkin && (
                    <Typography variant="caption" color="text.secondary">Check-in: {p.checkin.distanceMeters}m</Typography>
                  )}
                </Stack>
                <Stack direction="row" spacing={0.5} mt={1} justifyContent="flex-end">
                  {!['done', 'cancelled'].includes(p.status) && (
                    <Button size="small" variant="outlined" startIcon={<Phone fontSize="small" />}
                      onClick={() => openCall(p)} sx={{ minWidth: 0, px: 1 }}>
                      {t('pl2.callBtn')}
                    </Button>
                  )}
                  {p.status === 'rescheduled' && (
                    <Button size="small" color="warning" variant="outlined" startIcon={<SwapHoriz fontSize="small" />}
                      onClick={() => openSuggestions(p)} sx={{ minWidth: 0, px: 1 }}>
                      {t('pl2.replaceBtn')}
                    </Button>
                  )}
                  {canDeletePlan && (
                    <Tooltip title="Delete plan">
                      <IconButton size="small" color="error" aria-label="Delete plan" onClick={() => deletePlanRow(p)}>
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
        ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{t('pl2.date')}</TableCell>
              <TableCell>Time</TableCell>
              <TableCell>Agency</TableCell>
              <TableCell>{t('pl.phone')}</TableCell>
              {/* the agency's chat - LINE group, WhatsApp, WeChat - with its logo and link (owner, 2026-12-15) */}
              <TableCell>Chat</TableCell>
              {isManager && <TableCell>{t('c.seller')}</TableCell>}
              <TableCell>Category</TableCell>
              <TableCell>Report</TableCell>
              <TableCell>Purpose</TableCell>
              <TableCell>Customer Type</TableCell>
              <TableCell>{t('pl.priority')}</TableCell>
              <TableCell>{t('pl.requestDetails')}</TableCell>
              <TableCell>{t('c.status')}</TableCell>
              <TableCell>Call</TableCell>
              <TableCell>Check-in</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && plans.length === 0 && <TableSkeleton cols={isManager ? 16 : 15} />}
            {filteredPlans.length === 0 && !loading && !loadError && (
              <TableRow>
                <TableCell colSpan={isManager ? 16 : 15}>
                  {hasListFilters
                    ? <EmptyState title="No matching plans" message="Try clearing the search, seller, category, report, purpose or status filters." />
                    : <EmptyState title={t('pl2.noPlanToday')} message="Try a wider date range, or add a visit plan." onCreate={() => { setOpenAdd(true); setError(''); }} createLabel={t('pl2.add')} />}
                </TableCell>
              </TableRow>
            )}
            {pg.pageRows.map((p) => (
              <TableRow key={p.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(p.planDate)}</TableCell>
                {/* Planned above, actual below — the gap between them is the point of the column. */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {p.planTime
                    ? <Typography variant="body2">{p.planTime}</Typography>
                    : <Typography variant="caption" color="text.disabled">—</Typography>}
                  {!!actualOf(p) && (
                    <Tooltip title="When it actually happened">
                      <Typography variant="caption" color="success.main" sx={{ display: 'block' }}>{actualOf(p)}</Typography>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ minWidth: 190 }}>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2"
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    {p.agency.code} — {p.agency.name}
                  </Typography>
                  <Tooltip title="Open agency card">
                    <IconButton size="small" aria-label="Open agency card" onClick={() => setCardFor(p.agency.id)} sx={{ p: 0.2 }}>
                      <InfoOutlinedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </TableCell>
                <TableCell>
                  {p.agency.phone ? (
                    <Typography variant="caption" color="text.secondary">{p.agency.phone}</Typography>
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}><AgencyChatLinks agency={p.agency} /></TableCell>
                {isManager && <TableCell><StaffName name={p.employee.name} employeeId={p.employee.id} /></TableCell>}
                {/* #fix-wrong-category — editable in place for a manager; a read-only chip for
                    everyone else, who correct it from the activity's own page before work starts. */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {isManager ? (
                    <TextField
                      select size="small" variant="standard"
                      value={planReportType(p)?.key ?? ''}
                      SelectProps={{ displayEmpty: true }}
                      disabled={savingCat === p.id}
                      onChange={(e) => changeCategory(p, e.target.value)}
                      sx={{ minWidth: 118, '& .MuiInput-input': { fontSize: 13 } }}
                    >
                      {/* a Call / Text nobody said which of the two keeps its name until somebody does */}
                      <MenuItem value="" disabled><em>{planCategoryName(p) || '— Not set —'}</em></MenuItem>
                      {REPORT_TYPES.map((ty) => (
                        <MenuItem key={ty.key} value={ty.key}>{ty.label}</MenuItem>
                      ))}
                    </TextField>
                  ) : callOrTextOpen(p) ? (
                    <ChooseCallOrText planId={p.id} sellerId={p.employee.id} onChosen={(v) => choseCallOrText(p.id, v)} />
                  ) : planCategoryName(p) ? (
                    <Chip size="small" variant="outlined" label={planCategoryName(p)} />
                  ) : (
                    <Typography variant="caption" color="text.disabled">—</Typography>
                  )}
                </TableCell>
                {/* beside the category, not last: the table is wider than the screen (2026-12-08) */}
                <TableCell>
                  <Stack gap={0.5} alignItems="flex-start" sx={{ minWidth: p.written ? 280 : 0, maxWidth: 420 }}>
                    <ReportMark reportState={p.reportState} followUpMissing={p.followUpMissing} />
                    {p.written && <WrittenReport text={p.written} query={searchText} />}
                  </Stack>
                </TableCell>
                <TableCell sx={{ maxWidth: 220 }}>
                  {p.actionType ? (
                    <Chip size="small" label={actionLabel(p.actionType)} variant="outlined" sx={{ height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.3 } }} />
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell>
                  {p.customerType
                    ? <Chip size="small" color="info" variant="outlined" label={p.customerType} />
                    : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell>
                  {p.priority && (
                    <Chip size="small" label={PRIORITIES.find((x) => x.value === p.priority)?.label ?? p.priority}
                      color={statusColor(p.priority, 'priority')} />
                  )}
                </TableCell>
                <TableCell sx={{ maxWidth: 180 }}>
                  {p.requestDetails ? (
                    <Tooltip title={p.requestDetails}>
                      <Typography variant="caption" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {p.requestDetails}
                      </Typography>
                    </Tooltip>
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell>
                  <Stack spacing={0.3} alignItems="flex-start">
                    <Chip size="small" label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} />
                    {/* A plan two days late and one from June both read "Pending" and nothing else */}
                    {!!p.overdueDays && (
                      <Typography variant="caption" color="error.main" fontWeight={700}>
                        {p.overdueDays} day{p.overdueDays === 1 ? '' : 's'} overdue
                      </Typography>
                    )}
                  </Stack>
                </TableCell>
                <TableCell>
                  {p.callConfirmResult ? (
                    <Chip size="small" variant="outlined"
                      label={CALL_RESULTS.find((r) => r.value === p.callConfirmResult)?.label ?? p.callConfirmResult}
                      color={statusColor(p.callConfirmResult)}
                    />
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                <TableCell>
                  {p.checkin ? `${p.checkin.distanceMeters}m` : '—'}
                </TableCell>
                <TableCell align="right">
                  <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                    {!['done', 'cancelled'].includes(p.status) && (
                      <Tooltip title={t('pl2.callTooltip')}>
                        <Button size="small" variant="outlined" startIcon={<Phone fontSize="small" />}
                          onClick={() => openCall(p)} sx={{ minWidth: 0, px: 1 }}>
                          {t('pl2.callBtn')}
                        </Button>
                      </Tooltip>
                    )}
                    {p.status === 'rescheduled' && (
                      <Tooltip title={t('pl2.replaceTooltip')}>
                        <Button size="small" color="warning" variant="outlined"
                          startIcon={<SwapHoriz fontSize="small" />}
                          onClick={() => openSuggestions(p)} sx={{ minWidth: 0, px: 1 }}>
                          {t('pl2.replaceBtn')}
                        </Button>
                      </Tooltip>
                    )}
                    {canDeletePlan && (
                      <Tooltip title="Delete plan (Agency Manager+)">
                        <IconButton size="small" color="error" aria-label="Delete plan" onClick={() => deletePlanRow(p)}>
                          <DeleteOutline fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        )}
        <TablePager {...pg.pager} />
        <Box sx={{ p: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
          <Typography variant="caption" color="text.secondary">
            {filteredPlans.length}{filteredPlans.length !== plans.length ? ` / ${plans.length}` : ''} {t('pl.planCount')}
          </Typography>
        </Box>
      </Paper>

      {/* ─── Tasks due in this period ───────────────────────────────────────────────────────
          A task is not a visit plan, so it gets its own list rather than rows in the table above:
          the plan count must keep meaning plans. What it does share is the date range, so the two
          halves of the page always describe the same week. */}
      <Paper sx={{ mt: 2 }}>
        <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <AssignmentRoundedIcon fontSize="small" color="action" />
          <Typography variant="subtitle2" fontWeight={700}>Tasks due in this period</Typography>
          <Chip size="small" label={visibleTasks.length} />
          {visibleTasks.length !== tasks.length && (
            <Typography variant="caption" color="text.secondary">of {tasks.length} — filtered by the sellers above</Typography>
          )}
          <Box sx={{ flex: 1 }} />
          <Button size="small" component={Link} to="/tasks?tab=tasks">All tasks</Button>
        </Box>

        {tasksError && <LoadError what="tasks" error={tasksError} onRetry={loadTasks} />}

        {!tasksError && visibleTasks.length === 0 && (
          <Box sx={{ p: 2 }}>
            <Typography variant="caption" color="text.secondary">
              No tasks are due between {dateFrom} and {dateTo}. A task raised from a lead or a deal
              appears here on its due date.
            </Typography>
          </Box>
        )}

        {!tasksError && visibleTasks.length > 0 && (
          <Stack divider={<Divider />}>
            {visibleTasks.map((tk) => (
              <Box key={tk.id} sx={{ p: 1.2, display: 'flex', gap: 1.2, alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography variant="caption" sx={{ minWidth: 92, fontVariantNumeric: 'tabular-nums' }} color="text.secondary">
                  {tk.dueDate ? formatDate(tk.dueDate) : '—'}
                </Typography>
                <Typography variant="body2" fontWeight={600} sx={{ flex: 1, minWidth: 160 }}>
                  {tk.title}
                </Typography>
                {tk.customerName && <Typography variant="caption" color="text.secondary">{tk.customerName}</Typography>}
                {/* Task.assignedTo is an Employee relation, so its id is an employee id. */}
                {tk.assignedTo && <Chip size="small" variant="outlined" label={<StaffName name={tk.assignedTo.name} employeeId={tk.assignedTo.id} inline variant="inherit" size={16} />} />}
                {tk.priority && <Chip size="small" label={tk.priority} color={statusColor(tk.priority)} />}
                <Chip size="small" label={statusLabel(tk.status)} color={statusColor(tk.status)} />
                <TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={loadTasks} />
                {/* The path matches PATH.deal in api/src/task/task-origin.rules.ts, which is where
                    "where does a task open" is decided. */}
                {tk.dealId && <Button size="small" component={Link} to={`/deals?open=${tk.dealId}`}>Open deal</Button>}
              </Box>
            ))}
          </Stack>
        )}
      </Paper>

      {/* ─── Bulk Create Dialog ─── */}
      <Dialog open={bulkOpen} onClose={closeBulk} maxWidth="md" fullWidth>
        <DialogTitle>Add Plans for Multiple Agencies</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {bulkMsg && <Alert severity={bulkMsg.includes('successfully') ? 'success' : 'error'}>{bulkMsg}</Alert>}
            {/* Step two: the layout, before anything exists. */}
            {bulkRows && bulkLayout && (
              <PlanSpreadReview
                rows={bulkRows} layout={bulkLayout} onChange={setBulkRows}
                agencyName={(aid) => { const a = agencies.find((x) => x.id === aid); return a ? `${a.code} ${a.name}` : aid; }}
              />
            )}
            {/* Step one: who, when, how many a day, and which agencies. */}
            {!bulkRows && (<>
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              <FormControl size="small" required sx={{ flex: 1, minWidth: 180 }}>
                <InputLabel>{t('c.seller')}</InputLabel>
                <Select label={t('c.seller')} value={bulkForm.employeeId} onChange={(e) => setBulkForm({ ...bulkForm, employeeId: e.target.value })}>
                  {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.code} {e.name}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" type="date" label={bulkPlan.perDay.trim() ? 'First day' : 'Date'} required value={bulkForm.date}
                onChange={(e) => setBulkForm({ ...bulkForm, date: e.target.value })} InputLabelProps={{ shrink: true }} sx={{ flex: 1, minWidth: 150 }} />
              <FormControl size="small" sx={{ flex: 1, minWidth: 160 }}>
                <InputLabel>Purpose of Visit</InputLabel>
                <Select label="Purpose of Visit" value={bulkForm.actionType} onChange={(e) => setBulkForm({ ...bulkForm, actionType: e.target.value })}>
                  <MenuItem value=""><em>— Select purpose —</em></MenuItem>
                  {ACTION_TYPES.map((a) => <MenuItem key={a.value} value={a.value}>{a.label}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ flex: 1, minWidth: 140 }}>
                <InputLabel>{t('pl.priority')}</InputLabel>
                <Select label={t('pl.priority')} value={bulkForm.priority} onChange={(e) => setBulkForm({ ...bulkForm, priority: e.target.value })}>
                  {PRIORITIES.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
                </Select>
              </FormControl>
            </Stack>
            {/* How the chosen agencies are laid out, and what each plan starts with. Every one of
                these can be changed per agency on the review step. */}
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="flex-start">
              <TextField size="small" type="number" label="Agencies per day" value={bulkPlan.perDay}
                onChange={(e) => setBulkPlan({ ...bulkPlan, perDay: e.target.value })}
                inputProps={{ min: 1, max: 50 }} sx={{ width: 170 }}
                helperText={bulkPlan.perDay.trim() ? 'Spread over the following days' : 'Blank = all on this date'} />
              <FormControlLabel sx={{ mt: 0.25 }} disabled={!bulkPlan.perDay.trim()}
                control={<Checkbox size="small" checked={bulkPlan.skipWeekends} onChange={(e) => setBulkPlan({ ...bulkPlan, skipWeekends: e.target.checked })} />}
                label="Skip weekends" />
              {/* required (owner, 2026-12-15): no "Not set" */}
              <TextField select size="small" label="Category" required value={bulkPlan.category}
                onChange={(e) => setBulkPlan({ ...bulkPlan, category: e.target.value })} sx={{ width: 170 }}
                error={!!bulkMsg && !bulkPlan.category}
                helperText="For every agency - change one on review">
                {PLAN_CATEGORY_OPTIONS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
              </TextField>
              {bulkPlan.category === CALL_TEXT_TEMPLATE && (
                <CallOrTextChoice value={bulkPlan.callOrText} onChange={(v) => setBulkPlan({ ...bulkPlan, callOrText: v })}
                  error={!!bulkMsg && !bulkPlan.callOrText} />
              )}
              <TextField size="small" label="Plan content" value={bulkPlan.content} multiline maxRows={3}
                onChange={(e) => setBulkPlan({ ...bulkPlan, content: e.target.value })} sx={{ flex: 1, minWidth: 220 }}
                helperText="What the visit is for, as written - change one on review" />
            </Stack>
            <Divider>Select Agencies ({bulkSelected.length} selected)</Divider>
            <TextField size="small" placeholder="Search Agency..." value={bulkAgencySearch}
              onChange={(e) => setBulkAgencySearch(e.target.value)} />
            <Paper variant="outlined" sx={{ maxHeight: 280, overflowY: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox size="small"
                        checked={bulkFilteredAgencies.length > 0 && bulkFilteredAgencies.every((a) => bulkSelected.includes(a.id))}
                        indeterminate={bulkFilteredAgencies.some((a) => bulkSelected.includes(a.id)) && !bulkFilteredAgencies.every((a) => bulkSelected.includes(a.id))}
                        onChange={(e) => {
                          if (e.target.checked) setBulkSelected((prev) => [...new Set([...prev, ...bulkFilteredAgencies.map((a) => a.id)])]);
                          else setBulkSelected((prev) => prev.filter((id) => !bulkFilteredAgencies.find((a) => a.id === id)));
                        }}
                      />
                    </TableCell>
                    <TableCell>Code</TableCell>
                    <TableCell>Name</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {bulkFilteredAgencies.map((a) => (
                    <TableRow key={a.id} hover onClick={() => setBulkSelected((prev) => prev.includes(a.id) ? prev.filter((id) => id !== a.id) : [...prev, a.id])} sx={{ cursor: 'pointer' }}>
                      <TableCell padding="checkbox"><Checkbox size="small" checked={bulkSelected.includes(a.id)} /></TableCell>
                      <TableCell>{a.code}</TableCell>
                      <TableCell>{a.name}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
            </>)}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeBulk}>Close</Button>
          {bulkRows ? (
            <>
              <Button onClick={() => { setBulkRows(null); setBulkLayout(null); }} disabled={bulkLoading}>Back</Button>
              <Button variant="contained" onClick={doBulkCreate} disabled={bulkLoading || !bulkRows.some((r) => !r.duplicate) || rowsMissingCategory(bulkRows).length > 0 || rowsMissingCallOrText(bulkRows).length > 0}>
                {bulkLoading ? <CircularProgress size={18} /> : `Create ${bulkRows.filter((r) => !r.duplicate).length} Plans`}
              </Button>
            </>
          ) : (
            <Button variant="contained" onClick={reviewBulk} disabled={bulkLoading || !bulkSelected.length}>
              {bulkLoading ? <CircularProgress size={18} /> : `Review ${bulkSelected.length} Plans`}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      {/* ─── Add Plan Dialog ─── */}
      <Dialog open={openAdd} onClose={guardAdd(() => setOpenAdd(false))} maxWidth="sm" fullWidth>
        <DialogTitle>{t('pl2.add')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {!planDraftHandled && !!planDraft.saved && (
              <Alert severity="info"
                action={<>
                  <Button color="inherit" size="small" onClick={() => { if (planDraft.saved) { const d = planDraft.saved; const ag = agencies.find((a) => a.id === d.agencyId); setForm({ ...blankPlanForm(), ...d }); setAgencySearch(ag ? `${ag.code} — ${ag.name}` : ''); } setPlanDraftHandled(true); }}>Restore</Button>
                  <Button color="inherit" size="small" onClick={() => { planDraft.clear(); setPlanDraftHandled(true); }}>Discard</Button>
                </>}>
                You have an unsaved visit plan draft from before.
              </Alert>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            {/* เลือก agency แล้วกดแว่นขยายดูข้อมูลได้เลย ไม่ต้องออกไปหน้าอื่น */}
            <Stack direction="row" spacing={1} alignItems="center">
              <Autocomplete
                size="small"
                sx={{ flex: 1 }}
                options={agencies}
                getOptionLabel={(option) => `${option.code} — ${option.name}`}
                value={agencies.find(a => a.id === form.agencyId) || null}
                onChange={(_event, value) => setForm({ ...form, agencyId: value?.id || '' })}
                inputValue={agencySearch}
                onInputChange={(_event, value) => setAgencySearch(value)}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                renderInput={(params) => <TextField {...params} label="Agency" required placeholder="Search agency..." />}
              />
              <Tooltip title={form.agencyId ? 'View agency details' : 'Choose an agency first'}>
                <span>
                  <IconButton color="primary" aria-label="View agency details" disabled={!form.agencyId}
                    onClick={() => setInfoAgencyId(form.agencyId)}>
                    <SearchIcon />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
            <TextField select required label={t('c.seller')} value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })} size="small" fullWidth>
              {employees.map((e) => (
                <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField type="date" required label={t('pl2.date')} value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              {/* #activity-report-time — optional: a plan with no time is still a valid plan, and
                  requiring one would block the people filing a day's worth at once. */}
              <TextField type="time" label="Time" value={form.time}
                onChange={(e) => setForm({ ...form, time: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              <TextField select label={t('pl.priority')} value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })} size="small" fullWidth>
                {PRIORITIES.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
            {/* required (owner, 2026-12-15): the category the report prints; Call Agency / Text Agency say which of the two */}
            <TextField select required label="Category" value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })} size="small" fullWidth
              error={!!error && !form.category}>
              {REPORT_TYPES.map((ty) => <MenuItem key={ty.key} value={ty.key}>{ty.label}</MenuItem>)}
            </TextField>
            <TextField select label="Purpose of Visit" value={form.actionType}
              onChange={(e) => setForm({ ...form, actionType: e.target.value })} size="small" fullWidth>
              <MenuItem value=""><em>— Select purpose —</em></MenuItem>
              {ACTION_TYPES.map((a) => <MenuItem key={a.value} value={a.value}>{a.label}</MenuItem>)}
            </TextField>
            <TextField select label="Type of Customer" value={form.customerType}
              onChange={(e) => setForm({ ...form, customerType: e.target.value })} size="small" fullWidth>
              <MenuItem value=""><em>— Not set —</em></MenuItem>
              {CUSTOMER_TYPES.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
            </TextField>
            <TextField label={t('pl.requestDetails')} value={form.requestDetails}
              onChange={(e) => setForm({ ...form, requestDetails: e.target.value })}
              multiline minRows={2} size="small" fullWidth placeholder={t('pl.requestDetailsHint')} />
            <TextField label={t('pl2.noteLabel')} value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              multiline minRows={1} size="small" fullWidth />

            <Divider />
            <FormControlLabel
              control={<Switch checked={form.isRecurring} onChange={(e) => setForm({ ...form, isRecurring: e.target.checked })} />}
              label={t('pl.recurring')}
            />
            {form.isRecurring && (
              <Stack direction="row" spacing={2}>
                <TextField select label={t('pl.recurringFreq')} value={form.recurringFreq}
                  onChange={(e) => setForm({ ...form, recurringFreq: e.target.value })} size="small" fullWidth>
                  <MenuItem value="weekly">{t('pl.recurringWeekly')}</MenuItem>
                  <MenuItem value="monthly">{t('pl.recurringMonthly')}</MenuItem>
                </TextField>
                <TextField type="date" label={t('pl.recurringUntil')} value={form.recurringUntil}
                  onChange={(e) => setForm({ ...form, recurringUntil: e.target.value })}
                  InputLabelProps={{ shrink: true }} size="small" fullWidth />
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guardAdd(() => setOpenAdd(false))} disabled={createLoading}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={create} disabled={createLoading} sx={{ position: 'relative' }}>
            {createLoading && <CircularProgress size={20} sx={{ position: 'absolute', left: 12 }} />}
            <span style={{ marginLeft: createLoading ? 28 : 0 }}>{t('pl2.add')}</span>
          </Button>
        </DialogActions>
      </Dialog>

      {/* ─── Call Confirm Dialog ─── */}
      <Dialog open={!!callFor} onClose={() => setCallFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          <Phone sx={{ mr: 1, verticalAlign: 'middle' }} fontSize="small" />
          {t('pl2.callDialogTitle')} — {callFor?.agency.name}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {callErr && <Alert severity="error">{callErr}</Alert>}
            <TextField select label={t('pl2.callResultLabel')} value={callResult}
              onChange={(e) => setCallResult(e.target.value)} fullWidth>
              {CALL_RESULTS.map((r) => (
                <MenuItem key={r.value} value={r.value}>{r.label}</MenuItem>
              ))}
            </TextField>
            {callResult === 'rescheduled' && (
              <TextField type="date" label={t('pl2.newDateLabel')}
                value={rescheduleTo} onChange={(e) => setRescheduleTo(e.target.value)}
                InputLabelProps={{ shrink: true }} fullWidth />
            )}
            <TextField label={t('pl2.noteLabel')} value={callNote}
              onChange={(e) => setCallNote(e.target.value)} multiline minRows={2} fullWidth
              placeholder={t('pl2.notePlaceholder')} />
            {/* Files on the plan (owner, 2026-10-02 — "attach a photo or file"). Attached to the plan
                itself, so they stay with it whether or not this call is saved. */}
            {callFor && <Attachments entity="visit_plan" id={callFor.id} label="Photos and files" dense />}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCallFor(null)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={submitCall} disabled={callLoading}
            startIcon={callLoading ? <CircularProgress size={16} /> : null}>
            {t('common.save')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ─── Smart Replacement Dialog ─── */}
      <Dialog open={!!suggestFor} onClose={() => setSuggestFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          <SwapHoriz sx={{ mr: 1, verticalAlign: 'middle' }} fontSize="small" />
          {t('pl2.replaceDialogTitle')} — {suggestFor?.agency.name}
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" mb={1}>
            {t('pl2.replaceDialogDesc1')} <StaffName name={suggestFor?.employee.name} employeeId={suggestFor?.employee.id} inline size={20} /> {t('pl2.replaceDialogDesc2')} {formatDate(suggestPlanDate || suggestFor?.planDate)}
          </Typography>
          {suggestLoading && <LinearProgress />}
          {!suggestLoading && suggestions.length === 0 && (
            <EmptyState title={t('pl2.noReplacement')} message="No nearby agencies are free for this seller on that date." />
          )}
          {suggestions.map((s) => (
            <Paper key={s.id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Box>
                  <Typography variant="body2" fontWeight={600}>{s.code} — {s.name}</Typography>
                  <Stack direction="row" spacing={1} mt={0.5}>
                    {s.zone && <Chip size="small" label={s.zone} variant="outlined" />}
                    {s.tier && <Chip size="small" label={s.tier} variant="outlined" />}
                    {s.distanceMeters != null && (
                      <Typography variant="caption" color="text.secondary">
                        {s.distanceMeters >= 1000 ? `${(s.distanceMeters / 1000).toFixed(1)} km` : `${s.distanceMeters} m`}
                      </Typography>
                    )}
                    {s.phone && <Typography variant="caption" color="text.secondary">{s.phone}</Typography>}
                  </Stack>
                </Box>
                <Button size="small" variant="contained" color="success"
                  onClick={() => applyReplacement(s.id)}
                  disabled={applyingId === s.id}
                  startIcon={applyingId === s.id ? <CircularProgress size={14} /> : null}>
                  {t('pl2.selectBtn')}
                </Button>
              </Stack>
            </Paper>
          ))}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSuggestFor(null)}>{t('pl2.closeBtn')}</Button>
        </DialogActions>
      </Dialog>

      <AgencyCard agencyId={cardFor} onClose={() => setCardFor(null)} />

      {/* เฟส 2 — report ค้าง: เตือน (ไม่บล็อก) แผนถูกสร้างแล้ว */}
      <Dialog open={!!pendingBlock} onClose={() => setPendingBlock(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ color: 'warning.main', fontWeight: 700 }}>⚠️ Pending Reports</DialogTitle>
        <DialogContent dividers>
          <Alert severity="success" sx={{ mb: 1 }}>Plan created successfully.</Alert>
          <Alert severity="warning" sx={{ mb: 1.5 }}>{pendingBlock?.message}</Alert>
          <Typography fontSize={13} fontWeight={700} sx={{ mb: 0.5 }}>Reports still waiting to be completed:</Typography>
          <Stack spacing={0.5}>
            {(pendingBlock?.pending ?? []).map((p) => (
              <Stack key={p.planId} direction="row" alignItems="center" spacing={1}
                sx={{ p: 0.75, borderRadius: 1, bgcolor: 'action.hover', cursor: 'pointer', '&:hover': { bgcolor: 'action.selected' } }}
                // Router navigation, not a full page load: `window.location.href` threw the whole
                // app away and rebuilt it, which lost the history behind it as well as every bit
                // of state on the page. Every other link to a visit on this page already used the
                // router; this one did not.
                onClick={() => navigate(`/visits/${p.planId}`)}>
                <Typography fontSize={13} sx={{ flex: 1 }} fontWeight={600}>{p.agency}</Typography>
                <Typography fontSize={11} color="warning.main">Missing: {p.missing.join(', ')}</Typography>
              </Stack>
            ))}
          </Stack>
          <Typography fontSize={11} color="text.secondary" sx={{ mt: 1.5 }}>Click a row to open and complete that report.</Typography>
        </DialogContent>
        <DialogActions><Button onClick={() => setPendingBlock(null)}>Got it</Button></DialogActions>
      </Dialog>
      <AgencyInfoDialog agencyId={infoAgencyId} onClose={() => setInfoAgencyId(null)} />
      {wizardOpen && <VisitWizard onClose={() => setWizardOpen(false)} onSaved={loadPlans} />}
    </Box>
  );
}
