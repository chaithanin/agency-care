import { useEffect, useState, useMemo } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, IconButton, Tooltip, Stack, useMediaQuery, Link,
} from '@mui/material';
import { Add, Refresh, CheckCircle, Cancel, Receipt, Clear } from '@mui/icons-material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import HistoryIcon from '@mui/icons-material/History';
import SendIcon from '@mui/icons-material/Send';
import { ResponsiveContainer, BarChart, Bar, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Cell } from 'recharts';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import Attachments from '../components/Attachments';
import StaffName from '../components/StaffName';
import { activeDot, AreaGradient, CROSSHAIR, motionProps } from '../components/ui/chartMotion';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';
import { usePageState } from '../hooks/usePageState';
import NameTick from '../components/NameTick';

const CATEGORIES = ['fuel','food','accommodation','other'];
const CAT_LABELS: Record<string,string> = { fuel:'Fuel', food:'Food', accommodation:'Accommodation', other:'Other' };

interface Expense {
  id: string; date: string; category: string; amount: number; description?: string;
  status: string; employee: { id?: string; name: string; code: string }; approvedBy?: { id?: string; name: string }; approvedAt?: string;
  // Stored privately; read back through the auth-gated proxy, never as a public link.
  receiptUrl?: string | null; note?: string | null;
  // FR25 — which agency, what for, whose cost, in what currency, who decides. The names are
  // resolved on the server and arrive beside the ids; `null` means nothing carries that id any
  // more, and the row then shows the id so it stays findable.
  agencyId?: string | null; agencyName?: string | null;
  purpose?: string | null;
  departmentId?: string | null; departmentName?: string | null;
  currency?: string | null;
  approverId?: string | null; approverName?: string | null;
  submittedAt?: string | null;
  /** The Management task this claim opened when it was sent for approval (owner, 2026-11-30). */
  linkedTask?: { id: string; title: string; status: string } | null;
  /**
   * May the signed-in person decide this claim - worked out by the server with the same rule its
   * approve uses (owner, 2026-12-01: never your own claim, never one above your rank).
   */
  canDecide?: boolean;
}

interface Decision {
  id: string; action: string; byId?: string | null; note?: string | null;
  amountAt?: number | null; statusAfter: string; createdAt: string;
}

const EMPTY_FORM = {
  employeeId: '', date: '', category: 'fuel', amount: '', description: '',
  agencyId: '', purpose: '', departmentId: '', currency: 'THB', approverId: '',
};
const RECEIPT_MAX_MB = 10;
const CURRENCIES = ['THB', 'USD', 'EUR', 'GBP', 'SGD', 'CNY', 'JPY', 'AUD', 'HKD', 'RUB'];

/** ฿ for baht, the code for anything else — never the wrong symbol on a real amount. */
const money = (amount: number, currency?: string | null) =>
  (!currency || currency === 'THB' ? formatMoney(Number(amount)) : `${Number(amount).toLocaleString()} ${currency}`);

const ACTION_LABEL: Record<string, string> = {
  submit: 'Submitted', approve: 'Approved', reject: 'Rejected', revise: 'Changed after the decision',
};

