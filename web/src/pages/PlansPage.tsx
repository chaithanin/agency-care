import { useEffect, useRef, useState } from 'react';
import { toast } from '../components/toast';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControl, FormControlLabel, InputLabel, LinearProgress,
  MenuItem, Paper, Select, Stack, Switch, Table, TableBody, TableCell, TableHead,
  TableRow, TextField, Tooltip, Typography, Autocomplete, IconButton, useMediaQuery,
} from '@mui/material';
import { Download, Phone, SwapHoriz, DeleteOutline } from '@mui/icons-material';
import AddIcon from '@mui/icons-material/Add';
import PrintIcon from '@mui/icons-material/Print';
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
import { openPlanReport, thaiMonthLabel } from '../utils/planReport';
import { ddmmyy } from '../utils/exportName';

interface Opt { id: string; code: string; name: string; }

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
  employee: { id: string; name: string; code: string };
  checkin?: { withinRadius: boolean; distanceMeters: number } | null;
  report?: { id: string; summary?: string | null } | null;
}

interface Suggestion {
  id: string; code: string; name: string; zone?: string | null; tier?: string;
  distanceMeters: number | null; phone?: string | null;
}

const todayStr = () => new Date().toISOString().slice(0, 10);
// default filter = ทั้งเดือนปัจจุบัน (กันปัญหา "แอด plan วันอื่นแล้วไม่เห็น" เพราะ default วันนี้วันเดียว)
const monthStartStr = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10); };
const monthEndStr = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10); };

const statusColor: Record<string, 'default' | 'success' | 'warning' | 'error' | 'info' | 'primary'> = {
  pending: 'warning',
  waiting_confirmation: 'info',
  confirmed: 'primary',
  rescheduled: 'default',
  on_route: 'primary',
  done: 'success',
  postponed: 'default',
  cancelled: 'error',
};

