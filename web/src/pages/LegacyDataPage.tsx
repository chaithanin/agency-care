import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, InputAdornment, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { api, errMsg } from '../api/client';

interface Row {
  id: string; name: string; phone?: string | null; email?: string | null;
  owner_name?: string | null; customer_name?: string | null;
  data_source: string; original_created_at?: string | null; created_at?: string | null;
  activated_at?: string | null; status?: string | null;
}
interface SummaryPart { total: number; venio: number; excel: number; unassigned: number; activated: number }
type Summary = Record<'customers' | 'deals' | 'agencies', SummaryPart>;

const SOURCE_LABEL: Record<string, string> = {
  venio_import: 'Venio', excel_import: 'Excel', unknown_import: 'Unknown source', system: 'Created in system',
};
const TABS = [
  { k: '', l: 'All' }, { k: 'venio', l: 'Venio' }, { k: 'excel', l: 'Excel' },
  { k: 'unassigned', l: 'Not assigned yet' }, { k: 'activated', l: 'Brought back into use' },
];
const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export default function LegacyDataPage() {
  const [type, setType] = useState<'customers' | 'deals'>('customers');
  const [tab, setTab] = useState('');
  const [search, setSearch] = useState('');
  const [sum, setSum] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');

  const loadSummary = useCallback(() => {
    api.get<Summary>('/legacy/summary').then((r) => setSum(r.data)).catch((e) => setErr(errMsg(e)));
  }, []);
  const loadRows = useCallback(() => {
    setRows(null);
    const params: Record<string, string> = { type };
    if (tab === 'venio' || tab === 'excel') params.source = tab;
    if (tab === 'unassigned' || tab === 'activated') params.assigned = tab;
    if (search.trim()) params.search = search.trim();
    api.get<Row[]>('/legacy/records', { params }).then((r) => setRows(r.data)).catch(() => setRows([]));
  }, [type, tab, search]);

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => { const t = setTimeout(loadRows, search ? 350 : 0); return () => clearTimeout(t); }, [loadRows, search]);

  const part = sum ? (type === 'customers' ? sum.customers : sum.deals) : null;
  const BOXES = [
    { l: 'All legacy records', v: part?.total, c: '#475569' },
    { l: 'From Venio', v: part?.venio, c: '#2563EB' },
    { l: 'From Excel', v: part?.excel, c: '#16A34A' },
    { l: 'No one responsible yet', v: part?.unassigned, c: '#EA580C' },
  ];

  return (
    <Box>
      <Typography variant="h5" fontWeight={800}>Legacy customer data</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Records imported from Venio and Excel — kept here for search and reference only.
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
          <Grid item xs={6} md={3} key={b.l}>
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
        {!rows ? <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box> : (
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
              {rows.map((r) => (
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
                  <TableCell>{fmtDate(r.original_created_at || r.created_at)}</TableCell>
                  <TableCell>
                    {r.activated_at
                      ? <Chip size="small" color="success" label="Brought back into use" />
                      : <Chip size="small" variant="outlined" label="Legacy record" />}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length === 0 && (
                <TableRow><TableCell colSpan={5}>
                  <Typography variant="body2" color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                    No legacy records yet. Run the backfill to tag imported data.
                  </Typography>
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        )}
      </Paper>
    </Box>
  );
}
