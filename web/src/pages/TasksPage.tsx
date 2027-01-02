import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, ButtonBase, Checkbox, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, FormControl, FormControlLabel, IconButton,
  InputLabel, LinearProgress, Link, Menu, MenuItem, Paper, Select, Stack, Switch, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip, Typography,
  useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import EditIcon from '@mui/icons-material/Edit';
import PersonIcon from '@mui/icons-material/Person';
import SearchIcon from '@mui/icons-material/Search';
import RepeatIcon from '@mui/icons-material/Repeat';
import EventRepeatIcon from '@mui/icons-material/EventRepeat';
import CancelIcon from '@mui/icons-material/Cancel';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useT } from '../i18n';
import { statusColor } from '../utils/status';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import Attachments from '../components/Attachments';
import StaffName from '../components/StaffName';
import { StaffMultiPicker, StaffPicker } from '../components/StaffPicker';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { ADMIN_ROLES, can } from '../auth/roleAccess';
import { TASK_TYPES, taskTypeLabel } from '../utils/taskTypes';
import { TASK_CATEGORIES, categoryCounts, matchesAll, searchWordsOf } from '../utils/myDayWork';
import { taskDaysOverdue } from '../utils/taskOverdue';
import { businessToday } from '../utils/today';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import CompleteTaskDialog, {
  CompletionMark, completeTask, completionOf, decidesRequest, type CompletionDraft,
} from '../components/task/CompleteTaskDialog';
import TaskQuickUpdate from '../components/task/TaskQuickUpdate';
import AssignedByMe, {
  ASSIGNED_OF_TILE, assignedParams, type AssignedChoice, type AssignedStatus,
} from '../components/task/AssignedByMe';
import type { DayScope } from './MyDayPage';

/**
 * My Day lives here as the Today tab (owner, 2026-12-04: "เอามารวมเป็นหน้าเดียวกัน"). Loaded only when
 * the tab is opened, so the Tasks list costs nothing more. /my-day hands over to ?tab=today (App.tsx).
 */
const MyDayPage = lazy(() => import('./MyDayPage'));

/**
 * The page's tabs, and the `?tab=` that opens each. Assigned by me (owner, 2027-01-01): the tasks I
 * gave to other people and where each person's stands (components/task/AssignedByMe.tsx).
 */
type TabKey = 'today' | 'tasks' | 'followups' | 'assigned';
const TAB_KEYS: TabKey[] = ['today', 'tasks', 'followups', 'assigned'];

interface Task {
  id: string;
  title: string;
  description?: string;
  dueDate?: string;
  priority: string;
  assigneeIds?: string[];
  status: TaskStatus;
  type: 'manual' | 'auto' | 'ai';
  helpRequestId?: string | null;
  /** The record this task was opened for (owner, 2026-11-30): an approval request, by id. */
  sourceType?: string | null;
  sourceId?: string | null;
  // What this person may do with the row - decided by the server (api/src/task/task-edit.rules.ts)
  // with the same rule PATCH /tasks/:id enforces, so the page never offers a move it would refuse.
  canEdit?: boolean;
  allowedStatuses?: TaskStatus[];
  /** Set when another module runs this task's status: Management (approval flow), a help request, or an approval request. */
  managedIn?: 'management' | 'help_request' | 'approval_request' | 'purchase_request' | 'expense_claim' | 'leave_request' | 'agency_request' | null;
  /** Part of a request about an agency sent to staff (Agency Approvals, "New request"). */
  teamRequest?: boolean;
  tag?: string | null;
  reason?: string | null;
  carryCount?: number;
  customerName?: string | null;
  isRecurring?: boolean;
  assignedTo: { id: string; name: string; code: string };
  agency?: { id: string; name: string } | null;
  /** What kind of work it is (api management/task-category.rules.ts), stamped by GET /tasks. */
  category?: { key: string; label: string } | null;
  /** The task's report; `report.completion` is what was written when it was marked done. */
  report?: unknown;
}

interface FollowUp {
  id: string; title: string; detail?: string | null;
  dueDate?: string | null; status: string;
  agencyName?: string | null; assigneeName?: string | null;
}

interface Opt { id: string; code: string; name: string; }
interface AgencyOpt { id: string; code?: string | null; name?: string | null }
/**
 * What New Task tells the manager about the person picked (owner, 2027-01-01: "so he knows he needs
 * to do it and follow this task ... ringing sounds when we assign them"). Assigning already rings the
 * person's app like a phone (task_assigned in NotificationToaster's RING_TYPES); a dated task is on
 * their My Day, Activity Plan and calendar; a time rings them again then ("Task Time Reached").
 */
function taskGoesTo(name: string, dated: boolean, timed: boolean): string {
  const now = `${name} gets a ringing alert now.`;
  if (!dated) return `${now} Add a due date to put it on their My Day, Activity Plan and calendar.`;
  return `${now} It goes on their My Day, Activity Plan and calendar on that day${timed ? ', and rings them again at that time' : ''}.`;
}
const agencyLabel = (a: AgencyOpt) => `${a.name ?? a.code ?? ''}${a.code && a.name ? ` (${a.code})` : ''}`;
/**
 * GET /tasks/summary. `overdue` (= `late`) is PART of `open` - every task not done or cancelled - never
 * extra; `waiting` is Waiting + Waiting for approval. Older servers send only the first five.
 */
interface Summary { pending: number; inProgress: number; done: number; overdue: number; total: number; open?: number; waiting?: number; cancelled?: number }

/** 4 ระดับตามที่ทีมใช้จริง — high/medium คือค่าเดิมในฐานข้อมูล แค่เปลี่ยนป้ายที่แสดง */
const PRIORITY_OPTIONS = [
  { v: 'urgent', label: 'Urgent' },
  { v: 'high', label: 'Priority' },
  { v: 'medium', label: 'Regular' },
  { v: 'follow_up', label: 'Follow up' },
  { v: 'low', label: 'Low' },
] as const;
const priorityLabel = (p: string) => PRIORITY_OPTIONS.find((o) => o.v === p)?.label ?? p;
// Color by number of days carried over (roll-over): green → yellow → orange → red
const agingColor = (d: number) => d >= 6 ? '#B04A38' : d >= 4 ? '#E4762B' : d >= 2 ? '#B87A15' : '#157A5B';
const typeIcon = (tp: string) => tp === 'ai' ? <SmartToyIcon fontSize="small" /> : tp === 'auto' ? <AutoAwesomeIcon fontSize="small" /> : <PersonIcon fontSize="small" />;

const EMPTY_TASK_FORM = {
  title: '', description: '', dueDate: '', dueTime: '', priority: 'medium',
  tag: '', customerName: '', agencyId: '', assignedToId: '', assigneeIds: [] as string[],
  isRecurring: false, recurringFreq: 'weekly', recurringUntil: '',
};
type TaskForm = typeof EMPTY_TASK_FORM;
type EditTaskForm = { title: string; description: string; dueDate: string; priority: string; tag: string; customerName: string; assignedToId: string; status: TaskStatus; reason: string };

type TaskStatus = 'pending' | 'in_progress' | 'waiting' | 'submitted' | 'done' | 'overdue' | 'cancelled';
const OPEN_STATUSES: TaskStatus[] = ['pending', 'in_progress', 'waiting', 'submitted', 'overdue'];
const isOpen = (s: string) => (OPEN_STATUSES as string[]).includes(s);
/** Waiting and Waiting for approval come from the Management flow and have no tk.* label. */
const EXTRA_STATUS_LABEL: Record<string, string> = { waiting: 'Waiting', submitted: 'Waiting for approval' };
/** What choosing a status in the row's Status menu says it will do. */
function statusActionLabel(from: string, to: string): string {
  const reopen = from === 'done' || from === 'cancelled';
  if (to === 'pending') return reopen ? 'Reopen (Pending)' : 'Back to Pending';
  if (to === 'in_progress') return reopen ? 'Reopen (In Progress)' : 'Start (In Progress)';
  if (to === 'done') return 'Mark as Done';
  if (to === 'cancelled') return "Cancel (can't do)…";
  return to;
}
/**
 * Close or cancel several tasks at once (requested 2026-12-03). The server takes up to this many
 * per request (BULK_TASK_MAX in api/src/task/dto/task.dto.ts); a larger selection goes in chunks.
 */
const BULK_CHUNK = 100;
interface BulkRefusal { id: string; title: string | null; reason: string }
interface BulkResult { severity: 'success' | 'warning' | 'error'; text: string; refused: BulkRefusal[] }

