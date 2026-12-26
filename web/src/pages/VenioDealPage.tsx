import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, LinearProgress, Paper, Stack,
  Table, TableBody, TableCell, TableHead, TableRow, Typography, TextField, InputAdornment,
  MenuItem, useMediaQuery, IconButton, Tooltip,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import SaveAltIcon from '@mui/icons-material/SaveAlt';
import SearchIcon from '@mui/icons-material/Search';
import HandshakeIcon from '@mui/icons-material/Handshake';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import AddTaskIcon from '@mui/icons-material/AddTask';
import { api, errMsg } from '../api/client';
import { useRegisterExport } from '../context/ExportContext';
import { openDealSummaryReport } from '../utils/saleReports';
import CreateWorkflowDialog from '../components/CreateWorkflowDialog';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import { ListSkeleton, TableSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import { formatDate, formatMoney } from '../utils/format';
import { usePageState } from '../hooks/usePageState';

interface Deal {
  no: string;
  name: string;
  value: number;
  customerName: string;
  customerCode?: string;
  seller?: string;
  stage: string;
  expectedCloseDate: string | null;
  probability: number;
  notes: string;
  interest?: string | null; // โครงการที่สนใจ (จาก Booking)
  unit?: string | null;     // เลขห้อง (จาก Booking)
}

const money = (n: number) => formatMoney(Number(n || 0));
const fmtDate = (d?: string | null) => formatDate(d);
// Export (CSV/PDF via ExportContext) keeps its original number/date formatting
const exportMoney = (n: number) => `THB ${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const exportDate = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';

function Kpi({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Paper sx={{ p: 2, borderRadius: 3 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h6" fontWeight={800} sx={{ color: color ?? 'text.primary' }}>{value}</Typography>
    </Paper>
  );
}

export default function VenioDealPage() {
  const isMobile = useMediaQuery('(max-width:600px)');
  const [rows, setRows] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [q, setQ] = usePageState('venioDeals.q', '');
  const [dateFrom, setDateFrom] = usePageState('venioDeals.from', '');
  const [dateTo, setDateTo] = usePageState('venioDeals.to', '');
  const [stageFilter, setStageFilter] = usePageState<string[]>('venioDeals.stages', []); // เลือกได้หลาย stage พร้อมกัน (สเปก)
  const [pageSize, setPageSize] = usePageState<number | 'all'>('venioDeals.pageSize', 20);
  // สร้าง task/workflow บน deal (docx 80) — resolve agency จาก customerCode
  const [wfDeal, setWfDeal] = useState<Deal | null>(null);
  const [agencyByCode, setAgencyByCode] = useState<Record<string, string>>({});
  type AgencyPicker = { items: { id: string; code: string }[]; total: number; truncated: boolean };
  useEffect(() => {
    // `/agencies/picker` rather than `/agencies`: this needs code → id and nothing else, and the
    // full list reads a 121-column row plus a join per agency. The `take: 5000` that used to be
    // here was read by nothing — the server takes `limit`, and capped at 500 — so this was quietly
    // asking for every row anyway.
    api.get<AgencyPicker>('/agencies/picker')
      .then((r) => {
        const m: Record<string, string> = {};
        for (const a of (r.data?.items ?? [])) if (a.code) m[a.code.trim().toUpperCase()] = a.id;
        setAgencyByCode(m);
      }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const { data } = await api.get<{ scopeReady: boolean; deals: Deal[] }>('/venio/deals');
      setRows(data.deals ?? []);
    } catch (e) { setErr(errMsg(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState('');
  const doImport = async () => {
    setImporting(true); setImportMsg('');
    try {
      const { data } = await api.post<{ total: number; upserted: number; linkedToAgency: number; skipped: number }>('/venio/import-deals');
      setImportMsg(`Imported ${data.upserted} deals to DB (linked to agency: ${data.linkedToAgency}, skipped: ${data.skipped})`);
    } catch (e) { toast.error(errMsg(e)); }
    finally { setImporting(false); }
  };

  // Multi-word search (deal name/customer/agency/stage/deal no.) + expected close date range
  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (words.length) {
        const hay = [r.no, r.name, r.customerName, r.customerCode, r.seller, r.stage, r.notes].filter(Boolean).join(' ').toLowerCase();
        if (!words.every((w) => hay.includes(w))) return false;
      }
      if (dateFrom && (!r.expectedCloseDate || r.expectedCloseDate.slice(0, 10) < dateFrom)) return false;
      if (dateTo && (!r.expectedCloseDate || r.expectedCloseDate.slice(0, 10) > dateTo)) return false;
      if (stageFilter.length && !stageFilter.includes(r.stage)) return false;
      return true;
    });
  }, [rows, q, dateFrom, dateTo, stageFilter]);

  // stage ที่มีอยู่จริงในข้อมูล — ไม่ hardcode เผื่อ Venio เพิ่ม stage ใหม่
  const stageOptions = useMemo(
    () => [...new Set(rows.map((r) => r.stage).filter(Boolean))].sort(),
    [rows],
  );

  const totalValue = filtered.reduce((s, r) => s + (r.value || 0), 0);
  const avgProb = filtered.length ? Math.round(filtered.reduce((s, r) => s + (r.probability || 0), 0) / filtered.length) : 0;

  // How many rows to display (10/20/30/50/100/all)
  const visible = useMemo(() => (pageSize === 'all' ? filtered : filtered.slice(0, pageSize)), [filtered, pageSize]);

  useRegisterExport(
    {
      title: 'Deals (Venio)',
      columns: ['Deal No.', 'Deal Name (Customer)', 'Agency', 'Seller', 'Stage', 'Value', 'Expected Close', 'Probability (%)'],
      rows: filtered.map((r) => [r.no, r.name, r.customerName, r.seller ?? '', r.stage, exportMoney(r.value), exportDate(r.expectedCloseDate), Math.round(r.probability)]),
    },
    [filtered],
  );

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <HandshakeIcon sx={{ color: 'primary.main' }} />
          <Typography variant="h5" fontWeight={800}>Deals (Venio)</Typography>
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="contained" startIcon={<PictureAsPdfIcon />} onClick={() => openDealSummaryReport(filtered, { subtitle: `Total ${filtered.length} deals` })} disabled={loading || !filtered.length}>Deal Summary PDF</Button>
          <Button size="small" variant="outlined" color="secondary" startIcon={importing ? <CircularProgress size={14} /> : <SaveAltIcon />} onClick={doImport} disabled={importing || loading}>
            {importing ? 'Importing…' : 'Import to DB'}
          </Button>
          <Button size="small" variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
        </Stack>
      </Stack>

      {importMsg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setImportMsg('')}>{importMsg}</Alert>}
      {err && <LoadError what="Venio deals" error={err} onRetry={load} />}

      <Stack direction="row" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <TextField size="small" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 300, flex: 1 }}
          placeholder="Search multiple words — deal name / customer / agency / stage / deal no."
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
        <TextField size="small" type="date" label="Close from" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField size="small" type="date" label="To" value={dateTo} onChange={(e) => setDateTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField select size="small" label="Stage" value={stageFilter} sx={{ minWidth: 180 }}
          SelectProps={{
            multiple: true,
            renderValue: (s: any) => (s as string[]).length ? (s as string[]).join(', ') : 'All stages',
            displayEmpty: true,
          }}
          onChange={(e) => setStageFilter(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}>
          {stageOptions.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </TextField>
        <TextField
          select size="small" label="Show" sx={{ minWidth: 110 }}
          value={String(pageSize)}
          onChange={(e) => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
        >
          {['10', '20', '30', '50', '100'].map((n) => (
            <MenuItem key={n} value={n}>{n}</MenuItem>
          ))}
          <MenuItem value="all">All</MenuItem>
        </TextField>
      </Stack>

      <Grid container spacing={2} mb={2}>
        <Grid item xs={6} md={3}><Kpi label="Deals (filtered)" value={String(filtered.length)} color="#1565C0" /></Grid>
        <Grid item xs={6} md={3}><Kpi label="Total Value" value={money(totalValue)} color="#2e7d32" /></Grid>
        <Grid item xs={6} md={3}><Kpi label="Avg Close Probability" value={`${avgProb}%`} color="#ed6c02" /></Grid>
        <Grid item xs={6} md={3}><Kpi label="Avg Value / Deal" value={money(filtered.length ? totalValue / filtered.length : 0)} /></Grid>
      </Grid>

      <Paper sx={{ borderRadius: 4, overflow: 'hidden' }}>
        <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Typography fontWeight={700}>Deals (showing {visible.length} of {filtered.length}{filtered.length !== rows.length ? ` · ${rows.length} total` : ''})</Typography>
        </Box>
        {loading ? (
          isMobile ? <ListSkeleton rows={5} /> : <Table size="small"><TableBody><TableSkeleton cols={9} /></TableBody></Table>
        ) : err ? null : filtered.length === 0 ? (
          rows.length ? (
            <EmptyState title="No matching deals" message="Nothing matches this search, date range or stage. Try clearing the filters."
              onCreate={() => { setQ(''); setDateFrom(''); setDateTo(''); setStageFilter([]); }} createLabel="Clear filters" />
          ) : (
            <EmptyState title="No Venio deals yet" message="Deals synced from Venio appear here. Press Refresh to check again." onCreate={load} createLabel="Refresh" />
          )
        ) : isMobile ? (
          <Stack spacing={1} sx={{ p: 1.5 }}>
            {visible.map((r, i) => (
              <Paper key={`${r.no}-${i}`} variant="outlined" sx={{ p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                  <Box>
                    <Typography variant="body2" fontWeight={700} sx={{ color: 'primary.main' }}>{r.no || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block">{r.name || '—'}</Typography>
                  </Box>
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    {r.stage && <Chip size="small" label={r.stage} variant="outlined" />}
                    <Tooltip title="Create task / workflow">
                      <IconButton size="small" color="primary" aria-label="Create task / workflow" onClick={() => setWfDeal(r)}><AddTaskIcon fontSize="small" /></IconButton>
                    </Tooltip>
                  </Stack>
                </Stack>
                <Stack spacing={0.5} mt={1}>
                  <Typography variant="caption" color="text.secondary">
                    Agency: <Typography component="span" variant="caption" color="text.primary">{r.customerName || '—'}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {/* Venio's seller name, matched to our staff by name: a face only when one person has it */}
                    Seller: {r.seller ? <StaffName inline name={r.seller} variant="caption" size={16} color="text.primary" /> : <Typography component="span" variant="caption" color="text.primary">—</Typography>}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Value: <Typography component="span" variant="caption" color="text.primary" fontWeight={700}>{money(r.value)}</Typography>
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Expected Close: <Typography component="span" variant="caption" color="text.primary">{fmtDate(r.expectedCloseDate)}</Typography>
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption" color="text.secondary">Probability:</Typography>
                    <LinearProgress variant="determinate" value={Math.min(100, r.probability)} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                    <Typography variant="caption" fontWeight={700}>{Math.round(r.probability)}%</Typography>
                  </Box>
                </Stack>
              </Paper>
            ))}
          </Stack>
        ) : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Deal No.</TableCell>
                  <TableCell>Deal Name (Customer)</TableCell>
                  <TableCell>Agency</TableCell>
                  <TableCell>Seller</TableCell>
                  <TableCell>Stage</TableCell>
                  <TableCell align="right">Value</TableCell>
                  <TableCell>Expected Close</TableCell>
                  <TableCell sx={{ width: 130 }}>Probability</TableCell>
                  <TableCell align="center">Task</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visible.map((r, i) => (
                  <TableRow key={`${r.no}-${i}`} hover>
                    <TableCell sx={{ color: 'primary.main', fontWeight: 600, whiteSpace: 'nowrap' }}>{r.no || '—'}</TableCell>
                    <TableCell>{r.name || '—'}</TableCell>
                    <TableCell>{r.customerName || '—'}</TableCell>
                    <TableCell><StaffName name={r.seller} /></TableCell>
                    <TableCell>{r.stage ? <Chip size="small" label={r.stage} variant="outlined" /> : '—'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 700 }}>{money(r.value)}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.expectedCloseDate)}</TableCell>
                    <TableCell>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <LinearProgress variant="determinate" value={Math.min(100, r.probability)} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
                        <Typography variant="caption" fontWeight={700}>{Math.round(r.probability)}%</Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="center">
                      <Tooltip title="Create task / workflow for this deal">
                        <IconButton size="small" color="primary" aria-label="Create task / workflow for this deal" onClick={() => setWfDeal(r)}><AddTaskIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      {wfDeal && (
        <CreateWorkflowDialog
          entityType="deal"
          entityId={wfDeal.no}
          entityName={`${wfDeal.name}${wfDeal.customerName ? ` (${wfDeal.customerName})` : ''}`}
          agencyId={wfDeal.customerCode ? agencyByCode[wfDeal.customerCode.trim().toUpperCase()] : undefined}
          agencyName={wfDeal.customerName || undefined}
          onClose={() => setWfDeal(null)}
          onCreated={() => setWfDeal(null)}
        />
      )}
    </Box>
  );
}