const priorityColor: Record<string, 'error' | 'warning' | 'default'> = {
  high: 'error',
  medium: 'warning',
  low: 'default',
};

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

  // ─── Filters ─────────────────────────────────────────────────────────────────
  const [dateFrom, setDateFrom] = useState(monthStartStr());
  const [dateTo, setDateTo] = useState(monthEndStr());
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

  // ─── Create form ─────────────────────────────────────────────────────────────
  const [openAdd, setOpenAdd] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [dash, setDash] = useState<{ todayVisits: number; completedToday: number; todayFollowUp: number; overdueFollowUp: number; tomorrowFollowUp: number } | null>(null);
  useEffect(() => { api.get('/automation/dashboard').then((r) => setDash(r.data)).catch(() => {}); }, []);
  const [form, setForm] = useState({
    agencyId: '', employeeId: '', date: todayStr(), note: '',
    actionType: '', customerType: '', requestDetails: '', priority: 'medium',
    isRecurring: false, recurringFreq: 'monthly', recurringUntil: '',
  });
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
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');

  const bulkFilteredAgencies = agencies.filter((a) => {
    if (!bulkAgencySearch) return true;
    const q = bulkAgencySearch.toLowerCase();
    return a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);
  });

  const doBulkCreate = async () => {
    if (!bulkSelected.length || !bulkForm.employeeId || !bulkForm.date) {
      setBulkMsg('Please select Agency, sales, and date'); return;
    }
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
    setLoading(true);
    const params: Record<string, string> = { from: dateFrom, to: dateTo };
    if (filterEmployee) params.employeeId = filterEmployee;
    if (filterAction) params.actionType = filterAction;
    if (filterStatus) params.status = filterStatus;
    api.get('/visits/plans', { params })
      .then((r) => setPlans(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  const deletePlanRow = async (p: Plan) => {
    if (!window.confirm(`Delete plan "${p.agency?.name ?? ''}" by ${p.employee?.name ?? ''}?\nPermanent delete (incl. this plan's check-in/report)`)) return;
    try { await api.delete(`/visits/plans/${p.id}`); loadPlans(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  useEffect(() => {
    api.get('/agencies').then((r) => setAgencies(r.data));
    if (isManager) api.get('/employees').then((r) => setEmployees(r.data));
  }, [isManager]);

  useEffect(() => { loadPlans(); }, [dateFrom, dateTo, filterEmployee, filterAction, filterStatus]);
  // real-time: refetch เมื่อแผน/การเยี่ยมเปลี่ยนจากเครื่องอื่น
  useRealtime(['plans', 'visits', 'matrix'], loadPlans);

  const create = async () => {
    setError('');
    if (!form.agencyId || !form.employeeId) { setError(t('pl2.selectAgencyAndSeller') || 'Please select Agency and Seller'); return; }
    if (!form.date) { setError('Please select a date'); return; }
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
      });
      setOpenAdd(false);
      setForm({ agencyId: '', employeeId: '', date: todayStr(), note: '', actionType: '', customerType: '', requestDetails: '', priority: 'medium', isRecurring: false, recurringFreq: 'monthly', recurringUntil: '' });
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

  // ─── Export CSV ──────────────────────────────────────────────────────────
  const exportCsv = () => {
    const headers = ['Date', 'Agency Code', 'Agency', 'Phone', 'Seller', 'Type', 'Priority', 'Details', 'Status', 'Call Result', 'Check-in', 'Report'];
    const rows = plans.map((p) => [
      p.planDate?.slice(0, 10),
      p.agency.code,
      p.agency.name,
      p.agency.phone ?? '',
      p.employee.name,
      ACTION_TYPES.find((a) => a.value === p.actionType)?.label ?? p.actionType ?? '',
      p.priority ?? 'medium',
      (p.requestDetails ?? '').replace(/,/g, ' '),
      p.status,
      p.callConfirmResult ?? '',
      p.checkin ? `${p.checkin.distanceMeters}m` : '',
      p.report ? 'Yes' : '',
    ]);
    const csv = [headers, ...rows].map((r) => r.join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `plans-${dateFrom}-to-${dateTo}-${ddmmyy()}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  // ─── Export PDF (รูปแบบReport — ไม่ใช่ภาพแคปหน้าจอ) ─────────────────────────
  const exportPdfReport = () => {
    if (plans.length === 0) return;
    const empName = filterEmployee
      ? employees.find((e) => e.id === filterEmployee)?.name ?? 'Sales'
      : 'All';
    const fmt = (d: string) => {
      const dt = new Date(d);
      return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear() + 543}`;
    };
    const subtitle = `Date: <strong>${fmt(dateFrom)}${dateTo !== dateFrom ? ` – ${fmt(dateTo)}` : ''}</strong> &nbsp;|&nbsp; Sales: <strong>${empName}</strong>`;
    const ok = openPlanReport(plans, {
      subtitle,
      groupByEmployee: !filterEmployee,
    });
    if (!ok) toast.warning('Please allow popups to open the PDF report');
  };

  // ─── Print Dialog ────────────────────────────────────────────────────────
  const [printOpen, setPrintOpen] = useState(false);
  const now = new Date();
  const [printYear, setPrintYear] = useState(now.getFullYear());
  const [printMonth, setPrintMonth] = useState(now.getMonth() + 1);
  const [printEmployee, setPrintEmployee] = useState('');   // '' = all
  const [printLoading, setPrintLoading] = useState(false);

  const handlePrint = () => setPrintOpen(true);

  const executePrint = async () => {
    setPrintLoading(true);
    try {
      const from = `${printYear}-${String(printMonth).padStart(2, '0')}-01`;
      const lastDay = new Date(printYear, printMonth, 0).getDate();
      const to = `${printYear}-${String(printMonth).padStart(2, '0')}-${lastDay}`;
      const params: Record<string, string> = { from, to };
      if (printEmployee) params.employeeId = printEmployee;

      const { data: rows } = await api.get<Plan[]>('/visits/plans', { params });

      const monthLabel = thaiMonthLabel(printYear, printMonth);
      const empName = printEmployee
        ? employees.find((e) => e.id === printEmployee)?.name ?? 'Sales'
        : 'All';

      const ok = openPlanReport(rows, {
        subtitle: `Month: <strong>${monthLabel}</strong> &nbsp;|&nbsp; Sales: <strong>${empName}</strong>`,
        groupByEmployee: !printEmployee,
      });
      if (!ok) toast.warning('Please allow popups to open the PDF report');
    } finally {
      setPrintLoading(false);
      setPrintOpen(false);
    }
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
    } catch { /* ignore */ } finally { setSuggestLoading(false); }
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
    } catch { /* ignore */ } finally { setApplyingId(null); }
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
          <Tooltip title="Export PDF (report format)">
            <span>
              <Button
                size="small"
                variant="outlined"
                startIcon={<Download />}
                onClick={exportPdfReport}
                disabled={plans.length === 0}
              >
                PDF
              </Button>
            </span>
          </Tooltip>
          <Tooltip title={t('pl.print')}>
            <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={handlePrint}>
              {t('pl.print')}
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
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} flexWrap="wrap">
          <TextField size="small" placeholder="Search (multiple words) — agency/seller/note/status" value={searchText}
            onChange={(e) => setSearchText(e.target.value)} sx={{ minWidth: 280, flexGrow: 1 }} />
          <TextField size="small" type="date" label={t('pl.dateFrom')} value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label={t('pl.dateTo')} value={dateTo}
            onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          {isManager && (
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel>{t('c.seller')}</InputLabel>
              <Select value={filterEmployee} label={t('c.seller')} onChange={(e) => setFilterEmployee(e.target.value)}>
                <MenuItem value="">{t('pl.allSellers')}</MenuItem>
                {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>)}
              </Select>
            </FormControl>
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
      </Paper>

      {/* ─── Plan list ─── */}
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      <Paper ref={tableRef} id="plans-table" sx={{ overflowX: 'auto' }}>
        {isMobile ? (
          <Stack spacing={1} sx={{ p: 1 }}>
            {filteredPlans.length === 0 && !loading && (
              <Typography align="center" color="text.secondary" sx={{ py: 3 }}>{t('pl2.noPlanToday')}</Typography>
            )}
            {filteredPlans.map((p) => (
              <Paper key={p.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2" fontWeight={700}
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    {p.agency.code} — {p.agency.name}
                  </Typography>
                  <Tooltip title="Open agency card">
                    <IconButton size="small" onClick={() => setCardFor(p.agency.id)} sx={{ p: 0.2 }}>
                      <InfoOutlinedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                  <Chip size="small" label={p.status} color={statusColor[p.status] ?? 'default'} />
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">{t('pl2.date')}: {p.planDate?.slice(0, 10)}</Typography>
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
                        color={priorityColor[p.priority] ?? 'default'} />
                    )}
                    {p.callConfirmResult && (
                      <Chip size="small" variant="outlined"
                        label={CALL_RESULTS.find((r) => r.value === p.callConfirmResult)?.label ?? p.callConfirmResult}
                        color={p.callConfirmResult === 'confirmed' ? 'success' : p.callConfirmResult === 'cancelled' ? 'error' : 'default'} />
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
                    <IconButton size="small" color="error" onClick={() => deletePlanRow(p)}>
                      <DeleteOutline fontSize="small" />
                    </IconButton>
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
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredPlans.length === 0 && !loading && (
              <TableRow>
                <TableCell colSpan={isManager ? 13 : 12} align="center" sx={{ color: 'text.secondary', py: 3 }}>
                  {t('pl2.noPlanToday')}
                </TableCell>
              </TableRow>
            )}
            {filteredPlans.map((p) => (
              <TableRow key={p.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{p.planDate?.slice(0, 10)}</TableCell>
                <TableCell>
                  <Typography component={Link} to={`/visits/${p.id}`} variant="body2"
                    sx={{ textDecoration: 'none', color: 'inherit', '&:hover': { textDecoration: 'underline' } }}>
                    {p.agency.code} — {p.agency.name}
                  </Typography>
                  <Tooltip title="Open agency card">
                    <IconButton size="small" onClick={() => setCardFor(p.agency.id)} sx={{ p: 0.2 }}>
                      <InfoOutlinedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                  </Tooltip>
                </TableCell>
                <TableCell>
                  {p.agency.phone ? (
                    <Typography variant="caption" color="text.secondary">{p.agency.phone}</Typography>
                  ) : <Typography variant="caption" color="text.disabled">—</Typography>}
                </TableCell>
                {isManager && <TableCell>{p.employee.name}</TableCell>}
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
                      color={priorityColor[p.priority] ?? 'default'} />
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
                  <Chip size="small" label={p.status} color={statusColor[p.status] ?? 'default'} />
                </TableCell>
                <TableCell>
                  {p.callConfirmResult ? (
                    <Chip size="small" variant="outlined"
                      label={CALL_RESULTS.find((r) => r.value === p.callConfirmResult)?.label ?? p.callConfirmResult}
                      color={p.callConfirmResult === 'confirmed' ? 'success' : p.callConfirmResult === 'cancelled' ? 'error' : 'default'}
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
                        <IconButton size="small" color="error" onClick={() => deletePlanRow(p)}>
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
              <FormControl size="small" sx={{ flex: 1, minWidth: 180 }}>
                <InputLabel>{t('c.seller')}</InputLabel>
                <Select label={t('c.seller')} value={bulkForm.employeeId} onChange={(e) => setBulkForm({ ...bulkForm, employeeId: e.target.value })}>
                  {employees.map((e) => <MenuItem key={e.id} value={e.id}>{e.code} {e.name}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField size="small" type="date" label="Date" value={bulkForm.date}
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
      <Dialog open={openAdd} onClose={() => setOpenAdd(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('pl2.add')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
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
                renderInput={(params) => <TextField {...params} label="Agency" placeholder="Search agency..." />}
              />
              <Tooltip title={form.agencyId ? 'View agency details' : 'Choose an agency first'}>
                <span>
                  <IconButton color="primary" disabled={!form.agencyId}
                    onClick={() => setInfoAgencyId(form.agencyId)}>
                    <SearchIcon />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
            <TextField select label={t('c.seller')} value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })} size="small" fullWidth>
              {employees.map((e) => (
                <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField type="date" label={t('pl2.date')} value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                InputLabelProps={{ shrink: true }} size="small" fullWidth />
              <TextField select label={t('pl.priority')} value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })} size="small" fullWidth>
                {PRIORITIES.map((p) => <MenuItem key={p.value} value={p.value}>{p.label}</MenuItem>)}
              </TextField>
            </Stack>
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
          <Button onClick={() => setOpenAdd(false)} disabled={createLoading}>{t('common.cancel')}</Button>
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

      {/* ─── Print Dialog ─── */}
      <Dialog open={printOpen} onClose={() => setPrintOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          <PrintIcon sx={{ mr: 1, verticalAlign: 'middle' }} fontSize="small" />
          Print Monthly Visit Plan
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} mt={1}>
            <Stack direction="row" spacing={2}>
              <FormControl size="small" fullWidth>
                <InputLabel>Month</InputLabel>
                <Select value={printMonth} label="Month" onChange={(e) => setPrintMonth(Number(e.target.value))}>
                  {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m, i) => (
                    <MenuItem key={i + 1} value={i + 1}>{m}</MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField
                size="small" label="Year" type="number" fullWidth
                value={printYear}
                onChange={(e) => setPrintYear(Number(e.target.value))}
                inputProps={{ min: 2017, max: 2037 }}
              />
            </Stack>
            <FormControl size="small" fullWidth>
              <InputLabel>Sales</InputLabel>
              <Select value={printEmployee} label="Sales" onChange={(e) => setPrintEmployee(e.target.value)}>
                <MenuItem value="">All (grouped by person)</MenuItem>
                {employees.map((e) => (
                  <MenuItem key={e.id} value={e.id}>{e.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <Alert severity="info" sx={{ py: 0.5, fontSize: 12 }}>
              A new window will open in A4 landscape format with a print button.
            </Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPrintOpen(false)}>{t('common.cancel')}</Button>
          <Button
            variant="contained" startIcon={printLoading ? <CircularProgress size={16} /> : <PrintIcon />}
            onClick={executePrint} disabled={printLoading}
          >
            {printLoading ? 'Loading...' : 'Print'}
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
            {t('pl2.replaceDialogDesc1')} {suggestFor?.employee.name} {t('pl2.replaceDialogDesc2')} {suggestPlanDate || suggestFor?.planDate.slice(0, 10)}
          </Typography>
          {suggestLoading && <LinearProgress />}
          {!suggestLoading && suggestions.length === 0 && (
            <Typography color="text.secondary" align="center" py={2}>{t('pl2.noReplacement')}</Typography>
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
