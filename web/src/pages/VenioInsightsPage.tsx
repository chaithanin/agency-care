import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Box, Button, Chip, Grid, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, Typography, useMediaQuery,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import InsightsIcon from '@mui/icons-material/Insights';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, Legend,
} from 'recharts';
import { api, errMsg } from '../api/client';
import { useRegisterExport } from '../context/ExportContext';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { formatDate, formatMoney, formatMoneyShort } from '../utils/format';
import { CROSSHAIR, motionProps } from '../components/ui/chartMotion';

interface Deal { no: string; name: string; value: number; customerName: string; stage: string; expectedCloseDate: string | null; probability: number; }
interface Expense { no: string; name: string; subject: string; transactionDate: string | null; total: number; status: string; }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PIE_COLORS = ['#1E88E5', '#67C587', '#FFB74D', '#E5484D', '#42A5F5', '#9575CD'];
// chart axis / tooltip + export keep their original formatting; on-screen values use the shared formatters
const bahtM = (n: number) => (n >= 1e6 ? `THB ${(n / 1e6).toFixed(1)}M` : `THB ${Math.round(n).toLocaleString()}`);
const moneyShort = (n: number) => formatMoneyShort(Number(n || 0));
const baht = (n: number) => `THB ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const daysBetween = (d: string) => Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);

function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h5" fontWeight={800} sx={{ color: color ?? 'text.primary', mt: 0.5 }}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Paper>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3, height: '100%' }}>
      <Typography fontWeight={700} mb={1.5}>{title}</Typography>
      {children}
    </Paper>
  );
}

export default function VenioInsightsPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const [d, e] = await Promise.all([
        api.get<{ deals: Deal[] }>('/venio/deals'),
        api.get<{ expenses: Expense[] }>('/venio/expenses'),
      ]);
      setDeals(d.data.deals ?? []);
      setExpenses(e.data.expenses ?? []);
    } catch (er) { setErr(errMsg(er)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pipeline = useMemo(() => deals.reduce((s, d) => s + (d.value || 0), 0), [deals]);
  const expenseTotal = useMemo(() => expenses.reduce((s, e) => s + (e.total || 0), 0), [expenses]);

  const dealsByMonth = useMemo(() => {
    const m = MONTHS.map((name) => ({ name, value: 0, count: 0 }));
    for (const d of deals) {
      if (!d.expectedCloseDate) continue;
      const dt = new Date(d.expectedCloseDate);
      if (isNaN(dt.getTime())) continue;
      m[dt.getMonth()].value += d.value || 0;
      m[dt.getMonth()].count += 1;
    }
    return m;
  }, [deals]);

  const expenseByStatus = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of expenses) map.set(e.status || '—', (map.get(e.status || '—') || 0) + (e.total || 0));
    return [...map.entries()].map(([name, value]) => ({ name, value }));
  }, [expenses]);

  const topDeals = useMemo(() => [...deals].sort((a, b) => b.value - a.value).slice(0, 8), [deals]);

  const atRisk = useMemo(
    () => deals
      .filter((d) => d.expectedCloseDate && new Date(d.expectedCloseDate).getTime() < Date.now())
      .map((d) => ({ ...d, overdue: daysBetween(d.expectedCloseDate!) }))
      .sort((a, b) => b.overdue - a.overdue)
      .slice(0, 12),
    [deals],
  );

  useRegisterExport(
    {
      title: 'Venio Insights · Top Deals by Value',
      columns: ['Deal No.', 'Deal Name', 'Customer', 'Stage', 'Value', 'Expected Close', 'Probability (%)'],
      rows: topDeals.map((d) => [d.no, d.name, d.customerName, d.stage, baht(d.value), d.expectedCloseDate ? new Date(d.expectedCloseDate).toLocaleDateString('th-TH') : '—', Math.round(d.probability)]),
    },
    [topDeals],
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <InsightsIcon sx={{ color: 'primary.main' }} />
          <Typography variant="h5" fontWeight={800}>Venio Insights</Typography>
        </Stack>
        <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </Stack>

      {err && <LoadError what="Venio insights" error={err} onRetry={load} />}
      {loading && <CardSkeleton count={4} height={110} />}

      {!loading && !err && deals.length === 0 && expenses.length === 0 && (
        <EmptyState title="No Venio data yet" message="Insights appear once deals or expenses are synced from Venio. Press Refresh to check again."
          onCreate={load} createLabel="Refresh" />
      )}

      {!loading && !err && (deals.length > 0 || expenses.length > 0) && (
        <>
          <Grid container spacing={2} mb={2}>
            <Grid item xs={6} md={3}><Kpi label="Total Deals" value={String(deals.length)} color="#1565C0" /></Grid>
            <Grid item xs={6} md={3}><Kpi label="Pipeline Value" value={moneyShort(pipeline)} sub={formatMoney(pipeline)} color="#2e7d32" /></Grid>
            <Grid item xs={6} md={3}><Kpi label="Avg Deal Value" value={moneyShort(deals.length ? pipeline / deals.length : 0)} color="#7c6ff0" /></Grid>
            <Grid item xs={6} md={3}><Kpi label="Total Expense" value={moneyShort(expenseTotal)} sub={`${expenses.length} items`} color="#ed6c02" /></Grid>
          </Grid>

          <Grid container spacing={2} mb={2}>
            <Grid item xs={12} md={8}>
              <Panel title="Deal Value by Expected Close Month">
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={dealsByMonth} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EEF3F8" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#7B8794' }} />
                    <YAxis tickFormatter={(v) => bahtM(v)} tick={{ fontSize: 11, fill: '#7B8794' }} width={60} />
                    <Tooltip cursor={CROSSHAIR} formatter={(v: any) => baht(Number(v) || 0)} />
                    <Bar {...motionProps(0)} dataKey="value" fill="#1E88E5" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </Panel>
            </Grid>
            <Grid item xs={12} md={4}>
              <Panel title="Expense by Status">
                {expenseByStatus.length === 0 ? (
                  <Box sx={{ py: 6, textAlign: 'center', color: 'text.secondary' }}>No data</Box>
                ) : (
                  <ResponsiveContainer width="100%" height={280}>
                    <PieChart>
                      <Pie {...motionProps(0)} data={expenseByStatus} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={2}>
                        {expenseByStatus.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                      </Pie>
                      <Tooltip formatter={(v: any) => baht(Number(v) || 0)} />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </Panel>
            </Grid>
          </Grid>

          <Grid container spacing={2}>
            <Grid item xs={12} md={5}>
              <Panel title="Top Deals by Value">
                <Table size="small">
                  <TableBody>
                    {topDeals.map((d, i) => (
                      <TableRow key={i}>
                        <TableCell sx={{ color: 'primary.main', fontWeight: 600, whiteSpace: 'nowrap' }}>{d.no}</TableCell>
                        <TableCell sx={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name || '—'}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{moneyShort(d.value)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Panel>
            </Grid>
            <Grid item xs={12} md={7}>
              <Panel title={`At-Risk Deals (past expected close) — ${atRisk.length}`}>
                {isMobile ? (
                  <Stack spacing={1}>
                    {atRisk.map((d, i) => (
                      <Paper key={i} variant="outlined" sx={{ p: 1.5 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                          <Typography variant="body2" fontWeight={700} sx={{ pr: 1 }}>{d.name || d.no}</Typography>
                          <Chip size="small" color="error" label={`${d.overdue}d`} />
                        </Stack>
                        <Stack spacing={0.5} mt={1}>
                          <Typography variant="caption" color="text.secondary">
                            Overdue (days): <Typography component="span" variant="caption" color="text.primary">{d.overdue}</Typography>
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Expected Close: <Typography component="span" variant="caption" color="text.primary">{formatDate(d.expectedCloseDate)}</Typography>
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Value: <Typography component="span" variant="caption" color="text.primary" fontWeight={700}>{moneyShort(d.value)}</Typography>
                          </Typography>
                        </Stack>
                      </Paper>
                    ))}
                  </Stack>
                ) : (
                <Box sx={{ overflowX: 'auto' }}>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Deal</TableCell>
                        <TableCell align="center">Overdue (days)</TableCell>
                        <TableCell>Expected Close</TableCell>
                        <TableCell align="right">Value</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {atRisk.map((d, i) => (
                        <TableRow key={i} hover>
                          <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {d.name || d.no}
                          </TableCell>
                          <TableCell align="center"><Chip size="small" color="error" label={d.overdue} /></TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(d.expectedCloseDate)}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{moneyShort(d.value)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
                )}
              </Panel>
            </Grid>
          </Grid>
        </>
      )}
    </Box>
  );
}