const managementPath = (id: string) => `/management/tasks/${id}`;
const helpRequestPath = (id: string) => `/help-requests?id=${id}`;
/** An approval request, opened in the Approval Center (owner, 2026-11-30). */
const approvalRequestPath = (id: string) => `/approvals?request=${id}`;
const purchaseRequestPath = (id: string) => `/pr/${id}`;
/** An expense claim, opened on the Expenses page (owner, 2026-11-30). */
const expenseClaimPath = (id: string) => `/expenses?expense=${id}`;
/** Where a leave request opens (leave-task-link.rules.ts leaveRequestPath). */
const leaveRequestPath = (id: string) => `/leave?request=${id}`;
/** An advertising or material request, opened on Agency Requests (owner, 2026-11-30). */
const agencyRequestPath = (t: { sourceType?: string | null; sourceId?: string | null }) =>
  t.sourceType === 'advertising_request' ? `/advertising/${t.sourceId}` : `/material-requests/${t.sourceId}`;


export default function TasksPage() {
  const { user } = useAuth();
  const { t } = useT();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isAdmin = can(user, ADMIN_ROLES);
  const isCloser = can(user, ['closer']);
  const isManager = isAdmin || isCloser;
  // HR and Marketing have no field day: their menu opens Tasks, and so does the page.
  const isStaff = can(user, ['hr', 'marketing']);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<Opt[]>([]);
  const [msg, setMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // ─── Filters ─────────────────────────────────────────────────────────────
  // ?status=overdue in the link opens this page already filtered (owner, 2026-10-02 — the overdue
  // figure on the Notification Center was a number you could not follow).
  const [sp, setSp] = useSearchParams();
  // Not written back into the address: the link's ?status= is taken off it below, once it is read.
  const [filterStatus, setFilterStatus] = usePageState('tasks.status', () => sp.get('status') ?? '');
  // The tab is in the address (?tab=), so a link, a refresh and Back land on the same one. A link
  // that filters the list (?status=) means the Tasks tab; otherwise the day comes first.
  const tabFromUrl = (): TabKey => {
    if (sp.get('status')) return 'tasks';
    const q = sp.get('tab') as TabKey | null;
    return q && TAB_KEYS.includes(q) ? q : (isStaff ? 'tasks' : 'today');
  };
  const [tab, setTabState] = useState<TabKey>(tabFromUrl);
  const setTab = (v: TabKey) => {
    setTabState(v);
    const n = new URLSearchParams(sp); n.set('tab', v); n.delete('status'); setSp(n, { replace: true });
  };
  useEffect(() => {
    const s = sp.get('status');
    if (s) {
      setFilterStatus(s);
      setTabState('tasks');
      const n = new URLSearchParams(sp); n.delete('status'); n.set('tab', 'tasks'); setSp(n, { replace: true });
      return;
    }
    const q = sp.get('tab') as TabKey | null;
    if (q && TAB_KEYS.includes(q)) setTabState(q);
  }, [sp, setSp]);
  // Today stays mounted once opened (its person and dates survive a look at Tasks), and reloads when
  // opened again so a task just closed on the Tasks tab is not still listed as late.
  const [todayOpened, setTodayOpened] = useState(tab === 'today');
  const [todayKey, setTodayKey] = useState(0);
  const prevTab = useRef(tab);
  useEffect(() => {
    if (tab === 'today' && prevTab.current !== 'today') {
      if (todayOpened) setTodayKey((k) => k + 1); else setTodayOpened(true);
    }
    prevTab.current = tab;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  const [filterEmployee, setFilterEmployee] = usePageState('tasks.seller', '', { url: 'seller' });
  const [filterTag, setFilterTag] = usePageState('tasks.type', '', { url: 'type' });
  const [filterCustomer, setFilterCustomer] = usePageState('tasks.customer', '');
  const [filterFrom, setFilterFrom] = usePageState('tasks.from', '');
  const [filterTo, setFilterTo] = usePageState('tasks.to', '');
  const [filterAgency, setFilterAgency] = usePageState('tasks.agency', '');
  // One category of work, and words anywhere on the task (owner, 2026-12-15)
  const [filterCategory, setFilterCategory] = usePageState('tasks.category', '', { url: 'category' });
  const [filterWords, setFilterWords] = usePageState('tasks.q', '', { url: 'q' });
  // Agency requests only (owner, 2026-12-08). One without a due date is at the end of a long list.
  const [filterRequests, setFilterRequests] = usePageState('tasks.requests', false);

  // ─── Assigned by me (owner, 2027-01-01): whose, which days, which status - remembered like the rest ───
  const [assignedChoice, setAssignedChoice] = usePageState<AssignedChoice>('tasks.assigned', { from: '', to: '', people: [] });
  const [assignedStatus, setAssignedStatus] = usePageState<AssignedStatus>('tasks.assignedStatus', '');
  // Whose day and which days Today shows, as My Day reports it (MyDayPage onScope). Data, not a choice.
  const [todayScope, setTodayScope] = useState<DayScope | null>(null);

  // ─── Create dialog ────────────────────────────────────────────────────────
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<TaskForm>({ ...EMPTY_TASK_FORM });
  const [createError, setCreateError] = useState('');
  const [saving, setSaving] = useState(false);
  // No close guard on this dialog: its form state survives closing, so nothing is lost on Cancel.
  // The draft covers the real loss case (refresh / navigating away).
  const createDirty = JSON.stringify(form) !== JSON.stringify(EMPTY_TASK_FORM);
  const taskDraft = useDraft<TaskForm>('new-task', form, createOpen);
  const [draftHandled, setDraftHandled] = useState(false);
  const showRestore = createOpen && !draftHandled && !!taskDraft.saved && !createDirty;
  // The agencies this person may see, for New Task's Agency box (owner, 2027-01-01: "add option to
  // choose agency so the task will also reflect in the agency data"). Read once, when it first opens.
  const [agencyOpts, setAgencyOpts] = useState<AgencyOpt[] | null>(null);
  useEffect(() => {
    if (!createOpen || agencyOpts !== null) return;
    api.get<{ items: AgencyOpt[] }>('/agencies/picker').then((r) => setAgencyOpts(r.data?.items ?? [])).catch(() => setAgencyOpts([]));
  }, [createOpen, agencyOpts]);
  const pickedAgency = agencyOpts?.find((a) => a.id === form.agencyId) ?? null;
  const assignee = employees.find((e) => e.id === form.assignedToId);

  // ─── Edit dialog ──────────────────────────────────────────────────────────
  const [editOpen, setEditOpen] = useState(false);
  const [editTask, setEditTask] = useState<Task | null>(null);
  const [editForm, setEditForm] = useState<EditTaskForm>({ title: '', description: '', dueDate: '', priority: 'medium', tag: '', customerName: '', assignedToId: '', status: 'pending', reason: '' });
  // The row's Status menu
  const [statusMenu, setStatusMenu] = useState<{ anchor: HTMLElement; task: Task } | null>(null);
  const [editInitial, setEditInitial] = useState<EditTaskForm | null>(null);
  const [editError, setEditError] = useState('');
  const guardEdit = useUnsavedGuard(editOpen && !!editInitial && JSON.stringify(editForm) !== JSON.stringify(editInitial));

  // ─── Several at once (2026-12-03) ────────────────────────────────────────
  // Ids of the ticked rows. Cleared whenever the list reloads, so a tick never outlives the row it
  // was put on (a filter change or a status change can take the row out of the list).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false);
  const [bulkReason, setBulkReason] = useState('');
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);

  const [followups, setFollowups] = useState<FollowUp[]>([]);
  const [followupMsg, setFollowupMsg] = useState('');
  const [followupsLoading, setFollowupsLoading] = useState(false);
  const [followupsError, setFollowupsError] = useState('');

  /**
   * The list's filters that the server applies. The tiles on the Tasks tab send the SAME object to
   * /tasks/summary (without the status: there is a tile per status), so a tile counts the list under it.
   */
  const listFilters = useMemo(() => {
    const f: Record<string, string> = {};
    if (filterEmployee) f.assignedToId = filterEmployee;
    if (filterTag) f.tag = filterTag;
    if (filterCustomer) f.customerName = filterCustomer;
    if (filterFrom) f.from = filterFrom;
    if (filterTo) f.to = filterTo;
    return f;
  }, [filterEmployee, filterTag, filterCustomer, filterFrom, filterTo]);

  /**
   * What the four tiles count: the view on screen (owner, 2027-01-01: "follow what's on screen").
   *   Today        the person shown (you, or the one picked) due in its From-To - as My Day reports it
   *   Tasks        the list's own filters (listFilters); Follow-ups keeps the Tasks tab's
   *   Assigned     the tasks you gave, for the people chosen - assignedParams, the tab's own parameters
   * null: nothing to count yet (Today still loading, or an account with no employee record).
   */
  const tileFilters = useMemo<Record<string, string> | null>(() => {
    if (tab === 'assigned') return assignedParams(assignedChoice);
    if (tab === 'today') {
      if (!todayScope || (!todayScope.all && !todayScope.employeeId)) return null;
      return { from: todayScope.from, to: todayScope.to, ...(!todayScope.all && todayScope.employeeId ? { assignedToId: todayScope.employeeId } : {}) };
    }
    return listFilters;
  }, [tab, assignedChoice, todayScope, listFilters]);
  const tileKey = JSON.stringify(tileFilters);
  // the answer is kept with the filters it was asked for, so a slow answer never shows under another view
  const [summaryOf, setSummaryOf] = useState<{ key: string; data: Summary } | null>(null);
  const summary = summaryOf && summaryOf.key === tileKey ? summaryOf.data : null;
  // a filter change asks twice at once (the effect below, and load() for the list): one read is enough
  const summaryAsking = useRef<string | null>(null);
  const loadSummary = useCallback(async () => {
    if (!tileFilters || summaryAsking.current === tileKey) return;
    summaryAsking.current = tileKey;
    try {
      const s = await api.get<Summary>('/tasks/summary', { params: tileFilters });
      setSummaryOf({ key: JSON.stringify(tileFilters), data: s.data });
    } catch { /* the tiles wait; the list under them says what failed */ }
    finally { if (summaryAsking.current === tileKey) summaryAsking.current = null; }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tileKey]);
  useEffect(() => { void loadSummary(); }, [loadSummary]);
  const loadSummaryRef = useRef(loadSummary);
  loadSummaryRef.current = loadSummary;

  const load = useCallback(async () => {
    const params: Record<string, string> = { ...listFilters };
    if (filterStatus) params.status = filterStatus;
    // UX-001: surface load failures + track loading so the list doesn't flash a false "No tasks".
    setLoading(true); setLoadError('');
    try {
      const tk = await api.get('/tasks', { params });
      setTasks(tk.data);
      setSelected(new Set());
      // a change made on this page moves the tiles too
      void loadSummaryRef.current();
    } catch (e) { setLoadError(errMsg(e)); }
    finally { setLoading(false); }
  }, [filterStatus, listFilters]);

  const loadFollowups = async () => {
    setFollowupsLoading(true); setFollowupsError('');
    try { const res = await api.get('/followups'); setFollowups(res.data); }
    catch (e) { setFollowupsError(errMsg(e)); }
    finally { setFollowupsLoading(false); }
  };

  useEffect(() => {
    load();
    if (isManager) api.get('/employees').then((r) => setEmployees(r.data)).catch(() => {});
  }, [load, isManager]);

  useEffect(() => { if (tab === 'followups') loadFollowups(); }, [tab]);

  // Client-side agency filter (for quick text search without extra API)
  // Open work first (owner, 2026-11-30). The list is by due date across every status, so months-old
  // Done and Cancelled rows filled the first pages and the 795 Pending tasks sat behind them. The
  // sort is stable: inside each group the server's due-date order is kept.
  const requestCount = tasks.filter((tk) => tk.teamRequest && isOpen(tk.status)).length;
  const words = searchWordsOf(filterWords);
  const beforeCategory = tasks.filter((tk) => {
    if (filterRequests && !tk.teamRequest) return false;
    if (filterAgency && !tk.agency?.name.toLowerCase().includes(filterAgency.toLowerCase())) return false;
    return matchesAll(words, [
      tk.title, tk.description, tk.agency?.name, tk.customerName, tk.assignedTo?.name, tk.tag && taskTypeLabel(tk.tag), tk.category?.label, tk.status.replace(/_/g, ' '),
    ]);
  });
  // the counts follow the other filters, so each is what choosing it would show
  const categories = categoryCounts(beforeCategory, (tk) => tk.category?.key, TASK_CATEGORIES);
  const filtered = beforeCategory.filter((tk) => !filterCategory || (tk.category?.key ?? 'other') === filterCategory)
    .sort((a, b) => Number(!isOpen(a.status)) - Number(!isOpen(b.status)));
  const hasFilters = !!(filterAgency || filterCustomer || filterEmployee || filterTag || filterFrom || filterTo || filterStatus || filterRequests || filterCategory || filterWords);
  const clearFilters = () => {
    setFilterCategory(''); setFilterWords('');
    setFilterAgency(''); setFilterCustomer(''); setFilterEmployee('');
    setFilterTag(''); setFilterFrom(''); setFilterTo(''); setFilterStatus(''); setFilterRequests(false);
  };
  const taskPg = usePagination(filtered, 'tasks.list');
  const followupPg = usePagination(followups, 'tasks.followups');

  const create = async () => {
    if (saving) return;
    setCreateError('');
    setSaving(true);
    try {
      await api.post('/tasks', {
        title: form.title,
        description: form.description || undefined,
        dueDate: form.dueDate || undefined,
        // the time rings everybody on the task ("Task Time Reached"); it needs its day
        ...(form.dueDate && form.dueTime ? { dueTime: form.dueTime } : {}),
        priority: form.priority,
        tag: form.tag || undefined,
        customerName: form.customerName || undefined,
        agencyId: form.agencyId || undefined,
        assignedToId: form.assignedToId || undefined,
        assigneeIds: form.assigneeIds.length ? form.assigneeIds : undefined,
        isRecurring: form.isRecurring,
        recurringFreq: form.isRecurring ? form.recurringFreq : undefined,
        recurringUntil: form.isRecurring ? form.recurringUntil : undefined,
      });
      setCreateOpen(false);
      setForm({ ...EMPTY_TASK_FORM });
      taskDraft.clear();
      load();
    } catch (e) { setCreateError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const openEdit = (tk: Task) => {
    setEditTask(tk);
    const initial: EditTaskForm = {
      title: tk.title, description: tk.description ?? '',
      dueDate: tk.dueDate ? tk.dueDate.slice(0, 10) : '',
      priority: tk.priority, tag: tk.tag ?? '', customerName: tk.customerName ?? '',
      assignedToId: tk.assignedTo?.id ?? '',
      status: tk.status, reason: '',
    };
    setEditForm(initial);
    setEditInitial(initial);
    setEditError(''); setEditOpen(true);
  };

  /**
   * Save only what changed (owner, 2026-11-30: "edit the task data ... update task status and
   * information"). The dialog used to send every field on every save, so an unchanged assignee or
   * date was written again - and a status could not be changed here at all.
   */
  const editCancelling = !!editTask && editForm.status === 'cancelled' && editTask.status !== 'cancelled';
  const saveEdit = async () => {
    if (!editTask || saving || !editInitial) return;
    setEditError('');
    const body: Record<string, unknown> = {};
    if (editForm.title !== editInitial.title) body.title = editForm.title;
    if (editForm.description !== editInitial.description) body.description = editForm.description;
    if (editForm.dueDate && editForm.dueDate !== editInitial.dueDate) body.dueDate = editForm.dueDate;
    if (editForm.priority !== editInitial.priority) body.priority = editForm.priority;
    if (editForm.tag !== editInitial.tag) body.tag = editForm.tag;
    if (editForm.customerName !== editInitial.customerName) body.customerName = editForm.customerName;
    if (editForm.assignedToId && editForm.assignedToId !== editInitial.assignedToId) body.assignedToId = editForm.assignedToId;
    if (editForm.status !== editInitial.status) {
      body.status = editForm.status;
      if (editCancelling) body.reason = editForm.reason.trim();
    }
    if (!Object.keys(body).length) { setEditOpen(false); setEditTask(null); return; }
    if (body.status === 'done') {
      // the other changes go with the Done, once the report is written
      const rest = { ...body };
      delete rest.status;
      askDone(editTask, rest, () => { setEditOpen(false); setEditTask(null); });
      return;
    }
    setSaving(true);
    try {
      await api.patch(`/tasks/${editTask.id}`, body);
      // load() fetches /tasks/summary too, so the Pending / In Progress / Done / Overdue counters move
      setEditOpen(false); setEditTask(null); load();
    } catch (e) { setEditError(errMsg(e)); }
    finally { setSaving(false); }
  };

  const setStatus = async (id: string, status: string) => {
    try { await api.patch(`/tasks/${id}`, { status }); load(); }
    catch (e) { setMsg(errMsg(e)); }
  };

  /**
   * Done, from any control on this page - the row's button, its Status menu, the edit dialog, the bulk
   * bar - asks for the completion report first, one box (owner, 2026-12-24; 2026-12-29). The
   * dialog calls `save`, which is the same Done as before with the report in its body. A task opened for
   * a request asks it too - its Done is the request's decision (owner, 2026-12-25) - and starts blank:
   * each decision writes its own report, never the one an earlier stage of an agency request left.
   */
  const [completeFor, setCompleteFor] = useState<{
    ids: string[]; title?: string; initial?: CompletionDraft | null; save: (c: CompletionDraft) => Promise<void>;
  } | null>(null);
  const askDone = (tk: Task, extra: Record<string, unknown> = {}, after?: () => void) => setCompleteFor({
    ids: [tk.id], title: tk.title, initial: decidesRequest(tk.managedIn) ? null : completionOf(tk.report),
    save: async (c) => { await completeTask(tk.id, c, extra); after?.(); load(); },
  });

  /** A choice in the row's Status menu: cancelling asks for the reason first. */
  const chooseStatus = (tk: Task, to: TaskStatus) => {
    setStatusMenu(null);
    if (to === 'cancelled') { setCancelReason(''); setCancelFor(tk); return; }
    if (to === 'done') { askDone(tk); return; }
    setStatus(tk.id, to);
  };
  const statusText = (s: string) => EXTRA_STATUS_LABEL[s] ?? t(`tk.${s}`);
  // An older API that does not send these yet: behave as before (everything editable).
  const canEditRow = (tk: Task) => tk.canEdit !== false;
  const nextOf = (tk: Task): TaskStatus[] => tk.allowedStatuses ?? [];

  // Cancel task + record reason (can't do → Keep Log)
  const [cancelFor, setCancelFor] = useState<Task | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const doCancel = async () => {
    if (!cancelFor) return;
    try {
      await api.patch(`/tasks/${cancelFor.id}`, { status: 'cancelled', reason: cancelReason });
      setCancelFor(null); setCancelReason(''); load();
    } catch (e) { setMsg(errMsg(e)); }
  };

  // Move to next day (manual roll-over)
  const moveTomorrow = async (id: string) => {
    const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    try { await api.patch(`/tasks/${id}`, { dueDate: tmr.toISOString().slice(0, 10) }); load(); }
    catch (e) { setMsg(errMsg(e)); }
  };

  const remove = async (id: string) => {
    if (!(await confirmAction({ title: 'Delete this task?', message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/tasks/${id}`); load(); }
    catch (e) { setMsg(errMsg(e)); }
  };

  /**
   * A row can be ticked when it is open and this person may move it to Done or Cancelled - the same
   * `allowedStatuses` the row's own buttons use, from the server. A Management-flow task has none
   * (its approval closes it), so it is never offered here.
   */
  const bulkEligible = (tk: Task) => canEditRow(tk) && isOpen(tk.status)
    && (nextOf(tk).includes('done') || nextOf(tk).includes('cancelled'));
  const eligibleAll = filtered.filter(bulkEligible);
  const eligiblePage = taskPg.pageRows.filter(bulkEligible);
  const pageTicked = eligiblePage.filter((tk) => selected.has(tk.id)).length;
  const toggleOne = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setSelected((s) => {
    const n = new Set(s);
    const allOn = eligiblePage.length > 0 && eligiblePage.every((tk) => n.has(tk.id));
    for (const tk of eligiblePage) { if (allOn) n.delete(tk.id); else n.add(tk.id); }
    return n;
  });
  const chosen = eligibleAll.filter((tk) => selected.has(tk.id));
  const canDoneIds = chosen.filter((tk) => nextOf(tk).includes('done')).map((tk) => tk.id);
  const canCancelIds = chosen.filter((tk) => nextOf(tk).includes('cancelled')).map((tk) => tk.id);

  /** Sends the ticked tasks in chunks and reports what changed and what each refusal said. */
  const runBulk = async (status: 'done' | 'cancelled', ids: string[], reason?: string, completion?: CompletionDraft) => {
    if (!ids.length || bulkBusy) return;
    setBulkBusy(true); setBulkResult(null);
    let changed = 0;
    const refused: BulkRefusal[] = [];
    const titleOf = (id: string) => tasks.find((x) => x.id === id)?.title ?? null;
    for (let i = 0; i < ids.length; i += BULK_CHUNK) {
      const part = ids.slice(i, i + BULK_CHUNK);
      try {
        const r = await api.post<{ changed: number; refused: BulkRefusal[] }>('/tasks/bulk-status', { ids: part, status, reason, completion });
        changed += r.data.changed;
        refused.push(...(r.data.refused ?? []));
      } catch (e) {
        // the whole chunk was turned away (e.g. no reason, or the connection dropped) - say so per task
        refused.push(...part.map((id) => ({ id, title: titleOf(id), reason: errMsg(e) })));
      }
    }
    // ticked rows this move does not apply to (e.g. Done is not offered for them) were not sent
    const skipped = chosen.length - ids.length;
    const verb = status === 'done' ? 'marked Done' : 'cancelled';
    const parts = [`${changed} task${changed === 1 ? '' : 's'} ${verb}.`];
    if (refused.length) parts.push(`${refused.length} could not be changed.`);
    if (skipped > 0) parts.push(`${skipped} ticked task${skipped === 1 ? '' : 's'} left as they were - this move is not open for them.`);
    setBulkResult({ severity: refused.length ? (changed ? 'warning' : 'error') : 'success', text: parts.join(' '), refused });
    setBulkBusy(false);
    setBulkCancelOpen(false); setBulkReason('');
    load();
  };
  /** One completion report for every ticked task, written on each (the dialog says so). */
  const bulkDone = () => {
    const ids = canDoneIds;
    if (!ids.length) return;
    setCompleteFor({ ids, save: (c) => runBulk('done', ids, undefined, c) });
  };

  // What the tiles count, said above them (tileFilters)
  const daySpan = (a: string, b: string) => (!a && !b ? 'any day' : a === b ? formatDate(a) : `${a ? formatDate(a) : '…'} – ${b ? formatDate(b) : '…'}`);
  const listOnly = !!(filterCategory || filterWords || filterAgency || filterRequests);
  const tileCaption = tab === 'today' && todayScope ? (
    todayScope.all
      ? <>Tasks of everyone you may see · due {daySpan(todayScope.from, todayScope.to)}</>
      : <>Tasks of <StaffName inline variant="caption" size={18} name={todayScope.name} employeeId={todayScope.employeeId} /> · due {daySpan(todayScope.from, todayScope.to)}</>
  ) : tab === 'assigned' ? (
    <>
      Tasks you gave to {assignedChoice.people.length ? `the ${assignedChoice.people.length === 1 ? 'person' : `${assignedChoice.people.length} people`} chosen` : 'other people'}
      {(assignedChoice.from || assignedChoice.to) ? ` · due ${daySpan(assignedChoice.from, assignedChoice.to)}` : ''}
    </>
  ) : (
    <>
      {tab === 'followups' ? 'Tasks, as the Tasks tab lists them' : 'Tasks in the list below'}
      {listOnly ? ' (the search, category, agency and Agency requests boxes narrow the list only)' : ''}
    </>
  );

  const markFollowupDone = async (id: string) => {
    try { await api.patch(`/followups/${id}/done`); loadFollowups(); }
    catch (e) { setFollowupMsg(errMsg(e)); }
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="h5" fontWeight={700}>{t('tk.title')}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <PageHistoryButton />
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setCreateError(''); setCreateOpen(true); }}>
            {t('tk.add')}
          </Button>
        </Stack>
      </Stack>

      {msg && <Alert severity={msg.startsWith('Generated') ? 'success' : 'error'} sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}

      {/*
        The task figures, above the tabs so they show on every tab, counting what the tab on screen shows
        (owner, 2027-01-01; tileFilters): the line above them says what that is. Late is PART of the open
        work, not extra. Each opens the list of what it counts: on Today, the Tasks tab for the same
        person and days; on Assigned by me, that tab's own status; on the Tasks tab a second click clears
        the filter, as before.
      */}
      {tileFilters && (
        <Box mb={2}>
          <Typography variant="caption" color="text.secondary" component="div" mb={0.75} role="status">
            {tileCaption}
          </Typography>
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            {[
              { label: t('tk.pending'), value: summary ? summary.pending : '…', color: '#6366f1', key: 'pending' },
              { label: t('tk.in_progress'), value: summary ? summary.inProgress : '…', color: '#0ea5e9', key: 'in_progress' },
              { label: t('tk.done'), value: summary ? summary.done : '…', color: '#22c55e', key: 'done' },
              // of which late: a part of the open tasks, so the figures add up
              { label: summary?.open != null ? `${t('tk.overdue')} · of the ${summary.open} open` : t('tk.overdue'), value: summary ? summary.overdue : '…', color: '#ef4444', key: 'overdue' },
            ].map((c) => (
              <Paper key={c.key} sx={{ minWidth: 110, flex: '1 1 110px', borderTop: `3px solid ${c.color}`,
                outline: (tab === 'tasks' && filterStatus === c.key) || (tab === 'assigned' && assignedStatus === ASSIGNED_OF_TILE[c.key]) ? `2px solid ${c.color}` : 'none' }}>
                <ButtonBase sx={{ p: 2, width: '100%', display: 'block', textAlign: 'left', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}
                  aria-label={`${c.label} tasks: ${c.value} - open the list`}
                  onClick={() => {
                    if (tab === 'assigned') { const s = ASSIGNED_OF_TILE[c.key]; setAssignedStatus((f) => (f === s ? '' : s)); return; }
                    if (tab === 'today' && todayScope) {
                      // the list opens on what the tile counted: the same person and days, and nothing else
                      setFilterCategory(''); setFilterWords(''); setFilterAgency(''); setFilterCustomer(''); setFilterTag(''); setFilterRequests(false);
                      setFilterEmployee(todayScope.all ? '' : todayScope.employeeId ?? '');
                      setFilterFrom(todayScope.from); setFilterTo(todayScope.to);
                    }
                    if (tab !== 'tasks') { setFilterStatus(c.key); setTab('tasks'); return; }
                    setFilterStatus((f) => (f === c.key ? '' : c.key));
                  }}>
                  <Typography variant="h4" fontWeight={700} color={c.color}>{c.value}</Typography>
                  <Typography variant="caption" color="text.secondary">{c.label}</Typography>
                </ButtonBase>
              </Paper>
            ))}
          </Stack>
          {summary?.open != null && summary.open !== summary.pending + summary.inProgress && (
            <Typography variant="caption" color="text.secondary" component="div" mt={0.5}>
              {summary.open} open: {summary.pending} pending, {summary.inProgress} in progress, {summary.open - summary.pending - summary.inProgress} waiting
            </Typography>
          )}
        </Box>
      )}

      <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        <Tab value="today" label={t('tk.tabToday')} />
        <Tab value="tasks" label={t('tk.tabTasks')} />
        <Tab value="followups" label={t('tk.tabFollowups')} />
        <Tab value="assigned" label={t('tk.tabAssigned')} />
      </Tabs>

      {/* ===== Today Tab: My Day ===== */}
      {todayOpened && (
        <Box sx={{ display: tab === 'today' ? 'block' : 'none' }}>
          <Suspense fallback={<LinearProgress />}>
            <MyDayPage embedded refreshKey={todayKey} onScope={setTodayScope} />
          </Suspense>
        </Box>
      )}

      {/* ===== Tasks Tab ===== */}
      {tab === 'tasks' && (
        <>

          {/* Search filters */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap">
              <TextField size="small" label="Search" placeholder="Title, details, agency, customer, person" value={filterWords}
                onChange={(e) => setFilterWords(e.target.value)}
                InputProps={{ startAdornment: <SearchIcon sx={{ mr: 0.5, color: 'text.disabled', fontSize: 18 }} /> }}
                sx={{ minWidth: 220 }} />
              <TextField select size="small" label="Category" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} sx={{ minWidth: 170 }}>
                <MenuItem value="">All categories ({beforeCategory.length})</MenuItem>
                {categories.map((c) => <MenuItem key={c.key} value={c.key}>{c.label} ({c.count})</MenuItem>)}
                {filterCategory && !categories.some((c) => c.key === filterCategory) && (
                  <MenuItem value={filterCategory}>{TASK_CATEGORIES.find((c) => c.key === filterCategory)?.label ?? filterCategory} (0)</MenuItem>
                )}
              </TextField>
              <TextField size="small" label={t('task.searchAgency')} value={filterAgency}
                onChange={(e) => setFilterAgency(e.target.value)}
                InputProps={{ startAdornment: <SearchIcon sx={{ mr: 0.5, color: 'text.disabled', fontSize: 18 }} /> }}
                sx={{ minWidth: 160 }} />
              <TextField size="small" label={t('task.searchCustomer')} value={filterCustomer}
                onChange={(e) => setFilterCustomer(e.target.value)} sx={{ minWidth: 160 }} />
              {isManager && (
                <FormControl size="small" sx={{ minWidth: 150 }}>
                  <InputLabel>{t('c.seller')}</InputLabel>
                  <Select value={filterEmployee} label={t('c.seller')} onChange={(e) => setFilterEmployee(e.target.value)}>
                    <MenuItem value="">{t('pl.allSellers')}</MenuItem>
                    {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
                  </Select>
                </FormControl>
              )}
              <FormControl size="small" sx={{ minWidth: 130 }}>
                <InputLabel>{t('task.tag')}</InputLabel>
                <Select value={filterTag} label={t('task.tag')} onChange={(e) => setFilterTag(e.target.value)}>
                  <MenuItem value="">{t('c.all')}</MenuItem>
                  {TASK_TYPES.map((tg) => <MenuItem key={tg.key} value={tg.key}>{tg.label}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" type="date" label={t('pl.dateFrom')} value={filterFrom}
                onChange={(e) => setFilterFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
              <TextField size="small" type="date" label={t('pl.dateTo')} value={filterTo}
                onChange={(e) => setFilterTo(e.target.value)} InputLabelProps={{ shrink: true }} />
              <Chip label={requestCount ? `Agency requests (${requestCount})` : 'Agency requests'} onClick={() => setFilterRequests((v) => !v)}
                aria-pressed={filterRequests} color={filterRequests ? 'primary' : 'default'} variant={filterRequests ? 'filled' : 'outlined'}
                sx={{ alignSelf: 'center' }} />
              {hasFilters && (
                <Button size="small" onClick={clearFilters}>
                  {t('task.clearFilters')}
                </Button>
              )}
            </Stack>
          </Paper>

          {/* Several at once (2026-12-03): tick rows, then Done or Cancel for all of them. */}
          {bulkResult && (
            <Alert severity={bulkResult.severity} sx={{ mb: 2 }} onClose={() => setBulkResult(null)}>
              {bulkResult.text}
              {bulkResult.refused.length > 0 && (
                <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                  {bulkResult.refused.slice(0, 10).map((r) => (
                    <li key={r.id}><b>{r.title ?? 'A task'}</b> — {r.reason}</li>
                  ))}
                  {bulkResult.refused.length > 10 && <li>… and {bulkResult.refused.length - 10} more</li>}
                </Box>
              )}
            </Alert>
          )}
          {!loadError && eligibleAll.length > 0 && (
            <Paper variant="outlined" sx={{ p: 1, mb: 1.5, position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.paper' }}>
              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                <Checkbox size="small" checked={eligiblePage.length > 0 && pageTicked === eligiblePage.length}
                  indeterminate={pageTicked > 0 && pageTicked < eligiblePage.length}
                  onChange={togglePage} disabled={!eligiblePage.length || bulkBusy}
                  inputProps={{ 'aria-label': 'Select the open tasks on this page' }} />
                {selected.size === 0 ? (
                  <>
                    <Typography variant="body2" color="text.secondary">Select tasks to close or cancel several at once</Typography>
                    <Button size="small" onClick={() => setSelected(new Set(eligibleAll.map((tk) => tk.id)))} disabled={bulkBusy}>
                      Select all {eligibleAll.length} open in this list
                    </Button>
                  </>
                ) : (
                  <>
                    <Typography variant="body2" fontWeight={700}>{chosen.length} selected</Typography>
                    {chosen.length < eligibleAll.length && (
                      <Button size="small" onClick={() => setSelected(new Set(eligibleAll.map((tk) => tk.id)))} disabled={bulkBusy}>
                        Select all {eligibleAll.length}
                      </Button>
                    )}
                    <Box sx={{ flexGrow: 1 }} />
                    <Button size="small" variant="contained" color="success" startIcon={<CheckCircleOutlineIcon />}
                      disabled={bulkBusy || !canDoneIds.length} onClick={bulkDone}>
                      Mark as Done ({canDoneIds.length})
                    </Button>
                    <Button size="small" variant="outlined" color="warning" startIcon={<CancelIcon />}
                      disabled={bulkBusy || !canCancelIds.length} onClick={() => { setBulkReason(''); setBulkCancelOpen(true); }}>
                      Cancel… ({canCancelIds.length})
                    </Button>
                    <Button size="small" onClick={() => setSelected(new Set())} disabled={bulkBusy}>Clear</Button>
                  </>
                )}
              </Stack>
              {bulkBusy && <LinearProgress sx={{ mt: 1 }} />}
            </Paper>
          )}

          {/* Task list */}
          <Stack spacing={1.5}>
            {loadError && <LoadError what="tasks" error={loadError} onRetry={load} />}
            {loading && filtered.length === 0 && !loadError && (
              <Paper><ListSkeleton rows={5} /></Paper>
            )}
            {!loading && !loadError && filtered.length === 0 && (
              <Paper>
                {hasFilters ? (
                  <EmptyState title="No matching tasks" message="Try clearing the filters to see all tasks." />
                ) : (
                  <EmptyState title="No tasks yet" message="Add a task to start tracking your work." createLabel="Add Task"
                    onCreate={() => { setCreateError(''); setCreateOpen(true); }} />
                )}
              </Paper>
            )}
            {!loadError && taskPg.pageRows.map((tk) => (
              <Paper key={tk.id} sx={{ p: 2, opacity: tk.status === 'done' ? 0.6 : 1 }}>
                {/* on a phone the buttons go under the task: beside it they left the title and labels no room */}
                <Stack direction="row" alignItems="flex-start" spacing={1.5} sx={{ flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
                  {/* a tick only where Done or Cancel is open to this person - see bulkEligible */}
                  {eligibleAll.length > 0 && (
                    bulkEligible(tk)
                      ? <Checkbox size="small" checked={selected.has(tk.id)} onChange={() => toggleOne(tk.id)} disabled={bulkBusy}
                          sx={{ p: 0.25, mt: -0.25 }} inputProps={{ 'aria-label': `Select ${tk.title}` }} />
                      : <Box sx={{ width: 28, flexShrink: 0 }} />
                  )}
                  <Box sx={{ color: 'text.secondary', mt: 0.3 }}>{typeIcon(tk.type)}</Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                      {/* the title opens the task: details, conversation, history (owner, 2026-12-05) */}
                      <Link component={RouterLink} to={managementPath(tk.id)} underline="hover" color="inherit"
                        fontWeight={600} sx={{ textDecoration: tk.status === 'done' ? 'line-through' : 'none' }}>
                        {tk.title}
                      </Link>
                      {tk.isRecurring && <Tooltip title={t('task.recurring')}><RepeatIcon fontSize="small" color="action" titleAccess={t('task.recurring')} /></Tooltip>}
                      <Chip size="small" label={priorityLabel(tk.priority)} color={statusColor(tk.priority, 'priority')} />
                      {/*
                        The status is the control (owner, 2026-11-30): a labelled chip with a menu,
                        not only hover-tooltip icons, so it can be found on a phone and on a Done or
                        Cancelled row, which had nothing but the pencil and the bin.
                      */}
                      <Chip size="small" label={statusText(tk.status)} color={statusColor(tk.status)} variant="outlined"
                        {...(canEditRow(tk) && (nextOf(tk).length > 0 || tk.managedIn) ? {
                          clickable: true,
                          deleteIcon: <ArrowDropDownIcon />,
                          onDelete: (e: React.MouseEvent<HTMLElement>) => setStatusMenu({ anchor: (e.currentTarget.closest('.MuiChip-root') as HTMLElement | null) ?? e.currentTarget, task: tk }),
                          onClick: (e: React.MouseEvent<HTMLElement>) => setStatusMenu({ anchor: e.currentTarget, task: tk }),
                          'aria-label': `Change status: ${statusText(tk.status)}`,
                          'aria-haspopup': 'menu' as const,
                        } : {})} />
                      {tk.status === 'done' && <CompletionMark report={tk.report} />}
                      {/* the same box as every other list: status, a report, a tag (owner, 2026-12-30) */}
                      <TaskQuickUpdate taskId={tk.id} title={tk.title} onChanged={() => void load()} />
                      <Chip size="small" label={t(`tk.${tk.type}`)} variant="outlined" />
                      {tk.teamRequest && <Chip size="small" label="Agency request" color="secondary" variant="outlined" />}
                      {tk.tag && <Chip size="small" label={taskTypeLabel(tk.tag)} variant="outlined" color="info" />}
                      {/* one definition of overdue: carried days + days past the due date (utils/taskOverdue.ts) */}
                      {(() => {
                        const late = taskDaysOverdue(tk, businessToday());
                        return late > 0 && (
                          <Chip size="small" label={`${late} day${late === 1 ? '' : 's'} overdue`} sx={{ bgcolor: agingColor(late), color: '#fff', fontWeight: 700 }} />
                        );
                      })()}
                    </Stack>
                    {tk.status === 'cancelled' && tk.reason && (
                      <Typography variant="caption" sx={{ color: 'error.main', display: 'block', mt: 0.5 }}>✖ Reason: {tk.reason}</Typography>
                    )}
                    {tk.description && <Typography variant="body2" color="text.secondary" mt={0.5}>{tk.description}</Typography>}
                    <Stack direction="row" spacing={2} mt={0.5} flexWrap="wrap">
                      <Typography variant="caption" color="text.secondary">
                        {/* the assignee's face before their name (owner, 2026-11-18). Task.assignedTo is an EMPLOYEE. */}
                        {t('tk.assignTo')}: <StaffName inline variant="caption" size={20} name={tk.assignedTo?.name} employeeId={tk.assignedTo?.id} />
                        {/* งานที่แชร์กัน — บอกให้รู้ว่าไม่ได้รับผิดชอบคนเดียว */}
                        {(tk.assigneeIds?.length ?? 0) > 1 && ` +${tk.assigneeIds!.length - 1} more`}
                      </Typography>
                      {tk.agency && <Typography variant="caption" color="text.secondary">🏪 {tk.agency.name}</Typography>}
                      {tk.customerName && <Typography variant="caption" color="text.secondary">👤 {tk.customerName}</Typography>}
                      {tk.dueDate && (
                        <Typography variant="caption" color={taskDaysOverdue(tk, businessToday()) > 0 ? 'error' : 'text.secondary'}>
                          📅 {formatDate(tk.dueDate)}
                        </Typography>
                      )}
                    </Stack>
                  </Box>
                  <Stack direction="row" spacing={0.5} sx={{ width: { xs: '100%', sm: 'auto' }, justifyContent: 'flex-end' }}>
                    {canEditRow(tk) && (
                      <Tooltip title={t('tk.editTooltip')}>
                        <IconButton size="small" aria-label={t('tk.editTooltip')} onClick={() => openEdit(tk)}><EditIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {/* the quick buttons offer exactly what the Status menu does - one rule, from the server */}
                    {canEditRow(tk) && tk.status === 'pending' && nextOf(tk).includes('in_progress') && (
                      <Tooltip title={t('tk.in_progress')}>
                        <IconButton size="small" aria-label={t('tk.in_progress')} onClick={() => setStatus(tk.id, 'in_progress')}><PlayArrowIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {canEditRow(tk) && isOpen(tk.status) && nextOf(tk).includes('done') && (
                      <Tooltip title={t('tk.done')}>
                        <IconButton size="small" color="success" aria-label={t('tk.done')} onClick={() => askDone(tk)}><CheckCircleOutlineIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {canEditRow(tk) && isOpen(tk.status) && tk.managedIn !== 'management' && (
                      <Tooltip title="Move to tomorrow">
                        <IconButton size="small" aria-label="Move to tomorrow" onClick={() => moveTomorrow(tk.id)}><EventRepeatIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {canEditRow(tk) && nextOf(tk).includes('cancelled') && (
                      <Tooltip title="Can't do / Cancel (record reason)">
                        <IconButton size="small" color="warning" aria-label="Can't do / Cancel (record reason)" onClick={() => { setCancelReason(''); setCancelFor(tk); }}><CancelIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                    {(tk.type === 'manual' || isAdmin) && (
                      <Tooltip title={t('tk.delete')}>
                        <IconButton size="small" color="error" aria-label={t('tk.delete')} onClick={() => remove(tk.id)}><DeleteOutlineIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                </Stack>
                {tk.status === 'in_progress' && <LinearProgress sx={{ mt: 1, borderRadius: 4, height: 4 }} />}
              </Paper>
            ))}
            {!loadError && <TablePager {...taskPg.pager} />}
          </Stack>
        </>
      )}

      {/* ===== Assigned by me Tab (owner, 2027-01-01) ===== */}
      {tab === 'assigned' && (
        <AssignedByMe choice={assignedChoice} status={assignedStatus}
          onChoice={setAssignedChoice} onStatus={setAssignedStatus} onChanged={() => void loadSummary()} />
      )}

      {/* ===== Follow-ups Tab ===== */}
      {tab === 'followups' && (
        <>
          {followupMsg && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setFollowupMsg('')}>{followupMsg}</Alert>}
          {followupsError ? (
            <LoadError what="follow-up tasks" error={followupsError} onRetry={loadFollowups} />
          ) : isMobile ? (
            /* ── Mobile: card view ── */
            <Stack spacing={1}>
              {followupsLoading && followups.length === 0 && <Paper variant="outlined"><ListSkeleton rows={4} /></Paper>}
              {!followupsLoading && followups.length === 0 && (
                <EmptyState title="No follow-up tasks yet" message="Follow-ups created from visits and calls will appear here." />
              )}
              {followupPg.pageRows.map((fu) => (
                <Paper key={fu.id} variant="outlined" sx={{ p: 1.5, opacity: fu.status === 'done' ? 0.55 : 1 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" mb={0.5}>
                    <Typography variant="body2" fontWeight={600} sx={{ textDecoration: fu.status === 'done' ? 'line-through' : 'none', flex: 1, pr: 1 }}>
                      {fu.title}
                    </Typography>
                    {fu.status !== 'done' && (
                      <Tooltip title={t('tk.markDone')}>
                        <IconButton size="small" color="success" aria-label={t('tk.markDone')} onClick={() => markFollowupDone(fu.id)}>
                          <CheckCircleOutlineIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </Stack>
                  {fu.detail && <Typography variant="caption" color="text.secondary" display="block">{fu.detail}</Typography>}
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap mt={0.75} alignItems="center">
                    <Chip size="small" label={fu.status} color={statusColor(fu.status)} variant="outlined" />
                    <Typography variant="caption" color="text.secondary">📅 {formatDate(fu.dueDate)}</Typography>
                    {fu.agencyName && <Typography variant="caption" color="text.secondary">🏢 {fu.agencyName}</Typography>}
                    {fu.assigneeName && <StaffName inline name={fu.assigneeName} variant="caption" size={18} color="text.secondary" />}
                  </Stack>
                </Paper>
              ))}
              <TablePager {...followupPg.pager} />
            </Stack>
          ) : (
          <Paper sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth: 640 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('tk.followupDueDate')}</TableCell>
                  <TableCell>{t('tk.followupTitle')}</TableCell>
                  <TableCell>{t('tk.followupAgency')}</TableCell>
                  <TableCell>{t('tk.followupAssignee')}</TableCell>
                  <TableCell>{t('tk.followupStatus')}</TableCell>
                  <TableCell align="right">{t('tk.followupAction')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {followupsLoading && followups.length === 0 && <TableSkeleton cols={6} rows={5} />}
                {!followupsLoading && followups.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} sx={{ p: 0, borderBottom: 0 }}>
                      <EmptyState title="No follow-up tasks yet" message="Follow-ups created from visits and calls will appear here." />
                    </TableCell>
                  </TableRow>
                )}
                {followupPg.pageRows.map((fu) => (
                  <TableRow key={fu.id} sx={{ opacity: fu.status === 'done' ? 0.5 : 1 }}>
                    <TableCell>{formatDate(fu.dueDate)}</TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600} sx={{ textDecoration: fu.status === 'done' ? 'line-through' : 'none' }}>
                        {fu.title}
                      </Typography>
                      {fu.detail && <Typography variant="caption" color="text.secondary">{fu.detail}</Typography>}
                    </TableCell>
                    <TableCell>{fu.agencyName ?? '—'}</TableCell>
                    <TableCell><StaffName name={fu.assigneeName} /></TableCell>
                    <TableCell>
                      <Chip size="small" label={fu.status} color={statusColor(fu.status)} variant="outlined" />
                    </TableCell>
                    <TableCell align="right">
                      {fu.status !== 'done' && (
                        <Tooltip title={t('tk.markDone')}>
                          <IconButton size="small" color="success" aria-label={t('tk.markDone')} onClick={() => markFollowupDone(fu.id)}>
                            <CheckCircleOutlineIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...followupPg.pager} />
          </Paper>
          )}
        </>
      )}

      {/* ─── The row's Status menu ─── */}
      <Menu anchorEl={statusMenu?.anchor ?? null} open={!!statusMenu} onClose={() => setStatusMenu(null)}>
        {statusMenu && nextOf(statusMenu.task).map((s) => (
          <MenuItem key={s} onClick={() => chooseStatus(statusMenu.task, s)}>
            {statusActionLabel(statusMenu.task.status, s)}
          </MenuItem>
        ))}
        {/* Management-assigned work closes by approval: its own page runs start, submit and approve */}
        {statusMenu?.task.managedIn === 'management' && (
          <MenuItem component={RouterLink} to={managementPath(statusMenu.task.id)} onClick={() => setStatusMenu(null)}>
            Open on the Management page (start, submit, approve)
          </MenuItem>
        )}
        {statusMenu?.task.managedIn === 'help_request' && statusMenu.task.helpRequestId && (
          <MenuItem component={RouterLink} to={helpRequestPath(statusMenu.task.helpRequestId)} onClick={() => setStatusMenu(null)}>
            Open the help request (cancel or reject it there)
          </MenuItem>
        )}
        {/* Done approves and Cancelled rejects it - offered above only to its approver */}
        {/* Done does the request's current stage and may hand the task on - offered only to who acts now */}
        {statusMenu?.task.managedIn === 'agency_request' && statusMenu.task.sourceId && (
          <MenuItem component={RouterLink} to={agencyRequestPath(statusMenu.task)} onClick={() => setStatusMenu(null)}>
            Open the agency request (it moves stage by stage)
          </MenuItem>
        )}
        {statusMenu?.task.managedIn === 'approval_request' && statusMenu.task.sourceId && (
          <MenuItem component={RouterLink} to={approvalRequestPath(statusMenu.task.sourceId)} onClick={() => setStatusMenu(null)}>
            Open the approval request (only its approver decides)
          </MenuItem>
        )}
        {/* Done approves and Cancelled rejects the PR - offered above only to a manager who did not raise it */}
        {statusMenu?.task.managedIn === 'purchase_request' && statusMenu.task.sourceId && (
          <MenuItem component={RouterLink} to={purchaseRequestPath(statusMenu.task.sourceId)} onClick={() => setStatusMenu(null)}>
            Open the purchase request (a manager decides)
          </MenuItem>
        )}
        {/* An expense claim's task: Done approves and Cancelled rejects the claim - offered above only to who may decide it */}
        {statusMenu?.task.managedIn === 'expense_claim' && statusMenu.task.sourceId && (
          <MenuItem component={RouterLink} to={expenseClaimPath(statusMenu.task.sourceId)} onClick={() => setStatusMenu(null)}>
            Open the expense claim (only its approver decides)
          </MenuItem>
        )}
        {/* Done approves and Cancelled rejects the leave - offered above only to a leave approver */}
        {statusMenu?.task.managedIn === 'leave_request' && statusMenu.task.sourceId && (
          <MenuItem component={RouterLink} to={leaveRequestPath(statusMenu.task.sourceId)} onClick={() => setStatusMenu(null)}>
            Open the leave request (a leave approver decides)
          </MenuItem>
        )}
      </Menu>

      {/* ─── Create dialog ─── */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{t('tk.addTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {showRestore && (
              <Alert severity="info"
                action={<>
                  <Button color="inherit" size="small" onClick={() => { if (taskDraft.saved) setForm({ ...EMPTY_TASK_FORM, ...taskDraft.saved }); setDraftHandled(true); }}>Restore</Button>
                  <Button color="inherit" size="small" onClick={() => { taskDraft.clear(); setDraftHandled(true); }}>Discard</Button>
                </>}>
                You have an unsaved task draft from before.
              </Alert>
            )}
            {createError && <Alert severity="error">{createError}</Alert>}
            <TextField label={t('tk.taskName')} value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })} required autoFocus size="small" />
            <TextField label={t('tk.desc')} value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })} multiline rows={2} size="small" />
            <Stack direction="row" spacing={2}>
              <TextField label={t('tk.due')} type="date" value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              {/* the time rings everybody on the task, like a phone ("Task Time Reached") */}
              <TextField label="Time" type="time" value={form.dueTime} disabled={!form.dueDate}
                onChange={(e) => setForm({ ...form, dueTime: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" sx={{ minWidth: 118, flex: 'none' }} />
            </Stack>
            <TextField select label={t('tk.priority')} value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value })} size="small" fullWidth>
              {PRIORITY_OPTIONS.map((o) => <MenuItem key={o.v} value={o.v}>{o.label}</MenuItem>)}
            </TextField>
            <Stack direction="row" spacing={2}>
              <FormControl size="small" fullWidth>
                <InputLabel>{t('task.tag')}</InputLabel>
                <Select value={form.tag} label={t('task.tag')}
                  onChange={(e) => setForm({ ...form, tag: e.target.value })}>
                  <MenuItem value="">{t('c.none')}</MenuItem>
                  {TASK_TYPES.map((tg) => <MenuItem key={tg.key} value={tg.key}>{tg.label}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" label={t('task.customerName')} value={form.customerName}
                onChange={(e) => setForm({ ...form, customerName: e.target.value })} fullWidth />
            </Stack>

            <Autocomplete size="small" fullWidth options={agencyOpts ?? []} loading={agencyOpts === null}
              value={pickedAgency} onChange={(_, a) => setForm({ ...form, agencyId: a?.id ?? '' })}
              getOptionLabel={agencyLabel} isOptionEqualToValue={(a, b) => a.id === b.id}
              noOptionsText="No agency by that name"
              renderInput={(params) => (
                <TextField {...params} label="Agency (optional)" placeholder="Type the agency name or code"
                  helperText={pickedAgency ? 'The task shows on this agency and on the Agency Matrix' : 'Choose the agency this task is about'} />
              )} />

            {isManager && employees.length > 0 && (
              <StaffPicker label="Assign To" people={employees} emptyLabel="— Unassigned (Self) —"
                value={form.assignedToId}
                onChange={(id) => setForm({ ...form, assignedToId: id, assigneeIds: form.assigneeIds.filter((x) => x !== id) })}
                helperText={assignee
                  ? taskGoesTo(assignee.name, !!form.dueDate, !!(form.dueDate && form.dueTime))
                  : 'Leave it to keep the task yourself'} />
            )}

            {/* งานชิ้นเดียวกัน หลายคนรับผิดชอบร่วม — ใครกดเสร็จก็จบทั้งใบ */}
            {isManager && employees.length > 0 && (
              <StaffMultiPicker label="Share with (optional)"
                people={employees.filter((e) => e.id !== form.assignedToId)}
                value={form.assigneeIds}
                onChange={(ids) => setForm({ ...form, assigneeIds: ids })}
                helperText="One shared task — everyone selected sees it, anyone can complete it. Each of them gets the ringing alert too." />
            )}

            <Divider />
            <FormControlLabel
              control={<Switch checked={form.isRecurring} onChange={(e) => setForm({ ...form, isRecurring: e.target.checked })} />}
              label={<Stack direction="row" spacing={0.5} alignItems="center"><RepeatIcon fontSize="small" /><span>{t('task.recurring')}</span></Stack>}
            />
            {form.isRecurring && (
              <Stack direction="row" spacing={2}>
                <TextField select label={t('task.recurringFreq')} value={form.recurringFreq}
                  onChange={(e) => setForm({ ...form, recurringFreq: e.target.value })} size="small" fullWidth>
                  <MenuItem value="daily">{t('task.recurringDaily')}</MenuItem>
                  <MenuItem value="weekly">{t('task.recurringWeekly')}</MenuItem>
                </TextField>
                <TextField type="date" label={t('task.recurringUntil')} value={form.recurringUntil}
                  onChange={(e) => setForm({ ...form, recurringUntil: e.target.value })}
                  InputLabelProps={{ shrink: true }} size="small" fullWidth />
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={create} disabled={!form.title || saving}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* ─── Edit dialog ─── */}
      <Dialog open={editOpen} onClose={guardEdit(() => setEditOpen(false))} fullWidth maxWidth="sm">
        <DialogTitle>{t('tk.editTitle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {editError && <Alert severity="error">{editError}</Alert>}
            {/* Status, in the dialog too (owner, 2026-11-30): the pencil used to edit everything but this. */}
            {editTask && (
              <TextField select label="Status" value={editForm.status} size="small"
                onChange={(e) => setEditForm({ ...editForm, status: e.target.value as TaskStatus })}
                disabled={nextOf(editTask).length === 0}
                helperText={
                  editTask.managedIn === 'management' ? (
                    <>Run on its Management page (start, submit, approve): <Link component={RouterLink} to={managementPath(editTask.id)}>open it</Link></>
                  ) : editTask.managedIn === 'help_request' && editTask.helpRequestId ? (
                    <>Follows its help request. To cancel or reopen, <Link component={RouterLink} to={helpRequestPath(editTask.helpRequestId)}>open the help request</Link></>
                  ) : editTask.managedIn === 'agency_request' && editTask.sourceId ? (
                    <>Done completes the request's current stage and Cancelled rejects it - only for who acts at that stage. <Link component={RouterLink} to={agencyRequestPath(editTask)}>Open the request</Link></>
                  ) : editTask.managedIn === 'approval_request' && editTask.sourceId ? (
                    <>Done approves and Cancelled rejects its approval request - its approver only. <Link component={RouterLink} to={approvalRequestPath(editTask.sourceId)}>Open the request</Link></>
                  ) : editTask.managedIn === 'purchase_request' && editTask.sourceId ? (
                    <>Done approves and Cancelled rejects its purchase request - a manager who did not raise it. <Link component={RouterLink} to={purchaseRequestPath(editTask.sourceId)}>Open the PR</Link></>
                  ) : editTask.managedIn === 'expense_claim' && editTask.sourceId ? (
                    <>Done approves and Cancelled rejects its expense claim - its approver only. <Link component={RouterLink} to={expenseClaimPath(editTask.sourceId)}>Open the claim</Link></>
                  ) : editTask.managedIn === 'leave_request' && editTask.sourceId ? (
                    <>Done approves and Cancelled rejects its leave request - a leave approver only. <Link component={RouterLink} to={leaveRequestPath(editTask.sourceId)}>Open the leave request</Link></>
                  ) : nextOf(editTask).length === 0 ? 'This status cannot be changed here.' : undefined
                }>
                <MenuItem value={editTask.status}>{statusText(editTask.status)}</MenuItem>
                {nextOf(editTask).map((s) => <MenuItem key={s} value={s}>{statusActionLabel(editTask.status, s)}</MenuItem>)}
              </TextField>
            )}
            {editCancelling && (
              <TextField label="Reason for cancelling (saved as a Log)" value={editForm.reason} required multiline minRows={2} size="small"
                onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} />
            )}
            <TextField label={t('tk.taskName')} value={editForm.title}
              onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} required autoFocus size="small" />
            <TextField label={t('tk.desc')} value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} multiline rows={2} size="small" />
            <Stack direction="row" spacing={2}>
              {/* a Management task's date and people are a manager's to change (ManagementService.reassign) */}
              <TextField label={t('tk.due')} type="date" value={editForm.dueDate}
                onChange={(e) => setEditForm({ ...editForm, dueDate: e.target.value })}
                disabled={editTask?.managedIn === 'management' && !isAdmin}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              <TextField select label={t('tk.priority')} value={editForm.priority}
                onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })} size="small" fullWidth>
                {PRIORITY_OPTIONS.map((o) => <MenuItem key={o.v} value={o.v}>{o.label}</MenuItem>)}
              </TextField>
            </Stack>
            <Stack direction="row" spacing={2}>
              {/* the type of a Management or help-request task is what puts it in that flow - not changed here */}
              <FormControl size="small" fullWidth disabled={!!editTask?.managedIn}>
                <InputLabel>{t('task.tag')}</InputLabel>
                <Select value={editForm.tag} label={t('task.tag')}
                  onChange={(e) => setEditForm({ ...editForm, tag: e.target.value })}>
                  <MenuItem value="">{t('c.none')}</MenuItem>
                  {/* a stored type that is not in the picker (a Management category) still shows */}
                  {editForm.tag && !TASK_TYPES.some((tg) => tg.key === editForm.tag) && (
                    <MenuItem value={editForm.tag}>{taskTypeLabel(editForm.tag)}</MenuItem>
                  )}
                  {TASK_TYPES.map((tg) => <MenuItem key={tg.key} value={tg.key}>{tg.label}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" label={t('task.customerName')} value={editForm.customerName}
                onChange={(e) => setEditForm({ ...editForm, customerName: e.target.value })} fullWidth />
            </Stack>
            {isManager && employees.length > 0 && (editTask?.managedIn !== 'management' || isAdmin) && (
              <StaffPicker label="Assign To" people={employees} emptyLabel="— Keep Unchanged —"
                value={editForm.assignedToId}
                onChange={(id) => setEditForm({ ...editForm, assignedToId: id })} />
            )}
            {/*
              Files on the task itself (owner, 2026-10-02). Management asked to attach a photo or a
              file to a reminder note. A task report already takes photos; this is for the task — the
              quote, the drawing, the letter that explains what has to be done. It saves on its own,
              so it is outside the form's unsaved-changes guard on purpose.
            */}
            {editTask && (
              <>
                <Divider />
                <Attachments entity="task" id={editTask.id} label="Photos and files" dense />
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={guardEdit(() => setEditOpen(false))}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={saveEdit} disabled={!editForm.title || saving || (editCancelling && !editForm.reason.trim())}>{t('common.save')}</Button>
        </DialogActions>
      </Dialog>

      {/* Done asks for the completion report - one task, or the same report for every ticked one */}
      <CompleteTaskDialog open={!!completeFor} onClose={() => setCompleteFor(null)}
        taskIds={completeFor?.ids ?? []} count={completeFor?.ids.length ?? 1} title={completeFor?.title}
        initial={completeFor?.initial ?? null} save={(c) => completeFor ? completeFor.save(c) : Promise.resolve()} />

      {/* Cancel task + record reason */}
      <Dialog open={!!cancelFor} onClose={() => setCancelFor(null)} fullWidth maxWidth="xs">
        <DialogTitle>Can't Do / Cancel Task</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" mb={1.5} noWrap>{cancelFor?.title}</Typography>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason (saved as a Log)"
            value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelFor(null)}>Close</Button>
          <Button variant="contained" color="warning" onClick={doCancel} disabled={!cancelReason.trim()}>Confirm Cancel</Button>
        </DialogActions>
      </Dialog>

      {/* Cancel several at once: one reason, saved on each task (2026-12-03) */}
      <Dialog open={bulkCancelOpen} onClose={() => (bulkBusy ? undefined : setBulkCancelOpen(false))} fullWidth maxWidth="xs">
        <DialogTitle>Cancel {canCancelIds.length} task{canCancelIds.length === 1 ? '' : 's'}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" mb={1.5}>
            The same reason is saved on every task, as it would be when cancelling each one.
          </Typography>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason (saved as a Log)" inputProps={{ maxLength: 500 }}
            value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />
          {bulkBusy && <LinearProgress sx={{ mt: 1.5 }} />}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkCancelOpen(false)} disabled={bulkBusy}>Close</Button>
          <Button variant="contained" color="warning" disabled={!bulkReason.trim() || bulkBusy}
            onClick={() => runBulk('cancelled', canCancelIds, bulkReason.trim())}>
            Cancel {canCancelIds.length} task{canCancelIds.length === 1 ? '' : 's'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
