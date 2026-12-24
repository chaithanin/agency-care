import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Grid, InputAdornment, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { api, errMsg } from '../api/client';
import { formatDate } from '../utils/format';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { TableSkeleton } from '../components/Skeletons';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import TablePager from '../components/TablePager';

interface Row {
  id: string; name: string; phone?: string | null; email?: string | null;
  owner_name?: string | null; customer_name?: string | null;
  data_source: string; original_created_at?: string | null; created_at?: string | null;
  activated_at?: string | null; status?: string | null;
}
interface SummaryPart { total: number; venio: number; excel: number; zoho?: number; unassigned: number; activated: number }
type Summary = Record<'customers' | 'deals' | 'agencies', SummaryPart>;

const SOURCE_LABEL: Record<string, string> = {
  venio_import: 'Venio', excel_import: 'Excel', zoho_import: 'Zoho', unknown_import: 'Unknown source', system: 'Created in system',
};
const TABS = [
  { k: '', l: 'All' }, { k: 'venio', l: 'Venio' }, { k: 'excel', l: 'Excel' }, { k: 'zoho', l: 'Zoho' },
  { k: 'unassigned', l: 'Not assigned yet' }, { k: 'activated', l: 'Brought back into use' },
];
const NO_ROWS: Row[] = [];

export default function LegacyDataPage() {
  const [type, setType] = usePageState<'customers' | 'deals'>('legacy.type', 'customers');
  const [tab, setTab] = usePageState('legacy.tab', '');
  const [search, setSearch] = usePageState('legacy.q', '');
  const [sum, setSum] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const [rowsError, setRowsError] = useState('');

  const loadSummary = useCallback(() => {
    api.get<Summary>('/legacy/summary').then((r) => setSum(r.data)).catch((e) => setErr(errMsg(e)));
  }, []);
  const loadRows = useCallback(() => {
    setRows(null); setRowsError('');
    const params: Record<string, string> = { type };
    if (tab === 'venio' || tab === 'excel' || tab === 'zoho') params.source = tab;
    if (tab === 'unassigned' || tab === 'activated') params.assigned = tab;
    if (search.trim()) params.search = search.trim();
    api.get<Row[]>('/legacy/records', { params }).then((r) => setRows(r.data)).catch((e) => { setRows([]); setRowsError(errMsg(e)); });
  }, [type, tab, search]);
  const pg = usePagination(rows ?? NO_ROWS, 'legacy-records');

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => { const t = setTimeout(loadRows, search ? 350 : 0); return () => clearTimeout(t); }, [loadRows, search]);

  const part = sum ? (type === 'customers' ? sum.customers : sum.deals) : null;
  const BOXES = [
    { l: 'All legacy records', v: part?.total, c: '#475569' },
    { l: 'From Venio', v: part?.venio, c: '#2563EB' },
    { l: 'From Excel', v: part?.excel, c: '#16A34A' },
    { l: 'From Zoho', v: part?.zoho, c: '#7C3AED' },
    { l: 'No one responsible yet', v: part?.unassigned, c: '#EA580C' },
  ];

  return (
    <Box>
      <Typography variant="h5" fontWeight={800}>Legacy customer data</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Records imported from Venio, Excel and Zoho — kept here for search and reference only.
        They do not appear in Customers or Deals, and they are not counted in any report.
      </Typography>

      {err && <Alert severity="error" sx={{ mb: 2 }}>{err}</Alert>}

      <ToggleButtonGroup exclusive size="small" value={type} onChange={(_, v) => v && setType(v)} sx={{ mb: 2 }}>
        <ToggleButton value="customers" sx={{ px: 3, fontWeight: 700 }}>Customers</ToggleButton>
        <ToggleButton value="deals" sx={{ px: 3, fontWeight: 700 }}>Deals</ToggleButton>
      </ToggleButtonGroup>

      {/* 4 กล่องสรุป */}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        {BOXES.map((b) => (
          <Grid item xs={6} md={12 / 5} key={b.l}>
            <Paper variant="outlined" sx={{ p: 2, textAlign: 'center', borderTop: `4px solid ${b.c}` }}>
              <Typography variant="h4" fontWeight={800} sx={{ color: b.c }}>{b.v ?? '—'}</Typography>
              <Typography variant="caption" color="text.secondary">{b.l}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>
      <Alert severity="info" sx={{ mb: 2 }}>
        These numbers are for checking the migration only — they are never included in sales reports.
      </Alert>

      {/* Tabs */}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        {TABS.map((t) => (
          <Button key={t.k} variant={tab === t.k ? 'contained' : 'outlined'} onClick={() => setTab(t.k)}
            sx={{ textTransform: 'none', fontWeight: 700 }}>{t.l}</Button>
        ))}
      </Stack>

      <TextField fullWidth size="small" value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder={type === 'customers' ? 'Search by name, phone or email' : 'Search by booking number or customer'}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> }} sx={{ mb: 2 }} />

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        {rowsError ? <Box sx={{ px: 2, py: 0.5 }}><LoadError what="legacy records" error={rowsError} onRetry={loadRows} /></Box> : (
          <>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>{type === 'customers' ? 'Customer' : 'Deal'}</TableCell>
                <TableCell>Source</TableCell>
                <TableCell>Previous owner</TableCell>
                <TableCell>Original date</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {!rows && <TableSkeleton cols={5} />}
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{r.name || r.customer_name || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[r.phone, r.email].filter(Boolean).join(' · ') || r.customer_name || ''}
                    </Typography>
                  </TableCell>
                  <TableCell><Chip size="small" label={SOURCE_LABEL[r.data_source] ?? r.data_source} /></TableCell>
                  <TableCell>
                    <Typography variant="body2">{r.owner_name || 'Not found'}</Typography>
                  </TableCell>
                  <TableCell>{formatDate(r.original_created_at || r.created_at)}</TableCell>
                  <TableCell>
                    {r.activated_at
                      ? <Chip size="small" color="success" label="Brought back into use" />
                      : <Chip size="small" variant="outlined" label="Legacy record" />}
                  </TableCell>
                </TableRow>
              ))}
              {rows && rows.length === 0 && (
                <TableRow><TableCell colSpan={5} sx={{ p: 0 }}>
                  {tab || search.trim()
                    ? <EmptyState title="No matching legacy records" message="Nothing matches this tab or search. Try All, or clear the search." />
                    : <EmptyState title="No legacy records yet" message="Run the backfill to tag imported data." />}
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
          </>
        )}
      </Paper>
    </Box>
  );
}
