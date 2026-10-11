import { useEffect, useState, useMemo } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, IconButton, Tooltip, Stack, useMediaQuery,
} from '@mui/material';
import { Add, Refresh, CheckCircle, Cancel, Receipt, Clear } from '@mui/icons-material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Cell } from 'recharts';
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

const CATEGORIES = ['fuel','food','accommodation','other'];
const CAT_LABELS: Record<string,string> = { fuel:'Fuel', food:'Food', accommodation:'Accommodation', other:'Other' };

interface Expense {
  id: string; date: string; category: string; amount: number; description?: string;
  status: string; employee: { name: string; code: string }; approvedBy?: { name: string }; approvedAt?: string;
  // Stored privately; read back through the auth-gated proxy, never as a public link.
  receiptUrl?: string | null; note?: string | null;
}

const EMPTY_FORM = { employeeId: '', date: '', category: 'fuel', amount: '', description: '' };
const RECEIPT_MAX_MB = 10;

export default function ExpensePage() {
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isManager = (user?.activeRole ?? user?.role) !== 'sales';
  const [items, setItems] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [filesFor, setFilesFor] = useState<Expense | null>(null);
  const [filterStatus, setFilterStatus] = useState('');
  // Date range (owner, 2026-10-02 — month and year used to be the only choice).
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string }[]>([]);

  const load = async () => {
    setLoading(true); setLoadErr(null);
    try {
      const params = new URLSearchParams();
      if (filterStatus) params.set('status', filterStatus);
      if (filterFrom) params.set('from', filterFrom);
      if (filterTo) params.set('to', filterTo);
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
  }, [filterStatus, filterFrom, filterTo]);

  const submit = async () => {
    if (saving) return;
    if (!form.date) { setError('Enter the expense date'); return; }
    if (!form.amount || Number(form.amount) <= 0) { setError('Enter an amount greater than 0'); return; }
    setError(''); setSaving(true);
    try {
      // The receipt is uploaded against the saved expense, so it needs an id first.
      const { data } = await api.post<{ id: string }>('/expenses', { ...form, amount: Number(form.amount) });
      if (receipt && data?.id) {
        const fd = new FormData(); fd.append('file', receipt);
        await api.post(`/expenses/${data.id}/receipt`, fd);
      }
      setSuccess('Expense saved successfully');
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
      if (filterStatus && e.status !== filterStatus) return false;

      // Search filter — match multiple words at once (every word must be found)
      const words = filterSearch.toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length) {
        const hay = [e.employee?.name, e.employee?.code, e.description, CAT_LABELS[e.category], e.category, String(e.amount), e.status].filter(Boolean).join(' ').toLowerCase();
        if (!words.every(w => hay.includes(w))) return false;
      }

      return true;
    });
  }, [items, filterStatus, filterSearch]);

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

  const hasActiveFilters = filterStatus !== '' || filterSearch !== '' || filterFrom !== '' || filterTo !== '';
  const resetFilters = () => {
    setFilterStatus('');
    setFilterSearch('');
    setFilterFrom('');
    setFilterTo('');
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
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#EEF3F8" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => `THB ${(v / 1000).toFixed(0)}k`} tick={{ fontSize: 11 }} width={50} />
                  <ReTooltip formatter={(v: any) => `THB ${Number(v).toLocaleString()}`} />
                  <Bar dataKey="amount" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                </BarChart>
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
                  <YAxis type="category" dataKey="category" tick={{ fontSize: 11 }} width={90} />
                  <ReTooltip formatter={(v: any) => `THB ${Number(v).toLocaleString()}`} />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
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
              {['pending','approved','rejected'].map(s=><MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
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
                    <Box>
                      <Typography variant="body2" fontWeight={700}>{e.employee?.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{e.employee?.code}</Typography>
                    </Box>
                    <Chip label={statusLabel(e.status)} size="small" color={statusColor(e.status)} />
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
                  {isManager && e.status === 'pending' && (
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
              {['Date','Employee','Type','Amount','Details','Receipt','Status',isManager?'Actions':''].filter(Boolean).map(h=><TableCell key={h} sx={{ fontWeight:700 }}>{h}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>
              {loading ? <TableSkeleton cols={isManager ? 7 : 6} /> : filteredItems.length === 0 ? (
                <TableRow><TableCell colSpan={8} sx={{ p: 0 }}>{emptyState}</TableCell></TableRow>
              ) : filteredItems.map(e => (
                <TableRow key={e.id} hover>
                  <TableCell>{formatDate(e.date)}</TableCell>
                  <TableCell>
                    <Typography variant="body2">{e.employee?.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{e.employee?.code}</Typography>
                  </TableCell>
                  <TableCell><Chip label={CAT_LABELS[e.category]??e.category} size="small" /></TableCell>
                  <TableCell><Typography fontWeight={600}>{formatMoney(Number(e.amount))}</Typography></TableCell>
                  <TableCell>{e.description??'—'}</TableCell>
                  <TableCell>{receiptCell(e)}</TableCell>
                  <TableCell>
                    <Chip label={statusLabel(e.status)} size="small" color={statusColor(e.status)} />
                  </TableCell>
                  {isManager && (
                    <TableCell>
                      {e.status === 'pending' && (
                        <Box display="flex" gap={0.5}>
                          <Tooltip title="Approve">
                            <IconButton size="small" color="success" aria-label="Approve expense" onClick={() => doApprove(e.id,'approve')}><CheckCircle fontSize="small" /></IconButton>
                          </Tooltip>
                          <Tooltip title="Reject">
                            <IconButton size="small" color="error" aria-label="Reject expense" onClick={() => doApprove(e.id,'reject')}><Cancel fontSize="small" /></IconButton>
                          </Tooltip>
                        </Box>
                      )}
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
            <Grid item xs={12} sm={6}>
              <TextField label="Amount (THB)" type="number" required inputProps={{ min: 0 }} fullWidth size="small" value={form.amount} onChange={e => setForm(f=>({...f, amount:e.target.value}))} />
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
          <Button variant="contained" onClick={submit} disabled={saving || !form.date || !form.amount}>Save</Button>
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
    </Box>
  );
}
