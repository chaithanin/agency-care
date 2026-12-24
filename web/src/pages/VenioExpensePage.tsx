import { useEffect, useState, useCallback } from 'react';
import {
  Alert, Box, Button, Chip, Paper, Stack, Table, TableBody,
  TableCell, TableHead, TableRow, TextField, Typography, useMediaQuery,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import { api, errMsg } from '../api/client';
import { useRegisterExport } from '../context/ExportContext';
import EmptyState from '../components/EmptyState';
import SearchField, { useTextFilter } from '../components/SearchField';
import LoadError from '../components/LoadError';
import TablePager from '../components/TablePager';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { formatDateTime, formatMoney } from '../utils/format';

interface Expense {
  no: string;
  name: string;
  position: string;
  subject: string;
  transactionDate: string | null;
  description: string;
  total: number;
  status: string;
}

const money = (n: number) => formatMoney(Number(n || 0), 2);
const fmtDate = (d?: string | null) => formatDateTime(d);
// Export (CSV/PDF via ExportContext) keeps its original number/date formatting
const exportMoney = (n: number) => `THB ${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const exportDate = (d?: string | null) =>
  d ? new Date(d).toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

const statusColor = (s: string): 'success' | 'warning' | 'error' | 'default' => {
  const t = (s || '').toLowerCase();
  if (t.includes('approve') || t.includes('paid') || t.includes('อนุมัติ')) return 'success';
  if (t.includes('pending') || t.includes('รอ')) return 'warning';
  if (t.includes('reject') || t.includes('cancel') || t.includes('ปฏิเสธ')) return 'error';
  // Note: Thai keywords above are matched against backend-provided status values; kept intentionally.
  return 'default';
};

export default function VenioExpensePage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const now = new Date();
  const [from, setFrom] = usePageState('venioExpense.from', `${now.getFullYear()}-01-01`);
  const [to, setTo] = usePageState('venioExpense.to', `${now.getFullYear()}-12-31`);
  const [rows, setRows] = useState<Expense[]>([]);
  const [scopeReady, setScopeReady] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const { data } = await api.get<{ scopeReady: boolean; expenses: Expense[] }>('/venio/expenses', { params: { from, to } });
      setRows(data.expenses ?? []);
      setScopeReady(data.scopeReady);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  // Filtering before paging, and the count, the total and the export all read the filtered list:
  // a header saying "Items (180) Total 2.4M" above four visible rows would describe a different
  // list from the one on screen.
  const { query, setQuery, filter, active: searching } = useTextFilter<Expense>(
    (r) => [r.no, r.name, r.position, r.subject, r.description, r.status], '', 'venioExpense.q',
  );
  const shown = filter(rows);
  const total = shown.reduce((s, r) => s + (r.total || 0), 0);
  const pg = usePagination(shown, 'venio-expenses');

  useRegisterExport(
    {
      title: `Expense (Venio) ${from} → ${to}`,
      columns: ['No.', 'Name', 'Position', 'Subject', 'Transaction Date', 'Description', 'Total', 'Status'],
      rows: shown.map((r) => [r.no, r.name, r.position, r.subject, exportDate(r.transactionDate), r.description, exportMoney(r.total), r.status]),
    },
    [shown, from, to],
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <ReceiptLongIcon sx={{ color: 'primary.main' }} />
          <Typography variant="h5" fontWeight={800}>Expenses (Venio)</Typography>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
          <SearchField value={query} onChange={setQuery}
            placeholder="Search no., name, subject or status" width={300} />
          <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Load</Button>
        </Stack>
      </Stack>

      {err && <LoadError what="Venio expenses" error={err} onRetry={load} />}

      {scopeReady === false && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Connected to Venio successfully, but the API client does not yet have permission to view Expense data (endpoint returns 204 — scope is by CompanyId).
          Ask Venio to grant access for Client ID <b>d88edf99-…58f7</b> (CompanyId 50001838) and the data will appear automatically.
        </Alert>
      )}

      <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
        <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography fontWeight={700}>
            Items ({shown.length}{searching ? ` of ${rows.length}` : ''})
          </Typography>
          <Typography variant="body2" color="text.secondary">Total <b>{money(total)}</b></Typography>
        </Box>
        {loading ? (
          isMobile ? <ListSkeleton rows={5} /> : <Table size="small"><TableBody><TableSkeleton cols={7} /></TableBody></Table>
        ) : err ? null : rows.length === 0 ? (
          <EmptyState title="No Venio expenses in this range" message="Try a wider From / To date range, then press Load." />
        ) : shown.length === 0 ? (
          // There ARE expenses in the range; none match the text. Widening the dates would not help.
          <EmptyState title={`No expense matches “${query}”`}
            message="The search looks at number, name, position, subject, description and status." />
        ) : isMobile ? (
          <>
          <Stack spacing={1} sx={{ p: 1.5 }}>
            {pg.pageRows.map((r, i) => (
              <Paper key={`${r.no}-${i}`} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box>
                    <Typography variant="body2" fontWeight={700} sx={{ color: 'primary.main' }}>{r.no || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">{r.name || '—'}</Typography>
                    {r.position && <Typography variant="caption" color="text.secondary" display="block">{r.position}</Typography>}
                  </Box>
                  {r.status && <Chip size="small" label={r.status} color={statusColor(r.status)} variant="outlined" />}
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">
                    Subject: <Typography component="span" variant="caption" color="text.primary">{r.subject || '—'}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Transaction Date: <Typography component="span" variant="caption" color="text.primary">{fmtDate(r.transactionDate)}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Description: <Typography component="span" variant="caption" color="text.primary">{r.description || '—'}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Total Expenses: <Typography component="span" variant="caption" color="text.primary" fontWeight={700}>{money(r.total)}</Typography>
                  </Typography>
                </Stack>
              </Paper>
            ))}
          </Stack>
          <TablePager {...pg.pager} />
          </>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>No.</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell>Subject</TableCell>
                  <TableCell>Transaction Date</TableCell>
                  <TableCell>Description</TableCell>
                  <TableCell align="right">Total Expenses</TableCell>
                  <TableCell align="center">Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pg.pageRows.map((r, i) => (
                  <TableRow key={`${r.no}-${i}`} hover>
                    <TableCell sx={{ color: 'primary.main', fontWeight: 600, whiteSpace: 'nowrap' }}>{r.no || '—'}</TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.name || '—'}</Typography>
                      {r.position && <Typography variant="caption" color="text.secondary">{r.position}</Typography>}
                    </TableCell>
                    <TableCell>{r.subject || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.transactionDate)}</TableCell>
                    <TableCell>{r.description || '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{money(r.total)}</TableCell>
                    <TableCell align="center">
                      {r.status ? <Chip size="small" label={r.status} color={statusColor(r.status)} variant="outlined" /> : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePager {...pg.pager} />
          </Box>
        )}
      </Paper>
    </Box>
  );
}