export default function ExpensePage() {
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  // The permanent role, like the server (FR25): the switcher is a view, and offering an Approve
  // button the server will refuse teaches people the screen is lying to them.
  const isManager = (user?.role ?? 'sales') !== 'sales';
  const [items, setItems] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  // whose claim the form is filing: yours unless a manager picked somebody else
  const filingForSelf = !form.employeeId || form.employeeId === user?.employee?.id;
  const [showForm, setShowForm] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [filesFor, setFilesFor] = useState<Expense | null>(null);
  const [filterStatus, setFilterStatus] = usePageState('expenses.status', '');
  // Date range (owner, 2026-10-02 — month and year used to be the only choice).
  const [filterFrom, setFilterFrom] = usePageState('expenses.from', '');
  const [filterTo, setFilterTo] = usePageState('expenses.to', '');
  const [filterSearch, setFilterSearch] = usePageState('expenses.q', '');
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string }[]>([]);
  // FR25 pickers — the endpoints that already exist, not new ones.
  const [agencies, setAgencies] = useState<{ id: string; name: string }[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [approvers, setApprovers] = useState<{ id: string; name: string }[]>([]);
  const [filterAgency, setFilterAgency] = usePageState('expenses.agency', '');
  const [historyFor, setHistoryFor] = useState<Expense | null>(null);
  // `?new=1&agencyId=` - opened from an agency's Expenses tab: the form, with that agency chosen (2026-11-26)
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    const agencyId = searchParams.get('agencyId') ?? '';
    setForm({ ...EMPTY_FORM, agencyId });
    setShowForm(true);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [history, setHistory] = useState<Decision[] | null>(null);
  // `?expense=<id>` - opened from the claim's Management task: that one claim (owner, 2026-11-30)
  const onlyId = searchParams.get('expense');
  const showAll = () => { const next = new URLSearchParams(searchParams); next.delete('expense'); setSearchParams(next, { replace: true }); };

  /** Open the task of a claim sent before claims had one (nothing is backfilled). */
  const createTask = async (id: string) => {
    try {
      await api.post(`/expenses/${id}/task`);
      toast.success('Task created');
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  /**
   * The claim's Management task: a link once it has one; for a pending claim without one (sent
   * before tasks were), a button for its owner or a manager. Deciding from the task is the same
   * decision as Approve / Reject here.
   */
  const taskCell = (e: Expense) => {
    if (e.linkedTask) {
      return (
        <Link component={RouterLink} to={`/management/tasks/${e.linkedTask.id}`} variant="caption" sx={{ display: 'block', mt: 0.5 }}>
          Open task
        </Link>
      );
    }
    const mine = !!user?.employee?.id && user.employee.id === e.employee?.id;
    if (e.status !== 'pending' || !(mine || e.canDecide)) return null;
    return (
      <Button size="small" sx={{ mt: 0.5, p: 0, minWidth: 0, fontSize: 12 }} onClick={() => createTask(e.id)}>
        Create task
      </Button>
    );
  };

  const load = async () => {
    setLoading(true); setLoadErr(null);
    try {
      const params = new URLSearchParams();
      if (filterStatus) params.set('status', filterStatus);
      if (filterFrom) params.set('from', filterFrom);
      if (filterTo) params.set('to', filterTo);
      if (filterAgency) params.set('agencyId', filterAgency);
      const expRes = await api.get<Expense[]>(`/expenses?${params}`);
      setItems(expRes.data ?? []);
    } catch (e) { setLoadErr(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => {
    load();
    // `isManager` includes roles the admin/closer-only `/employees` refuses; `options` has the
    // id/name/code this dropdown shows.
    if (isManager) api.get<{id:string;name:string;code:string}[]>('/employees/options').then(r => setEmployees(r.data ?? [])).catch(() => {});
  }, [filterStatus, filterFrom, filterTo, filterAgency]);

  // FR25 pickers, loaded once. A failure leaves the dropdown empty and the rest of the page
  // working: an expense without an agency is still a valid expense.
  useEffect(() => {
    api.get<{ id: string; name: string }[]>('/agencies/options').then(r => setAgencies(r.data ?? [])).catch(() => {});
    api.get<{ id: string; name: string }[]>('/people/departments').then(r => setDepartments(r.data ?? [])).catch(() => {});
    api.get<{ id: string; name: string }[]>('/users/options', { params: { role: 'manager' } })
      .then(r => setApprovers(r.data ?? [])).catch(() => {});
  }, []);

  const openHistory = async (e: Expense) => {
    setHistoryFor(e); setHistory(null);
    try { setHistory((await api.get<Decision[]>(`/expenses/${e.id}/history`)).data ?? []); }
    catch (err) { toast.error(errMsg(err)); setHistory([]); }
  };

  const doSubmit = async (id: string) => {
    try {
      await api.patch(`/expenses/${id}/submit`);
      toast.success('Sent for approval');
      load();
    } catch (e) { toast.error(errMsg(e)); }
  };

  const submit = async (draft = false) => {
    if (saving) return;
    if (!form.date) { setError('Enter the expense date'); return; }
    if (!form.amount || Number(form.amount) <= 0) { setError('Enter an amount greater than 0'); return; }
    setError(''); setSaving(true);
    try {
      // The receipt is uploaded against the saved expense, so it needs an id first.
      const { data } = await api.post<{ id: string }>('/expenses', {
        ...form, amount: Number(form.amount), ...(draft ? { draft: true } : {}),
      });
      if (receipt && data?.id) {
        const fd = new FormData(); fd.append('file', receipt);
        await api.post(`/expenses/${data.id}/receipt`, fd);
      }
      setSuccess(draft ? 'Saved as a draft — it has not been sent for approval' : 'Expense saved successfully');
      setShowForm(false);
      setForm(EMPTY_FORM);
      setReceipt(null);
      load();
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
    setTimeout(() => setSuccess(''), 3000);
  };

  /** Attach or replace the receipt on an expense that is already saved. */
  const uploadReceipt = async (id: string, file: File) => {
    if (file.size > RECEIPT_MAX_MB * 1024 * 1024) { toast.error(`The receipt must be under ${RECEIPT_MAX_MB} MB`); return; }
    try {
      const fd = new FormData(); fd.append('file', file);
      await api.post(`/expenses/${id}/receipt`, fd);
      setSuccess('Receipt attached');
      load();
    } catch (e) { toast.error(errMsg(e)); }
    setTimeout(() => setSuccess(''), 3000);
  };

  /** Open the receipt. Fetched with your token, so the stored file is never a public link. */
  const viewReceipt = async (id: string) => {
    try {
      const r = await api.get(`/expenses/${id}/receipt`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data as Blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast.error(errMsg(e)); }
  };

  /**
   * The receipt cell. Shows a View link when one is attached; the owner of a pending expense, and a
   * manager, can attach or replace it. Before October 2026 the field existed on the record with no
   * way to fill it and nowhere it was shown.
   */
  const receiptCell = (e: Expense) => {
    const canAttach = e.status === 'pending';
    return (
      <Stack direction="row" spacing={0.5} alignItems="center">
        {e.receiptUrl
          ? <Button size="small" startIcon={<Receipt />} onClick={() => viewReceipt(e.id)} sx={{ minWidth: 0 }}>View</Button>
          : <Typography variant="caption" color="text.disabled">—</Typography>}
        {canAttach && (
          <Tooltip title={e.receiptUrl ? 'Replace the receipt' : 'Attach a receipt'}>
            <IconButton size="small" component="label" aria-label="Attach receipt">
              <Add fontSize="small" />
              <input hidden type="file" accept="image/*,application/pdf"
                onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) uploadReceipt(e.id, f); }} />
            </IconButton>
          </Tooltip>
        )}
        {/*
          The receipt above is the one document that matters for approval, so it keeps its own place.
          A claim often needs more than that — the invoice, a photo of what was bought — and those go
          in the shared file box, which holds up to twenty.
        */}
        <Tooltip title="Other files on this expense">
          <IconButton size="small" aria-label={`Other files on the expense of ${formatMoney(e.amount)}`} onClick={() => setFilesFor(e)}>
            <AttachFileIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
    );
  };

  const doApprove = async (id: string, action: 'approve' | 'reject') => {
    // A rejection must say why — the server refuses one without a reason.
    let note: string | undefined;
    if (action === 'reject') {
      const typed = window.prompt('Why is this expense rejected?');
      if (typed === null) return;
      if (!typed.trim()) { toast.error('Please give the reason this expense was rejected'); return; }
      note = typed.trim();
    }
    try {
      await api.patch(`/expenses/${id}/approve`, { action, ...(note ? { note } : {}) });
      setSuccess(action === 'approve' ? 'Approved' : 'Rejected');
      load();
    } catch (e) { toast.error(errMsg(e)); }
    setTimeout(() => setSuccess(''), 3000);
  };

  // Filtered data based on search and status
  const filteredItems = useMemo(() => {
    return items.filter(e => {
      // Status filter
      if (onlyId && e.id !== onlyId) return false;
      if (filterStatus && e.status !== filterStatus) return false;

      // Search filter — match multiple words at once (every word must be found)
      const words = filterSearch.toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length) {
        const hay = [e.employee?.name, e.employee?.code, e.description, CAT_LABELS[e.category], e.category, String(e.amount), e.status].filter(Boolean).join(' ').toLowerCase();
        if (!words.every(w => hay.includes(w))) return false;
      }

      return true;
    });
  }, [items, filterStatus, filterSearch, onlyId]);

  // Monthly expense summary (for the chart)
  const monthlyData = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of filteredItems) {
      const key = (e.date ?? '').slice(0, 7); // YYYY-MM
      if (key) m.set(key, (m.get(key) ?? 0) + Number(e.amount));
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, amount]) => ({ month, amount }));
  }, [filteredItems]);

  // Summary by category (for the chart)
  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of filteredItems) m.set(CAT_LABELS[e.category] ?? e.category, (m.get(CAT_LABELS[e.category] ?? e.category) ?? 0) + Number(e.amount));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([category, amount]) => ({ category, amount }));
  }, [filteredItems]);

  const totalAmount = filteredItems.reduce((s, e) => s + Number(e.amount), 0);
  const pending = filteredItems.filter(e => e.status === 'pending').length;

  const hasActiveFilters = filterStatus !== '' || filterSearch !== '' || filterFrom !== '' || filterTo !== '' || filterAgency !== '';
  const resetFilters = () => {
    setFilterStatus('');
    setFilterSearch('');
    setFilterFrom('');
    setFilterTo('');
    setFilterAgency('');
  };

  const emptyState = hasActiveFilters ? (
    <EmptyState title="No matching expenses" message="Nothing matches this search or status. Try clearing the filters."
      onCreate={resetFilters} createLabel="Clear filters" />
  ) : (
    <EmptyState title="No expenses yet" message="Add a field expense to submit it for approval."
      onCreate={() => { setError(''); setShowForm(true); }} createLabel="Add Expense" />
  );

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Field Expenses</Typography>
          <Typography variant="body2" color="text.secondary">Expense Report — {items.length} items</Typography>
        </Box>
        <Box display="flex" gap={1}>
          <PageHistoryButton />
          <ExportPdfButton tableId="expenses-table" filename="expenses" title="Expenses" />
          <Tooltip title="Refresh"><IconButton aria-label="Refresh" onClick={load}><Refresh /></IconButton></Tooltip>
          <Button startIcon={<Add />} variant="contained" onClick={() => { setError(''); setShowForm(true); }}>Add Expense</Button>
        </Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}
      {loadErr && <LoadError what="expenses" error={loadErr} onRetry={load} />}

      {/* Summary */}
      <Grid container spacing={2} mb={2}>
        {([
          ['Total', formatMoney(totalAmount), '#4F46E5'],
          ['Pending', pending, '#D97706'],
          ['Approved', filteredItems.filter(e=>e.status==='approved').length, '#16A34A'],
          ['Rejected', filteredItems.filter(e=>e.status==='rejected').length, '#DC2626'],
        ] as [string, string|number, string][]).map(([l,v,c]) => (
          <Grid item xs={6} sm={3} key={String(l)}>
            <Card variant="outlined" sx={{ borderTop: `3px solid ${c}`, textAlign: 'center' }}>
              <CardContent sx={{ py:1.5, px:2, '&:last-child':{pb:1.5} }}>
                <Typography variant="h5" fontWeight={700} sx={{ color: c }}>{v}</Typography>
                <Typography variant="caption" color="text.secondary">{l}</Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* Interactive expense graphs */}
      {(monthlyData.length > 0 || byCategory.length > 0) && (
        <Grid container spacing={2} mb={2}>
          <Grid item xs={12} md={7}>
            <Paper sx={{ p: 2 }}>
              <Typography fontWeight={700} mb={1}>Monthly Expenses</Typography>
              {/*
                An area rather than bars, because months are continuous: the line between March and
                April means something, and bars deny it. The same reason this is NOT done to the
                per-seller charts, where the gap between two people means nothing at all.
              */}
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart data={monthlyData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <AreaGradient id="exp-monthly" color="#4F46E5" />
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `THB ${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} width={50} />
                  <ReTooltip cursor={CROSSHAIR} formatter={(v: any) => `THB ${Number(v).toLocaleString()}`} />
                  <Area
                    {...motionProps(0)}
                    type="monotone"
                    dataKey="amount"
                    stroke="#4F46E5"
                    strokeWidth={2}
                    fill="url(#exp-monthly)"
                    activeDot={activeDot('#4F46E5')}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>
          <Grid item xs={12} md={5}>
            <Paper sx={{ p: 2 }}>
              <Typography fontWeight={700} mb={1}>By Category (highest)</Typography>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={byCategory} layout="vertical" margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#EEF3F8" />
                  <XAxis type="number" tickFormatter={(v) => `THB ${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="category" width={90} interval={0} tick={(t) => <NameTick {...t} fontSize={11} />} />
                  <ReTooltip formatter={(v: any) => `THB ${Number(v).toLocaleString()}`} />
                  <Bar {...motionProps(0)} dataKey="amount" radius={[0, 4, 4, 0]}>
                    {byCategory.map((_, i) => <Cell key={i} fill={['#4F46E5', '#0ea5e9', '#16a34a', '#f59e0b', '#dc2626', '#8b5cf6'][i % 6]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </Paper>
          </Grid>
        </Grid>
      )}

      {/* Filter */}
      <Paper sx={{ p:2, mb:2 }}>
        <Box display="flex" gap={2} alignItems="center" flexWrap="wrap">
          <TextField
            placeholder="Search by employee, description, type..."
            size="small"
            value={filterSearch}
            onChange={e => setFilterSearch(e.target.value)}
            sx={{ minWidth: 250, flexGrow: 1 }}
          />
          <TextField size="small" type="date" label="From" value={filterFrom} onChange={e => setFilterFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150 }} />
          <TextField size="small" type="date" label="To" value={filterTo} onChange={e => setFilterTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ minWidth: 150 }} />
          <FormControl size="small" sx={{ minWidth:140 }}>
            <InputLabel>Status</InputLabel>
            <Select value={filterStatus} label="Status" onChange={e => setFilterStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {['draft','pending','approved','rejected'].map(s=><MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
            </Select>
          </FormControl>
          {/* FR25 — "what did we spend on this agency?" is the question the requirement was
              written for, so it is a filter rather than something to scan a table for. */}
          <FormControl size="small" sx={{ minWidth:180 }}>
            <InputLabel>Agency</InputLabel>
            <Select value={filterAgency} label="Agency" onChange={e => setFilterAgency(e.target.value)}>
              <MenuItem value="">All agencies</MenuItem>
              {agencies.map(a => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
            </Select>
          </FormControl>
          {hasActiveFilters && (
            <Tooltip title="Clear filters">
              <IconButton size="small" aria-label="Clear filters" onClick={resetFilters} color="default">
                <Clear fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
            {filteredItems.length} result{filteredItems.length !== 1 ? 's' : ''}
          </Typography>
        </Box>
      </Paper>

      {onlyId && (
        <Alert severity="info" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={showAll}>Show all</Button>}>
          Showing one expense claim, opened from its task.
        </Alert>
      )}

      {/* Table */}
      {isMobile ? (
        <Box>
          {loading ? <ListSkeleton rows={5} /> : loadErr ? null : filteredItems.length === 0 ? (
            <Paper>{emptyState}</Paper>
          ) : (
            <Stack spacing={1}>
              {filteredItems.map(e => (
                <Paper key={e.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <StaffName name={e.employee?.name} employeeId={e.employee?.id} sub={e.employee?.code} bold />
                    <Box textAlign="right">
                      <Chip label={statusLabel(e.status)} size="small" color={statusColor(e.status)} />
                      {taskCell(e)}
                    </Box>
                  </Stack>
                  <Stack spacing={0.5} mt={1}>
                    <Typography variant="caption" color="text.secondary">
                      Date: <Typography component="span" variant="caption" color="text.primary">{formatDate(e.date)}</Typography>
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">Type:</Typography>
                      <Chip label={CAT_LABELS[e.category]??e.category} size="small" />
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      Amount: <Typography component="span" variant="caption" color="text.primary" fontWeight={600}>{formatMoney(Number(e.amount))}</Typography>
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Details: <Typography component="span" variant="caption" color="text.primary">{e.description??'—'}</Typography>
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">Receipt:</Typography>
                      {receiptCell(e)}
                    </Box>
                  </Stack>
                  {e.status === 'pending' && e.canDecide && (
                    <Stack direction="row" spacing={0.5} mt={1} alignItems="center">
                      <Tooltip title="Approve">
                        <IconButton size="small" color="success" aria-label="Approve expense" onClick={() => doApprove(e.id,'approve')}><CheckCircle fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title="Reject">
                        <IconButton size="small" color="error" aria-label="Reject expense" onClick={() => doApprove(e.id,'reject')}><Cancel fontSize="small" /></IconButton>
                      </Tooltip>
                    </Stack>
                  )}
                </Paper>
              ))}
            </Stack>
          )}
        </Box>
      ) : (
      <Paper sx={{ overflowX: 'auto' }}>
        {loadErr && !loading ? null : (
          <Table size="small" id="expenses-table">
            <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
              {['Date','Employee','Agency','Purpose','Department','Type','Amount','Receipt','Status','Approver','History',isManager?'Actions':''].filter(Boolean).map(h=><TableCell key={h} sx={{ fontWeight:700, whiteSpace:'nowrap' }}>{h}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton cols={isManager ? 12 : 11} /> : filteredItems.length === 0 ? (
                <TableRow><TableCell colSpan={12} sx={{ p: 0 }}>{emptyState}</TableCell></TableRow>
              ) : filteredItems.map(e => (
                <TableRow key={e.id} hover>
                  <TableCell sx={{ whiteSpace:'nowrap' }}>{formatDate(e.date)}</TableCell>
                  <TableCell>
                    <StaffName name={e.employee?.name} employeeId={e.employee?.id} sub={e.employee?.code} />
                  </TableCell>
                  {/* FR25 — the name the server resolved, the id when it could not (that agency or
                      department is gone), a dash when the field was never filled. */}
                  <TableCell>{e.agencyName ?? e.agencyId ?? '—'}</TableCell>
                  <TableCell>{e.purpose ?? e.description ?? '—'}</TableCell>
                  <TableCell>{e.departmentName ?? e.departmentId ?? '—'}</TableCell>
                  <TableCell><Chip label={CAT_LABELS[e.category]??e.category} size="small" /></TableCell>
                  <TableCell sx={{ whiteSpace:'nowrap' }}><Typography fontWeight={600}>{money(Number(e.amount), e.currency)}</Typography></TableCell>
                  <TableCell>{receiptCell(e)}</TableCell>
                  <TableCell>
                    <Chip label={statusLabel(e.status)} size="small" color={statusColor(e.status)} />
                    {taskCell(e)}
                  </TableCell>
                  <TableCell>
                    {e.approverName
                      ? <StaffName name={e.approverName} userId={e.approverId} />
                      : <StaffName name={e.approvedBy?.name} userId={e.approvedBy?.id} />}
                  </TableCell>
                  <TableCell>
                    <Tooltip title="Approval history">
                      <IconButton size="small" aria-label={`Approval history of the expense of ${money(Number(e.amount), e.currency)}`} onClick={() => openHistory(e)}>
                        <HistoryIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                  {isManager && (
                    <TableCell>
                      <Box display="flex" gap={0.5}>
                        {/* A draft is sent by the person who owns it; a manager sees the button on
                            a draft they are looking at because they may file for somebody. */}
                        {e.status === 'draft' && (
                          <Tooltip title="Send for approval">
                            <IconButton size="small" color="primary" aria-label="Send expense for approval" onClick={() => doSubmit(e.id)}><SendIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        )}
                        {/* only where the server would accept it - never on your own claim, never
                            on one above your rank (owner, 2026-12-01) */}
                        {e.status === 'pending' && e.canDecide && (
                          <>
                            <Tooltip title="Approve">
                              <IconButton size="small" color="success" aria-label="Approve expense" onClick={() => doApprove(e.id,'approve')}><CheckCircle fontSize="small" /></IconButton>
                            </Tooltip>
                            <Tooltip title="Reject">
                              <IconButton size="small" color="error" aria-label="Reject expense" onClick={() => doApprove(e.id,'reject')}><Cancel fontSize="small" /></IconButton>
                            </Tooltip>
                          </>
                        )}
                      </Box>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>
      )}

      {/* Add Form Dialog */}
      <Dialog open={showForm} onClose={() => setShowForm(false)} maxWidth="sm" fullWidth>
        <DialogTitle><Receipt sx={{ mr:1, verticalAlign:'middle' }} />Add Expense</DialogTitle>
        <DialogContent>
          {error && <Alert severity="error" sx={{ mt: 1 }} onClose={() => setError('')}>{error}</Alert>}
          <Grid container spacing={2} sx={{ mt:0.5 }}>
            {isManager && (
              <Grid item xs={12}>
                <FormControl fullWidth size="small">
                  <InputLabel>Employee</InputLabel>
                  <Select value={form.employeeId} label="Employee" onChange={e => setForm(f=>({...f, employeeId: e.target.value}))}>
                    {employees.map(e => <MenuItem key={e.id} value={e.id}>{e.name} ({e.code})</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
            )}
            <Grid item xs={12} sm={6}>
              <TextField label="Date" type="date" required fullWidth size="small" value={form.date} onChange={e => setForm(f=>({...f, date:e.target.value}))} InputLabelProps={{ shrink:true }} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small">
                <InputLabel>Type</InputLabel>
                <Select value={form.category} label="Type" onChange={e => setForm(f=>({...f, category:e.target.value}))}>
                  {CATEGORIES.map(c=><MenuItem key={c} value={c}>{CAT_LABELS[c]}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={8} sm={4}>
              <TextField label="Amount" type="number" required inputProps={{ min: 0 }} fullWidth size="small" value={form.amount} onChange={e => setForm(f=>({...f, amount:e.target.value}))} />
            </Grid>
            <Grid item xs={4} sm={2}>
              {/* FR25 — the currency is beside the amount, because an amount without one is a
                  number nobody can read twice. THB unless somebody says otherwise. */}
              <FormControl fullWidth size="small">
                <InputLabel>Currency</InputLabel>
                <Select value={form.currency} label="Currency" onChange={e => setForm(f=>({...f, currency:e.target.value}))}>
                  {CURRENCIES.map(c => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            {/* ── FR25: which agency, what for, whose cost, who decides ── */}
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small">
                <InputLabel>Agency</InputLabel>
                <Select value={form.agencyId} label="Agency" onChange={e => setForm(f=>({...f, agencyId:e.target.value}))}>
                  <MenuItem value="">No agency — internal cost</MenuItem>
                  {agencies.map(a => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small">
                <InputLabel>Department</InputLabel>
                <Select value={form.departmentId} label="Department" onChange={e => setForm(f=>({...f, departmentId:e.target.value}))}>
                  <MenuItem value="">Not set</MenuItem>
                  {departments.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12}>
              <TextField label="Purpose" fullWidth size="small" value={form.purpose}
                onChange={e => setForm(f=>({...f, purpose:e.target.value}))}
                helperText="Why the money was spent — an approver reads this first" />
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small">
                <InputLabel>Approver</InputLabel>
                <Select value={form.approverId} label="Approver" onChange={e => setForm(f=>({...f, approverId:e.target.value}))}>
                  <MenuItem value="">Any manager</MenuItem>
                  {/* Never yourself for your own claim - the server refuses an approver who could
                      not decide it (owner, 2026-12-01). */}
                  {approvers.filter(u => !filingForSelf || u.id !== user?.id).map(u => <MenuItem key={u.id} value={u.id}>{u.name}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12}>
              <TextField label="Details" multiline rows={2} fullWidth size="small" value={form.description} onChange={e => setForm(f=>({...f, description:e.target.value}))} />
            </Grid>
            <Grid item xs={12}>
              <Button component="label" size="small" variant="outlined" startIcon={<Receipt />}>
                {receipt ? 'Change receipt' : 'Attach receipt'}
                <input hidden type="file" accept="image/*,application/pdf"
                  onChange={(ev) => {
                    const f = ev.target.files?.[0] ?? null; ev.target.value = '';
                    if (f && f.size > RECEIPT_MAX_MB * 1024 * 1024) { setError(`The receipt must be under ${RECEIPT_MAX_MB} MB`); return; }
                    setReceipt(f);
                  }} />
              </Button>
              {receipt && (
                <Typography component="span" variant="caption" sx={{ ml: 1 }}>
                  {receipt.name}
                  <IconButton size="small" aria-label="Remove receipt" onClick={() => setReceipt(null)}><Clear fontSize="small" /></IconButton>
                </Typography>
              )}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowForm(false)}>Cancel</Button>
          {/* FR25 — a draft tells nobody. The receipt is only required when it is submitted,
              because the figure usually exists before the photo does. */}
          <Button onClick={() => submit(true)} disabled={saving || !form.date || !form.amount}>
            Save as draft
          </Button>
          <Button variant="contained" onClick={() => submit(false)} disabled={saving || !form.date || !form.amount}>
            Save and send for approval
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!filesFor} onClose={() => setFilesFor(null)} maxWidth="xs" fullWidth>
        <DialogTitle>
          Files
          {filesFor && (
            <Typography variant="caption" display="block" color="text.secondary">
              {formatMoney(filesFor.amount)} · {formatDate(filesFor.date)}
            </Typography>
          )}
        </DialogTitle>
        <DialogContent dividers>
          {filesFor && (
            <Attachments
              entity="expense"
              id={filesFor.id}
              label="Invoice, item photo, anything else"
              /* Once it is decided, the claim is evidence: nobody adds to it afterwards. */
              readOnly={filesFor.status !== 'pending'}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFilesFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* FR25 — the approval history. Its own table on the server, so an edit after approval cannot
          rewrite what was approved: the revision arrives as its own line with the new amount. */}
      <Dialog open={!!historyFor} onClose={() => setHistoryFor(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          Approval history
          {historyFor && (
            <Typography variant="caption" display="block" color="text.secondary">
              {money(Number(historyFor.amount), historyFor.currency)} · {formatDate(historyFor.date)}
              {historyFor.agencyName ? ` · ${historyFor.agencyName}` : ''}
            </Typography>
          )}
        </DialogTitle>
        <DialogContent dividers>
          {history === null ? (
            <ListSkeleton rows={3} />
          ) : history.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Nothing recorded yet. Claims decided before 16 October show their decision on the row
              rather than here.
            </Typography>
          ) : (
            <Table size="small">
              <TableBody>
                {history.map(h => (
                  <TableRow key={h.id}>
                    <TableCell sx={{ whiteSpace:'nowrap' }}>{formatDate(h.createdAt)}</TableCell>
                    <TableCell>
                      <Chip size="small" label={ACTION_LABEL[h.action] ?? h.action}
                        color={h.action === 'approve' ? 'success' : h.action === 'reject' ? 'error' : 'default'} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace:'nowrap' }}>
                      {h.amountAt != null ? money(Number(h.amountAt), historyFor?.currency) : '—'}
                    </TableCell>
                    <TableCell>{h.note ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHistoryFor(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
