import { useEffect, useState, useMemo } from 'react';
import {
  Box, Typography, Paper, Grid, Card, CardContent, Chip, Table, TableHead,
  TableRow, TableCell, TableBody, Button, TextField, Select, MenuItem,
  FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, IconButton, Tooltip, CircularProgress, Stack, useMediaQuery,
} from '@mui/material';
import { Add, Refresh, CheckCircle, Cancel, Receipt, Clear } from '@mui/icons-material';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Cell } from 'recharts';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportPdfButton } from '../components/ExportPdfButton';

const CATEGORIES = ['fuel','food','accommodation','other'];
const CAT_LABELS: Record<string,string> = { fuel:'Fuel', food:'Food', accommodation:'Accommodation', other:'Other' };

interface Expense {
  id: string; date: string; category: string; amount: number; description?: string;
  status: string; employee: { name: string; code: string }; approvedBy?: { name: string }; approvedAt?: string;
}

const EMPTY_FORM = { employeeId: '', date: '', category: 'fuel', amount: '', description: '' };

export default function ExpensePage() {
  const { user } = useAuth();
  const isMobile = useMediaQuery('(max-width:600px)');
  const isManager = (user?.activeRole ?? user?.role) !== 'sales';
  const [items, setItems] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [filterStatus, setFilterStatus] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [employees, setEmployees] = useState<{ id: string; name: string; code: string }[]>([]);

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (filterStatus) params.set('status', filterStatus);
      const expRes = await api.get<Expense[]>(`/expenses?${params}`);
      setItems(expRes.data ?? []);
    } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => {
    load();
    if (isManager) api.get<{id:string;name:string;code:string}[]>('/employees').then(r => setEmployees(r.data ?? [])).catch(() => {});
  }, [filterStatus]);

  const submit = async () => {
    setError('');
    try {
      await api.post('/expenses', { ...form, amount: Number(form.amount) });
      setSuccess('Expense saved successfully');
      setShowForm(false);
      setForm(EMPTY_FORM);
      load();
    } catch (e) { setError(errMsg(e)); }
    setTimeout(() => setSuccess(''), 3000);
  };

  const doApprove = async (id: string, action: 'approve' | 'reject') => {
    try {
      await api.patch(`/expenses/${id}/approve`, { action });
      setSuccess(action === 'approve' ? 'Approved' : 'Rejected');
      load();
    } catch (e) { setError(errMsg(e)); }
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

  const hasActiveFilters = filterStatus !== '' || filterSearch !== '';
  const resetFilters = () => {
    setFilterStatus('');
    setFilterSearch('');
  };

  return (
    <Box p={3}>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Field Expenses</Typography>
          <Typography variant="body2" color="text.secondary">Expense Report — {items.length} items</Typography>
        </Box>
        <Box display="flex" gap={1}>
          <ExportPdfButton tableId="expenses-table" filename="expenses" title="Expenses" />
          <IconButton onClick={load}><Refresh /></IconButton>
          <Button startIcon={<Add />} variant="contained" onClick={() => setShowForm(true)}>Add Expense</Button>
        </Box>
      </Box>

      {success && <Alert severity="success" sx={{ mb: 2 }}>{success}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {/* Summary */}
      <Grid container spacing={2} mb={2}>
        {([
          ['Total', `THB ${totalAmount.toLocaleString()}`, '#4F46E5'],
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
          <FormControl size="small" sx={{ minWidth:140 }}>
            <InputLabel>Status</InputLabel>
            <Select value={filterStatus} label="Status" onChange={e => setFilterStatus(e.target.value)}>
              <MenuItem value="">All</MenuItem>
              {['pending','approved','rejected'].map(s=><MenuItem key={s} value={s}>{s}</MenuItem>)}
            </Select>
          </FormControl>
          {hasActiveFilters && (
            <Tooltip title="Clear filters">
              <IconButton size="small" onClick={resetFilters} color="default">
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
          {loading ? <Box p={6} textAlign="center"><CircularProgress /></Box> : filteredItems.length === 0 ? (
            <Paper sx={{ p: 6, textAlign: 'center', color: 'text.secondary' }}>{filterSearch || filterStatus ? 'No results match your filters' : 'No data'}</Paper>
          ) : (
            <Stack spacing={1}>
              {filteredItems.map(e => (
                <Paper key={e.id} variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box>
                      <Typography variant="body2" fontWeight={700}>{e.employee?.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{e.employee?.code}</Typography>
                    </Box>
                    <Chip label={e.status==='approved'?'Approved':e.status==='rejected'?'Rejected':'Pending'} size="small"
                      color={e.status==='approved'?'success':e.status==='rejected'?'error':'warning'} />
                  </Stack>
                  <Stack spacing={0.5} mt={1}>
                    <Typography variant="caption" color="text.secondary">
                      Date: <Typography component="span" variant="caption" color="text.primary">{new Date(e.date).toLocaleDateString('en-GB')}</Typography>
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">Type:</Typography>
                      <Chip label={CAT_LABELS[e.category]??e.category} size="small" />
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      Amount: <Typography component="span" variant="caption" color="text.primary" fontWeight={600}>THB {Number(e.amount).toLocaleString()}</Typography>
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Details: <Typography component="span" variant="caption" color="text.primary">{e.description??'—'}</Typography>
                    </Typography>
                  </Stack>
                  {isManager && e.status === 'pending' && (
                    <Stack direction="row" spacing={0.5} mt={1} alignItems="center">
                      <Tooltip title="Approve">
                        <IconButton size="small" color="success" onClick={() => doApprove(e.id,'approve')}><CheckCircle fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title="Reject">
                        <IconButton size="small" color="error" onClick={() => doApprove(e.id,'reject')}><Cancel fontSize="small" /></IconButton>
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
        {loading ? <Box p={6} textAlign="center"><CircularProgress /></Box> : (
          <Table size="small" id="expenses-table">
            <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}>
              {['Date','Employee','Type','Amount','Details','Status',isManager?'Actions':''].filter(Boolean).map(h=><TableCell key={h} sx={{ fontWeight:700 }}>{h}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>
              {filteredItems.length === 0 ? (
                <TableRow><TableCell colSpan={7} align="center" sx={{ py:6, color:'text.secondary' }}>{filterSearch || filterStatus ? 'No results match your filters' : 'No data'}</TableCell></TableRow>
              ) : filteredItems.map(e => (
                <TableRow key={e.id} hover>
                  <TableCell>{new Date(e.date).toLocaleDateString('en-GB')}</TableCell>
                  <TableCell>
                    <Typography variant="body2">{e.employee?.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{e.employee?.code}</Typography>
                  </TableCell>
                  <TableCell><Chip label={CAT_LABELS[e.category]??e.category} size="small" /></TableCell>
                  <TableCell><Typography fontWeight={600}>THB {Number(e.amount).toLocaleString()}</Typography></TableCell>
                  <TableCell>{e.description??'—'}</TableCell>
                  <TableCell>
                    <Chip label={e.status==='approved'?'Approved':e.status==='rejected'?'Rejected':'Pending'} size="small"
                      color={e.status==='approved'?'success':e.status==='rejected'?'error':'warning'} />
                  </TableCell>
                  {isManager && (
                    <TableCell>
                      {e.status === 'pending' && (
                        <Box display="flex" gap={0.5}>
                          <Tooltip title="Approve">
                            <IconButton size="small" color="success" onClick={() => doApprove(e.id,'approve')}><CheckCircle fontSize="small" /></IconButton>
                          </Tooltip>
                          <Tooltip title="Reject">
                            <IconButton size="small" color="error" onClick={() => doApprove(e.id,'reject')}><Cancel fontSize="small" /></IconButton>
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
              <TextField label="Date" type="date" fullWidth size="small" value={form.date} onChange={e => setForm(f=>({...f, date:e.target.value}))} InputLabelProps={{ shrink:true }} />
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
              <TextField label="Amount (THB)" type="number" fullWidth size="small" value={form.amount} onChange={e => setForm(f=>({...f, amount:e.target.value}))} />
            </Grid>
            <Grid item xs={12}>
              <TextField label="Details" multiline rows={2} fullWidth size="small" value={form.description} onChange={e => setForm(f=>({...f, description:e.target.value}))} />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowForm(false)}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={!form.date || !form.amount}>Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
