import { useEffect, useRef, useState } from 'react';
import { agencyDisplayName } from '../utils/agencyName';
import { PersonSelect, PeopleMultiSelect, type Person } from '../components/PeoplePicker';
import { visitsApi, type VisitPhoto } from '../api/visits';
import { ACTIVITY_KIND_LIST } from '../constants/activityKinds';
import { toast } from '../components/toast';
import {
  Alert, Avatar, Badge, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControl, FormControlLabel, InputLabel, LinearProgress,
  MenuItem, Paper, Select, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography, Autocomplete, IconButton, useMediaQuery,
} from '@mui/material';
import { Download, Phone, SwapHoriz, DeleteOutline } from '@mui/icons-material';
import AddIcon from '@mui/icons-material/Add';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import { Link } from 'react-router-dom';
import SearchIcon from '@mui/icons-material/Search';
import AgencyInfoDialog from '../components/AgencyInfoDialog';
import VisitWizard from '../components/VisitWizard';
import { api, errMsg } from '../api/client';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import AgencyCard from '../components/AgencyCard';
import { useRealtime } from '../realtime/realtime';
import { useT } from '../i18n';
import { useAuth } from '../auth/AuthContext';
import { openStyledReport, activityReportColumns, ACTIVITY_REPORT_TITLE } from '../utils/saleReports';
import { ddmmyy } from '../utils/exportName';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import { confirmAction } from '../components/confirm';
import { TableSkeleton, ListSkeleton } from '../components/Skeletons';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { usePagination } from '../hooks/usePagination';
import TablePager from '../components/TablePager';
import ResponsiveFilters from '../components/ResponsiveFilters';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';

const blankPlanForm = () => ({
  agencyId: '', employeeId: '', date: todayStr(), note: '',
  actionType: '', customerType: '', requestDetails: '', priority: 'medium',
  isRecurring: false, recurringFreq: 'monthly', recurringUntil: '', recurringEveryDays: '7',
  activityKind: '', startTime: '', participantIds: [] as string[], closerId: '',
  customerLeadId: '', customerName: '', customerKind: '',
  attachments: [] as VisitPhoto[],
});

// Purposes the user typed themselves — kept per browser and offered again next time
const CUSTOM_PURPOSE_KEY = 'ac.customPurposes';
const loadCustomPurposes = (): string[] => { try { return JSON.parse(localStorage.getItem(CUSTOM_PURPOSE_KEY) || '[]'); } catch { return []; } };
const saveCustomPurpose = (v: string) => {
  const t = v.trim(); if (!t) return;
  const all = loadCustomPurposes(); if (all.includes(t)) return;
  try { localStorage.setItem(CUSTOM_PURPOSE_KEY, JSON.stringify([t, ...all].slice(0, 50))); } catch { /* ignore */ }
};
// Customer kinds -> Type of Customer + the lead's type
const CUSTOMER_KINDS = [
  { value: 'new', label: 'New customer', customerType: 'Online Customer', primaryType: 'prospect' },
  { value: 'old', label: 'Old customer', customerType: 'Old Customer', primaryType: 'customer' },
  { value: 'potential', label: 'Potential customer (came to see us, not bought yet)', customerType: 'Walk-in Customer', primaryType: 'lead' },
];

interface Opt { id: string; code: string; name: string; position?: string | null; userId?: string | null; }

interface Plan {
  id: string;
  planDate: string;
  status: string;
  actionType?: string | null;
  customerType?: string | null;
  requestDetails?: string | null;
  priority?: string;
  callConfirmResult?: string | null;
  callConfirmAt?: string | null;
  agency: { id: string; code: string; name: string; phone?: string | null };
  employee: { id: string; name: string; code: string; user?: { photoUrl?: string | null } | null };
  checkin?: { withinRadius: boolean; distanceMeters: number } | null;
  report?: { id: string; summary?: string | null } | null;
}

interface Suggestion {
  id: string; code: string; name: string; zone?: string | null; tier?: string;
  distanceMeters: number | null; phone?: string | null;
}

const todayStr = () => new Date().toISOString().slice(0, 10);
// default filter = today + the past 2 days (today − 2 days → today) to keep the initial pull small / avoid lag
const defaultFromStr = () => new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);

export default function PlansPage() {
  const [cardFor, setCardFor] = useState<string | null>(null);
  const { t } = useT();
  const { user } = useAuth();
  const isManager = user?.activeRole !== 'sales';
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
  const [dateFrom, setDateFrom] = useState(defaultFromStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [filterEmployee, setFilterEmployee] = useState('');
  const [filterAction, setFilterAction] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [searchText, setSearchText] = useState('');

  // ค้นหาหลายคำ (ทุกคำต้องเจอ) ครอบคลุม agency/เซลล์/note/action/status
  const sWords = searchText.toLowerCase().split(/\s+/).filter(Boolean);
  const filteredPlans = plans.filter((p) => {
    if (!sWords.length) return true;
    const hay = [p.agency?.name, p.agency?.code, p.agency?.phone, p.employee?.name, p.employee?.code, (p as { note?: string }).note, (p as { actionType?: string }).actionType, (p as { status?: string }).status].filter(Boolean).join(' ').toLowerCase();
    return sWords.every((w) => hay.includes(w));
  });
  const pg = usePagination(filteredPlans, 'plans');
  const hasListFilters = !!(sWords.length || filterEmployee || filterAction || filterStatus);

  // ─── Create form ─────────────────────────────────────────────────────────────
  const [openAdd, setOpenAdd] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [dash, setDash] = useState<{ todayVisits: number; completedToday: number; todayFollowUp: number; overdueFollowUp: number; tomorrowFollowUp: number } | null>(null);
  useEffect(() => { api.get('/automation/dashboard').then((r) => setDash(r.data)).catch(() => {}); }, []);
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
  const [attachBusy, setAttachBusy] = useState(false);
  // manager ↔ seller thread per plan (one shared mechanism with the help-request flow)
  const [threads, setThreads] = useState<Record<string, { id: string; state: 'pending' | 'answered' }>>({});
  const [msgPlan, setMsgPlan] = useState<Plan | null>(null);
  const [msgText, setMsgText] = useState('');
  const [msgTags, setMsgTags] = useState<string[]>([]);
  const [msgBusy, setMsgBusy] = useState(false);
  const loadThreads = (list: Plan[]) => {
    if (!list.length) { setThreads({}); return; }
    api.get('/help-requests/plan-threads', { params: { planIds: list.slice(0, 300).map((x) => x.id).join(',') } })
      .then((r) => setThreads(r.data ?? {})).catch(() => {});
  };
  const sendMsg = async () => {
    if (!msgPlan || !msgText.trim()) return;
    setMsgBusy(true);
    try {
      await api.post('/help-requests/plan-message', { planId: msgPlan.id, message: msgText.trim(), mentionedUserIds: msgTags.map((id) => employees.find((e) => e.id === id)?.userId).filter(Boolean) });
      toast.success('Message sent — the seller is notified and must answer');
      setMsgPlan(null); setMsgTags([]); loadThreads(plans);
    } catch (e) { toast.error(errMsg(e) || 'Could not send'); } finally { setMsgBusy(false); }
  };
  const [customPurposes, setCustomPurposes] = useState<string[]>(loadCustomPurposes);
  // customer search (own leads) + quick-add
  interface CustomerOpt { id: string; name: string; phone?: string | null; agencyId?: string | null }
  const [custOptions, setCustOptions] = useState<CustomerOpt[]>([]);
  const [custLoading, setCustLoading] = useState(false);
  const custTimer = useRef<number | undefined>(undefined);
  const searchCustomers = (q: string) => {
    window.clearTimeout(custTimer.current);
    if (q.trim().length < 2) { setCustOptions([]); return; }
    custTimer.current = window.setTimeout(async () => {
      setCustLoading(true);
      try {
        const r = await api.get('/customer-leads', { params: { search: q.trim(), limit: 20, pageSize: 20 } });
        const rows = Array.isArray(r.data) ? r.data : (r.data?.items ?? r.data?.rows ?? []);
        setCustOptions(rows.map((c: any) => ({ id: c.id, name: c.name, phone: c.phone ?? c.mobile, agencyId: c.agencyId })));
      } catch { setCustOptions([]); } finally { setCustLoading(false); }
    }, 250);
  };
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [newCust, setNewCust] = useState({ name: '', phone: '', kind: 'new' });
  const [newCustBusy, setNewCustBusy] = useState(false);
  const saveNewCustomer = async () => {
    if (!newCust.name.trim()) return;
    setNewCustBusy(true);
    try {
      const kind = CUSTOMER_KINDS.find((k) => k.value === newCust.kind)!;
      const r = await api.post('/customer-leads', {
        name: newCust.name.trim(), phone: newCust.phone.trim() || undefined, primaryType: kind.primaryType,
        ownerIds: form.employeeId ? [form.employeeId] : [], agencyId: form.agencyId || undefined, source: 'Action Plan',
      });
      const c = r.data;
      setCustOptions((o) => [{ id: c.id, name: c.name, phone: c.phone, agencyId: c.agencyId }, ...o]);
      setForm((f) => ({ ...f, customerLeadId: c.id, customerName: c.name, customerKind: kind.value, customerType: kind.customerType }));
      setNewCustOpen(false); setNewCust({ name: '', phone: '', kind: 'new' });
    } catch (e) { setError(errMsg(e) || 'Could not add the customer'); } finally { setNewCustBusy(false); }
  };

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
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

  const bulkFilteredAgencies = agencies.filter((a) => {
    if (!bulkAgencySearch) return true;
    const q = bulkAgencySearch.toLowerCase();
    return a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);
  });

  const doBulkCreate = async () => {
    if (!bulkForm.employeeId) { setBulkMsg('Choose the seller for these plans'); return; }
    if (!bulkForm.date) { setBulkMsg('Choose the plan date'); return; }
    if (!bulkSelected.length) { setBulkMsg('Select at least one agency'); return; }
    setBulkLoading(true); setBulkMsg('');
    try {
      const { employeeId, date, actionType, priority, note } = bulkForm;
      const { data } = await api.post('/visits/plans/bulk', {
        agencyIds: bulkSelected, employeeId, planDate: date, actionType, priority, note,
      });
      setBulkMsg(`Created ${data.created} plans successfully`);
      setBulkSelected([]);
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
    if (filterEmployee) params.employeeId = filterEmployee;
    if (filterAction) params.actionType = filterAction;
    if (filterStatus) params.status = filterStatus;
    api.get('/visits/plans', { params })
      .then((r) => { setPlans(r.data); loadThreads(r.data); })
      .catch((e) => setLoadError(errMsg(e)))
      .finally(() => setLoading(false));
  };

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
    if (isManager) api.get('/employees').then((r) => setEmployees(r.data)).catch(() => {});
  }, [isManager]);

  useEffect(() => { loadPlans(); }, [dateFrom, dateTo, filterEmployee, filterAction, filterStatus]);
  // real-time: refetch เมื่อแผน/การเยี่ยมเปลี่ยนจากเครื่องอื่น
  useRealtime(['plans', 'visits', 'matrix'], loadPlans);

  const create = async () => {
    setError('');
    if (!form.agencyId) { setError('Choose the agency to visit'); return; }
    if (!form.employeeId) { setError('Choose the seller for this plan'); return; }
    if (!form.date) { setError('Choose the plan date'); return; }
    if (form.isRecurring && !form.recurringUntil) { setError(t('pl.recurringUntilRequired') || 'Please select recurring until date'); return; }

    setCreateLoading(true);
    try {
      const { data: created } = await api.post('/visits/plans', {
        agencyId: form.agencyId,
        employeeId: form.employeeId,
        planDate: form.date,
        note: form.note || undefined,
        actionType: form.actionType || undefined,
        customerType: form.customerType || undefined,
        requestDetails: form.requestDetails || undefined,
        priority: form.priority,
        isRecurring: form.isRecurring,
        recurringFreq: form.isRecurring ? form.recurringFreq : undefined,
        recurringUntil: form.isRecurring ? form.recurringUntil : undefined,
        recurrenceIntervalDays: form.isRecurring && form.recurringFreq === 'custom' ? Number(form.recurringEveryDays) || 7 : undefined,
        activityKind: form.activityKind || undefined,
        startTime: form.startTime || undefined,
        participantEmployeeIds: form.participantIds.length ? form.participantIds : undefined,
        closerEmployeeId: form.closerId || undefined,
        customerLeadId: form.customerLeadId || undefined,
        customerName: form.customerName || undefined,
        attachments: form.attachments.length ? form.attachments : undefined,
      });
      saveCustomPurpose(form.actionType);
      setCustomPurposes(loadCustomPurposes());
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
    if (filterEmployee) p.set('employeeId', filterEmployee);
    if (filterStatus) p.set('status', filterStatus);
    if (searchText.trim()) p.set('search', searchText.trim());
    const r = await api.get<{ from: string; to: string; rows: any[] }>(`/appointments/report-export?${p}`);
    return r.data.rows ?? [];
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
    setApplyingId(agencyId);
    try {
      await api.post('/visits/plans', {
        agencyId,
        employeeId: suggestFor.employee.id,
        planDate: suggestPlanDate,
        note: `${t('pl2.replaceNotePrefix')} ${suggestFor.agency.code} ${t('pl2.replaceNoteSuffix')}`,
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
        <Stack direction="row" spacing={1}>
          <Tooltip title={t('pl.exportCsv')}>
            <Button size="small" variant="outlined" startIcon={<Download />} onClick={exportCsv}>
              CSV
            </Button>
          </Tooltip>
          <Tooltip title="Export PDF (Management Activity Report)">
            <Button size="small" variant="outlined" startIcon={<Download />} onClick={exportPdfReport}>
              PDF
            </Button>
          </Tooltip>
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

      {/* ─── Activity Dashboard (WF14) ─── */}
      {dash && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2,1fr)', sm: 'repeat(5,1fr)' }, gap: 1, mb: 2 }}>
          {([
            ['Today\'s Visits', dash.todayVisits, 'primary.main'],
            ['Completed', dash.completedToday, 'success.main'],
            ['Follow-up Today', dash.todayFollowUp, 'info.main'],
            ['Overdue Follow-up', dash.overdueFollowUp, dash.overdueFollowUp ? 'error.main' : 'text.primary'],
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
          activeCount={[searchText.trim(), filterEmployee, filterAction, filterStatus].filter(Boolean).length}
          onClear={() => { setSearchText(''); setFilterEmployee(''); setFilterAction(''); setFilterStatus(''); }}
        >
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap">
          <TextField size="small" placeholder="Search (multiple words) — agency/seller/note/status" value={searchText}
            onChange={(e) => setSearchText(e.target.value)} sx={{ minWidth: 280, flexGrow: 1 }} />
          <TextField size="small" type="date" label={t('pl.dateFrom')} value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('pl.dateTo')} value={dateTo}
            onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          {isManager && (
            <Box sx={{ minWidth: 220 }}>
              <PersonSelect label={t('c.seller')} allLabel={t('pl.allSellers')} options={employees as Person[]} value={filterEmployee} onChange={setFilterEmployee} />
            </Box>
          )}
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
              {['pending','confirmed','done','rescheduled','cancelled'].map((s) => (
                <MenuItem key={s} value={s}>{s}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>
        </ResponsiveFilters>
      </Paper>

      {/* ─── Plan list ─── */}
      {loading && plans.length > 0 && <LinearProgress sx={{ mb: 1 }} />}
      {loadError && <LoadError what="visit plans" error={loadError} onRetry={loadPlans} />}
      <Paper ref={tableRef} id="plans-table" sx={{ overflowX: 'auto' }}>
        {isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {loading && plans.length === 0 && <ListSkeleton />}
            {filteredPlans.length === 0 && !loading && !loadError && (
              hasListFilters
                ? <EmptyState title="No matching plans" message="Try clearing the search, seller, purpose or status filters." />
                : <EmptyState title={t('pl2.noPlanToday')} message="Try a wider date range, or add a visit plan." onCreate={() => { setOpenAdd(true); setError(''); }} createLabel={t('pl2.add')} />
            )}
            {pg.pageRows.map((p) => (
              <Paper key={p.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2" fontWeight={700}
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    <span title={p.agency.code}>{agencyDisplayName(p.agency.name)}</span>
                  </Typography>
                  <Tooltip title="Open agency card">
                    <IconButton size="small" aria-label="Open agency card" onClick={() => setCardFor(p.agency.id)} sx={{ p: 0.2 }}>
                      <InfoOutlinedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                  <Chip size="small" label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} />
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">{t('pl2.date')}: {formatDate(p.planDate)}</Typography>
                  {p.agency.phone && (
                    <Typography variant="caption" color="text.secondary">{t('pl.phone')}: {p.agency.phone}</Typography>
                  )}
                  {isManager && (
                    <Typography variant="caption" color="text.secondary">{t('c.seller')}: {p.employee.name}</Typography>
                  )}
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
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
                    {p.report && <Chip size="small" label="✓" color="success" />}
                  </Stack>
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
              <TableCell>Agency</TableCell>
              <TableCell>{t('pl.phone')}</TableCell>
              {isManager && <TableCell>{t('c.seller')}</TableCell>}
              <TableCell>Purpose</TableCell>
              <TableCell>Customer Type</TableCell>
              <TableCell>{t('pl.priority')}</TableCell>
              <TableCell>{t('pl.requestDetails')}</TableCell>
              <TableCell>{t('c.status')}</TableCell>
              <TableCell>Call</TableCell>
              <TableCell>Check-in</TableCell>
              <TableCell>Report</TableCell>
              <TableCell>Message</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && plans.length === 0 && <TableSkeleton cols={isManager ? 14 : 13} />}
            {filteredPlans.length === 0 && !loading && !loadError && (
              <TableRow>
                <TableCell colSpan={isManager ? 13 : 12}>
                  {hasListFilters
                    ? <EmptyState title="No matching plans" message="Try clearing the search, seller, purpose or status filters." />
                    : <EmptyState title={t('pl2.noPlanToday')} message="Try a wider date range, or add a visit plan." onCreate={() => { setOpenAdd(true); setError(''); }} createLabel={t('pl2.add')} />}
                </TableCell>
              </TableRow>
            )}
            {pg.pageRows.map((p) => (
              <TableRow key={p.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(p.planDate)}</TableCell>
                <TableCell>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2"
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    <span title={p.agency.code}>{agencyDisplayName(p.agency.name)}</span>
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
                {isManager && <TableCell>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Avatar src={p.employee.user?.photoUrl || undefined} alt={p.employee.name} sx={{ width: 40, height: 40 }}>{p.employee.name.slice(0, 1)}</Avatar>
                    <Typography variant="body2">{p.employee.name}</Typography>
                  </Stack>
                </TableCell>}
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
                  <Chip size="small" label={statusLabel(p.status)} color={statusColor(p.status, 'plan')} />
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
                <TableCell>
                  {p.report ? (
                    <Tooltip title={p.report.summary ?? ''}>
                      <Chip size="small" label="✓" color="success" />
                    </Tooltip>
                  ) : '—'}
                </TableCell>
                <TableCell>
                  <Tooltip title={threads[p.id] ? (threads[p.id].state === 'pending' ? 'Waiting for the seller to answer' : 'Answered') : (isManager ? 'Send a message / task to the seller' : 'No message')}>
                    <span>
                      <IconButton size="small" aria-label="Plan message" disabled={!isManager && !threads[p.id]}
                        onClick={() => { setMsgPlan(p); setMsgText(''); }}>
                        <Badge variant="dot" invisible={!threads[p.id]} color={threads[p.id]?.state === 'pending' ? 'warning' : 'success'}>
                          <ChatBubbleOutlineIcon fontSize="small" />
                        </Badge>
                      </IconButton>
                    </span>
                  </Tooltip>
                  {threads[p.id] && <Chip size="small" sx={{ ml: 0.5 }} label={threads[p.id].state === 'pending' ? 'Pending' : 'Answered'} color={threads[p.id].state === 'pending' ? 'warning' : 'success'} variant="outlined" />}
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

      {/* ─── Bulk Create Dialog ─── */}
      <Dialog open={bulkOpen} onClose={() => { setBulkOpen(false); setBulkMsg(''); setBulkSelected([]); }} maxWidth="md" fullWidth>
        <DialogTitle>Add Plans for Multiple Agencies</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            {bulkMsg && <Alert severity={bulkMsg.includes('successfully') ? 'success' : 'error'}>{bulkMsg}</Alert>}
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
              <FormControl size="small" required sx={{ flex: 1, minWidth: 180 }}>
                <InputLabel>{t('c.seller')}</InputLabel>
                <Select label={t('c.seller')} value={bulkForm.employeeId} onChange={(e) => setBulkForm({ ...bulkForm, employeeId: e.target.value })}>
                  {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.code} {e.name}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" type="date" label="Date" required value={bulkForm.date}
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
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setBulkOpen(false); setBulkMsg(''); setBulkSelected([]); }}>Close</Button>
          <Button variant="contained" onClick={doBulkCreate} disabled={bulkLoading || !bulkSelected.length}>
            {bulkLoading ? <CircularProgress size={18} /> : `Create ${bulkSelected.length} Plans`}
          </Button>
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
                  <Button color="inherit" size="small" onClick={() => { if (planDraft.saved) { const d = planDraft.saved; const ag = agencies.find((a) => a.id === d.agencyId); setForm({ ...blankPlanForm(), ...d }); setAgencySearch(ag ? agencyDisplayName(ag.name) : ''); } setPlanDraftHandled(true); }}>Restore</Button>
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
                getOptionLabel={(option) => agencyDisplayName(option.name)}
                filterOptions={(opts, { inputValue }) => { const q = inputValue.trim().toLowerCase(); return q ? opts.filter((o) => `${o.code} ${o.name}`.toLowerCase().includes(q)) : opts; }}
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
            <PersonSelect required label={t('c.seller')} options={employees as Person[]} value={form.employeeId}
              onChange={(id) => setForm({ ...form, employeeId: id })} />
            <PeopleMultiSelect label="Other sales / participants" options={(employees as Person[]).filter((e) => e.id !== form.employeeId)}
              value={form.participantIds} onChange={(ids) => setForm({ ...form, participantIds: ids })} />
            <PersonSelect label="Closer" options={employees as Person[]} value={form.closerId}
              onChange={(id) => setForm({ ...form, closerId: id })} />
            <TextField select label="Type of activity" value={form.activityKind}
              onChange={(e) => setForm({ ...form, activityKind: e.target.value })} size="small" fullWidth>
              <MenuItem value=""><em>— Visit Agency (default) —</em></MenuItem>
              {ACTIVITY_KIND_LIST.map((k) => <MenuItem key={k.key} value={k.key}>{k.label}</MenuItem>)}
            </TextField>
            {/* Existing customer: find (own leads) or add a new one — the plan is attached to that customer */}
            <Autocomplete size="small" fullWidth options={custOptions} loading={custLoading}
              filterOptions={(o) => o}
              getOptionLabel={(o) => `${o.name}${o.phone ? ` · ${o.phone}` : ''}`}
              value={custOptions.find((c) => c.id === form.customerLeadId) ?? (form.customerLeadId ? { id: form.customerLeadId, name: form.customerName } as CustomerOpt : null)}
              onInputChange={(_e, v, reason) => { if (reason === 'input') searchCustomers(v); }}
              onChange={(_e, v) => {
                setForm({ ...form, customerLeadId: v?.id ?? '', customerName: v?.name ?? '', agencyId: form.agencyId || v?.agencyId || '' });
              }}
              renderInput={(params) => <TextField {...params} label="Customer (find existing)" placeholder="Type a customer name or phone…" />} />
            <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setNewCustOpen(true)}>+ Add new customer</Button>
            <Stack direction="row" spacing={2}>
              <TextField type="date" required label={t('pl2.date')} value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              <TextField type="time" label="Time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              <TextField select label={t('pl.priority')} value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })} size="small" fullWidth>
                {PRIORITIES.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
            <Autocomplete freeSolo size="small" fullWidth
              options={[...customPurposes, ...ACTION_TYPES.map((a) => a.value)]}
              value={form.actionType} inputValue={form.actionType}
              onInputChange={(_e, v) => setForm((f) => ({ ...f, actionType: v }))}
              renderInput={(params) => <TextField {...params} label="Purpose of Visit" placeholder="Search, or type your own purpose…" helperText="A purpose you type is saved for next time" />} />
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
            <Box>
              <Button component="label" size="small" variant="outlined" disabled={attachBusy || form.attachments.length >= 10}>
                {attachBusy ? 'Uploading…' : 'Attach photos / files'}
                <input hidden type="file" multiple accept="image/*,.pdf" onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []).slice(0, 10 - form.attachments.length); e.target.value = '';
                  if (!files.length) return;
                  setAttachBusy(true);
                  try {
                    const added: VisitPhoto[] = [];
                    for (const f of files) added.push(await visitsApi.uploadPhoto(f));
                    setForm((fm) => ({ ...fm, attachments: [...fm.attachments, ...added] }));
                  } catch (err) { setError(errMsg(err) || 'Upload failed'); } finally { setAttachBusy(false); }
                }} />
              </Button>
              <Stack direction="row" gap={0.5} flexWrap="wrap" mt={0.5}>
                {form.attachments.map((a, i) => <Chip key={i} size="small" label={a.name ?? `File ${i + 1}`}
                  onDelete={() => setForm((fm) => ({ ...fm, attachments: fm.attachments.filter((_, j) => j !== i) }))} />)}
              </Stack>
            </Box>

            <Divider />
            <FormControlLabel
              control={<Switch checked={form.isRecurring} onChange={(e) => setForm({ ...form, isRecurring: e.target.checked })} />}
              label={t('pl.recurring')}
            />
            {form.isRecurring && (
              <Stack direction="row" spacing={2}>
                <TextField select label={t('pl.recurringFreq')} value={form.recurringFreq}
                  onChange={(e) => setForm({ ...form, recurringFreq: e.target.value })} size="small" fullWidth>
                  <MenuItem value="daily">Daily</MenuItem>
                  <MenuItem value="weekly">{t('pl.recurringWeekly')}</MenuItem>
                  <MenuItem value="monthly">{t('pl.recurringMonthly')}</MenuItem>
                  <MenuItem value="custom">Custom (every N days)</MenuItem>
                </TextField>
                {form.recurringFreq === 'custom' && (
                  <TextField type="number" label="Every N days" value={form.recurringEveryDays} size="small" fullWidth
                    onChange={(e) => setForm({ ...form, recurringEveryDays: e.target.value })} inputProps={{ min: 1, max: 365 }} />
                )}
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
      <Dialog open={!!msgPlan} onClose={() => setMsgPlan(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Plan message — {agencyDisplayName(msgPlan?.agency.name)}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <Typography variant="body2" color="text.secondary">
              To: {msgPlan?.employee.name}. The seller gets a ringing notification and a task that stays pending until they answer; they are reminded every hour.
            </Typography>
            {msgPlan && threads[msgPlan.id] && (
              <Alert severity={threads[msgPlan.id].state === 'pending' ? 'warning' : 'success'}
                action={<Button color="inherit" size="small" component={Link} to={`/help-requests?id=${threads[msgPlan.id].id}`}>Open thread</Button>}>
                {threads[msgPlan.id].state === 'pending' ? 'Waiting for the seller to answer.' : 'The seller has answered.'}
              </Alert>
            )}
            {isManager && (<>
              <TextField label="Message" multiline minRows={3} value={msgText} onChange={(e) => setMsgText(e.target.value)} fullWidth />
              <PeopleMultiSelect label="@ Tag people" options={employees as Person[]} value={msgTags} onChange={setMsgTags} />
            </>)}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMsgPlan(null)}>Close</Button>
          {isManager && <Button variant="contained" disabled={msgBusy || !msgText.trim()} onClick={sendMsg}>Send to seller</Button>}
        </DialogActions>
      </Dialog>

      <Dialog open={newCustOpen} onClose={() => setNewCustOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Add new customer</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <TextField label="Name" required size="small" value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} />
            <TextField label="Phone" size="small" value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} />
            <TextField select label="Customer kind" size="small" value={newCust.kind} onChange={(e) => setNewCust({ ...newCust, kind: e.target.value })}>
              {CUSTOMER_KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{k.label}</MenuItem>)}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNewCustOpen(false)}>Cancel</Button>
          <Button variant="contained" disabled={newCustBusy || !newCust.name.trim()} onClick={saveNewCustomer}>Save customer</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!callFor} onClose={() => setCallFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          <Phone sx={{ mr: 1, verticalAlign: 'middle' }} fontSize="small" />
          {t('pl2.callDialogTitle')} — {agencyDisplayName(callFor?.agency.name)}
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
          {t('pl2.replaceDialogTitle')} — {agencyDisplayName(suggestFor?.agency.name)}
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" mb={1}>
            {t('pl2.replaceDialogDesc1')} {suggestFor?.employee.name} {t('pl2.replaceDialogDesc2')} {formatDate(suggestPlanDate || suggestFor?.planDate)}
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
                onClick={() => { window.location.href = `/visits/${p.planId}`; }}>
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
