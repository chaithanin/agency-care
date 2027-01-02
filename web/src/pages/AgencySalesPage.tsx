import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import HistoryIcon from '@mui/icons-material/History';
import KeyboardArrowDown from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowRight from '@mui/icons-material/KeyboardArrowRight';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { api, errMsg } from '../api/client';
import { TableSkeletonBlock } from '../components/Skeletons';
import LoadError from '../components/LoadError';
import { RowNoCell, RowNoHead } from '../components/RowNo';
import EmptyState from '../components/EmptyState';
import SearchField from '../components/SearchField';
import { useDebounced } from '../hooks/useDebounced';
import { usePageState } from '../hooks/usePageState';
import { toast } from '../components/toast';
import { confirmAction } from '../components/confirm';
import { exportCsv } from '../utils/csvExport';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import SyncIcon from '@mui/icons-material/Sync';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt';
import MangoCustomerDialog from '../components/MangoCustomerDialog';
import MangoLinkDialog from '../components/MangoLinkDialog';
import AgencyBulkActions from '../components/agency/AgencyBulkActions';
import { inListOrder, mayActOnAgencies } from '../utils/agencyBulk';
import type { BulkAgency } from '../components/agency/BulkPlansDialog';
import { useRowSelection } from '../hooks/useRowSelection';
import { useAuth } from '../auth/AuthContext';
import { ExportOnly } from '../auth/exportAccess';

interface RegisterPreview {
  linkedAgencies: number;
  changes: number;
  plan: {
    agency: { id: string; code: string; name: string };
    before: Record<string, unknown>;
    after: { totalUnitsSold?: number; lastSaleDate?: string; sellsOurProjects?: boolean; mainProjects?: string[] };
  }[];
}
interface CustomersPreview { alreadyLinked: number; found: number; sameNameTwice: string[]; toCreate: number; sample: string[] }

/**
 * Agency Sales — which agencies sold for us, when, and how many units (owner, 2026-11-20).
 *
 * The figures are the Mango sales report, uploaded here one project at a time. The server reads
 * the file, decides every number and the definition (api/src/agency-sales); this page counts
 * nothing itself, so its totals cannot drift from the server's.
 *
 * Managers and admins only — the rows carry prices, payments and customer names. The tab is
 * hidden from everyone else and the API refuses them too.
 */

type Link =
  | { status: 'linked'; agency: { id: string; code: string; name: string }; manual?: boolean }
  | { status: 'ambiguous'; count: number }
  | { status: 'not_found' };

interface Line {
  agentCode: string; name: string; link: Link | null; projects: string[];
  units: number; bookings: number; cancelled: number; firstSale: string; lastSale: string; value: number;
}
interface Imported { id: string; project: string; fileName: string; rows: number; units: number; uploadedAt: string; uploadedByName: string | null }
interface Summary {
  definition: string;
  /** Set when the page searched: what it reads, and how many bookings there were before it. */
  search: { q: string; basis: string; of: number } | null;
  imports: Imported[];
  years: number[];
  totals: { agencies: number; units: number; bookings: number; cancelled: number; value: number };
  lines: Line[];
}
interface Booking {
  id: string; rowNo: number; project: string; building: string | null; unit: string; units: number; agentName: string | null;
  customerName: string | null; customerType: string | null; unitStatus: string | null; bookDate: string;
  contractDate: string | null; transferDate: string | null; price: number; saleStaff: string | null;
  paidAmount: number | null; cancelStatus: string | null; originalUnit: string | null;
}
interface Preview {
  fileName: string;
  projects: { project: string; rows: number; units: number; firstSale: string; lastSale: string;
    current: { rows: number; units: number; uploadedAt: string; uploadedByName: string | null } | null }[];
}
interface ImportRow { id: string; project: string; fileName: string; rowCount: number; createdAt: string; uploadedByName: string | null; current: boolean }

const n = (v: number) => v.toLocaleString('en-US');
const money = (v: number | null | undefined) => (v == null ? '' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (ymd: string | null) => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
};

/**
 * A figure, and the way to the rows behind it: every tile opens the agency table it totals. The
 * search is the server's and narrows the bookings themselves (owner, 15 Dec #42), so the tiles,
 * the table and each line's bookings are the same found rows - the search stays on.
 */
function Stat({ label, value, hint, onClick }: { label: string; value: string; hint?: string; onClick: () => void }) {
  return (
    <Paper variant="outlined" component="button" type="button" onClick={onClick} aria-label={`${label}: ${value}. Show the agencies behind it`}
      sx={{ px: 2, py: 1.25, minWidth: 140, flex: '1 1 140px', textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit', bgcolor: 'background.paper', '&:hover': { borderColor: 'primary.main' } }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ letterSpacing: 0.4 }}>{label.toUpperCase()}</Typography>
      <Typography variant="h6" fontWeight={800} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
      {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
    </Paper>
  );
}

/** Where the Mango report is exported from (owner, 2026-11-20). Opens Mango; the person signs in there. */
const MANGO_REPORT_URL = 'https://chaithanin.mangoanywhere.com/production.re/RE_Report/RE_RPT_070429';

function RegisterChip({ link }: { link: Link | null }) {
  if (!link) return null;
  if (link.status === 'linked') {
    return link.manual ? <Chip size="small" variant="outlined" color="primary" label="Linked by hand" sx={{ ml: 1 }} /> : null;
  }
  if (link.status === 'ambiguous') {
    return (
      <Tooltip title="More than one agency in the register has this name, so the sales are not linked to either. Merging the duplicates links them.">
        <Chip size="small" color="warning" variant="outlined" label={`${link.count} in register with this name`} sx={{ ml: 1 }} />
      </Tooltip>
    );
  }
  return (
    <Tooltip title="No agency in the register has this name. Mango's agent codes are not stored in Agency Care, so the name is the only link.">
      <Chip size="small" variant="outlined" label="Not in register" sx={{ ml: 1 }} />
    </Tooltip>
  );
}

export default function AgencySalesPage() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = usePageState('agencySales.project', '');
  const [from, setFrom] = usePageState('agencySales.from', '');
  const [to, setTo] = usePageState('agencySales.to', '');
  const [q, setQ] = usePageState('agencySales.q', '');
  const [open, setOpen] = useState<string | null>(null);
  const [bookings, setBookings] = useState<Record<string, Booking[] | 'loading' | { error: string }>>({});
  const [preview, setPreview] = useState<{ file: File; data: Preview } | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<ImportRow[] | null>(null);
  // the Mango customer opened from a sale: a step of the history (owner, 2026-12-26: "if we click click and then want to go back send us to the back page we been")
  const [customer, setCustomer] = usePageState<string | null>('agencySales.customer', null, { step: true });
  const [linking, setLinking] = useState<{ agentCode: string; name: string } | null>(null);
  const [regPlan, setRegPlan] = useState<RegisterPreview | null>(null);
  const [custPlan, setCustPlan] = useState<CustomersPreview | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const unlink = async (l: Line) => {
    const ok = await confirmAction({ title: `Remove the link for ${l.name}?`, message: 'Its sales go back to being matched by name.', confirmLabel: 'Remove link' });
    if (!ok) return;
    try { await api.delete('/agency-sales/links', { params: { agent: l.agentCode } }); load(); } catch (e) { toast.error(errMsg(e)); }
  };
  const openRegister = () => {
    api.post<RegisterPreview>('/agency-sales/register/preview').then((r) => setRegPlan(r.data)).catch((e) => toast.error(errMsg(e)));
  };
  const applyRegister = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ updated: number }>('/agency-sales/register/apply');
      toast.success(`${n(r.data.updated)} agencies updated`);
      setRegPlan(null);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const openCustomers = () => {
    api.post<CustomersPreview>('/agency-sales/customers/preview').then((r) => setCustPlan(r.data)).catch((e) => toast.error(errMsg(e)));
  };
  const applyCustomers = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ created: number; linked: number }>('/agency-sales/customers/apply');
      toast.success(`${n(r.data.created)} customers added, ${n(r.data.linked)} linked to existing customers`);
      setCustPlan(null);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const tableRef = useRef<HTMLDivElement>(null);
  const showTable = () => { tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  // By agency or by seller, on the server (owner, 15 Dec #42), so the tiles follow the search.
  const query = useDebounced(q.trim(), 350);
  const params = useMemo(() => {
    const p = new URLSearchParams();
    if (project) p.set('project', project);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (query) p.set('q', query);
    return p;
  }, [project, from, to, query]);

  const load = useCallback(() => {
    setError(null);
    setBookings({});
    setOpen(null);
    api.get<Summary>(`/agency-sales?${params}`).then((r) => setData(r.data)).catch((e) => { setData(null); setError(errMsg(e)); });
  }, [params]);
  useEffect(() => { load(); }, [load]);

  const toggle = (code: string) => {
    if (open === code) { setOpen(null); return; }
    setOpen(code);
    if (bookings[code] && bookings[code] !== 'loading' && !('error' in (bookings[code] as object))) return;
    setBookings((b) => ({ ...b, [code]: 'loading' }));
    const p = new URLSearchParams(params);
    p.set('agent', code);
    api.get<Booking[]>(`/agency-sales/rows?${p}`)
      .then((r) => setBookings((b) => ({ ...b, [code]: r.data })))
      .catch((e) => setBookings((b) => ({ ...b, [code]: { error: errMsg(e) } })));
  };

  const pickFile = async (file?: File) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.post<Preview>('/agency-sales/preview', fd);
      setPreview({ file, data: r.data });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmUpload = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', preview.file);
      const r = await api.post<{ imports: { project: string; rows: number; units: number }[] }>('/agency-sales/upload', fd);
      toast.success(r.data.imports.map((i) => `${i.project}: ${n(i.rows)} bookings, ${n(i.units)} units`).join(' · '));
      setPreview(null);
      load();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const openHistory = () => {
    setHistory([]);
    api.get<ImportRow[]>('/agency-sales/imports').then((r) => setHistory(r.data)).catch((e) => { setHistory(null); toast.error(errMsg(e)); });
  };
  const removeImport = async (i: ImportRow) => {
    const ok = await confirmAction({
      title: 'Remove this upload?',
      message: `${i.project}, ${n(i.rowCount)} bookings, uploaded ${when(i.createdAt)}. ${i.current ? 'The upload before it for this project will show instead, or nothing if there is none.' : 'It is not the one showing, so the page does not change.'}`,
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/agency-sales/imports/${i.id}`);
      toast.success('Upload removed');
      openHistory();
      load();
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const lines = data?.lines ?? [];

  /**
   * Tick agencies to plan visits / calls / texts for them, or assign them a seller (owner, 15 Dec
   * #8). Only a line linked to an Agency Care agency can be ticked - the others are Mango names with
   * no agency to plan for; two Mango lines linked to one agency are one tick.
   */
  const { user } = useAuth();
  const canAct = mayActOnAgencies(user);
  const linkedAgencies = useMemo<BulkAgency[]>(() => {
    const seen = new Map<string, BulkAgency>();
    for (const l of lines) if (l.link?.status === 'linked' && !seen.has(l.link.agency.id)) seen.set(l.link.agency.id, l.link.agency);
    return [...seen.values()];
  }, [lines]);
  const linkedIds = useMemo(() => linkedAgencies.map((a) => a.id), [linkedAgencies]);
  const sel = useRowSelection(linkedIds);
  const selectedAgencies = useMemo(() => inListOrder(linkedAgencies, linkedAgencies, sel.selected), [linkedAgencies, sel.selected]);
  // Before the search: the register and customer actions read every booking showing, not the found ones.
  const anyBookings = data ? (data.search ? data.search.of > 0 : data.totals.bookings > 0) : false;

  const exportLines = () => {
    if (!data) return;
    exportCsv(
      ['Mango Code', 'Agency', 'Agency Care Code', 'Projects', 'Units', 'Bookings', 'Of which cancelled', 'First Sale', 'Last Sale', 'Contract Value'],
      lines.map((l) => [l.agentCode, l.name, l.link?.status === 'linked' ? l.link.agency.code : '', l.projects.join('; '), l.units, l.bookings, l.cancelled, l.firstSale, l.lastSale, l.value]),
      'agency-sales.csv',
    );
  };
  const exportBookings = async () => {
    try {
      const r = await api.get<Booking[]>(`/agency-sales/rows?${params}`);
      exportCsv(
        ['Book Date', 'Project', 'Building', 'Unit', 'Units', 'Agency', 'Customer', 'Customer Type', 'Unit Status', 'Contract Date', 'Transfer Date', 'Price', 'Paid', 'Cancel Status', 'Sales Staff'],
        r.data.map((b) => [b.bookDate, b.project, b.building ?? '', b.unit, b.units, (b.agentName ?? '').replace(/\s*\(Agency\)$/i, ''), b.customerName ?? '', b.customerType ?? '', b.unitStatus ?? '', b.contractDate ?? '', b.transferDate ?? '', b.price, b.paidAmount ?? '', b.cancelStatus ?? '', b.saleStaff ?? '']),
        'agency-sales-bookings.csv',
      );
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const projects = data?.imports.map((i) => i.project) ?? [];
  const filtered = Boolean(project || from || to);

  return (
    <Box>
      <Stack direction="row" alignItems="center" gap={1} mb={1} flexWrap="wrap">
        <Typography variant="subtitle1" fontWeight={700}>Agency Sales</Typography>
        <Box flex={1} />
        <input ref={fileRef} type="file" accept=".xls,.html,.htm" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        <Button size="small" variant="contained" startIcon={<UploadFileIcon />} disabled={busy} onClick={() => fileRef.current?.click()}>
          Upload Mango report
        </Button>
        <Button size="small" startIcon={<OpenInNewIcon />} component="a" href={MANGO_REPORT_URL} target="_blank" rel="noopener noreferrer">
          Open report in Mango
        </Button>
        <Button size="small" startIcon={<HistoryIcon />} onClick={openHistory}>Uploads</Button>
        <Button size="small" startIcon={<SyncIcon />} onClick={openRegister} disabled={!anyBookings}>Update agency register</Button>
        <Button size="small" startIcon={<PersonAddIcon />} onClick={openCustomers} disabled={!anyBookings}>Add to Customers</Button>
        <ExportOnly>
        <Button size="small" startIcon={<DownloadIcon />} onClick={exportLines} disabled={!lines.length}>Export agencies</Button>
        <Button size="small" startIcon={<DownloadIcon />} onClick={exportBookings} disabled={!data?.totals.bookings}>Export bookings</Button>
        </ExportOnly>
      </Stack>

      {data && (
        <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>{data.definition}</Typography>
      )}

      {data && data.imports.length > 0 && (
        <Stack direction="row" gap={1} flexWrap="wrap" mb={2}>
          {data.imports.map((i) => (
            <Chip key={i.id} variant="outlined" size="small"
              label={`${i.project} · ${n(i.rows)} bookings · uploaded ${when(i.uploadedAt)}${i.uploadedByName ? ` by ${i.uploadedByName}` : ''}`} />
          ))}
        </Stack>
      )}

      {/* Filters sit outside the loading and empty branches, so a filter that matches nothing
          still leaves the controls on screen to change it back. */}
      {data && data.imports.length > 0 && (
        <Stack direction="row" gap={1.5} flexWrap="wrap" alignItems="center" mb={2}>
          <TextField select size="small" label="Project" value={project} onChange={(e) => setProject(e.target.value)} sx={{ minWidth: 240 }}>
            <MenuItem value="">All projects</MenuItem>
            {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
          </TextField>
          <TextField size="small" type="date" label="Booked from" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="Booked to" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
          {data.years.map((y) => (
            <Chip key={y} label={y} size="small" clickable
              color={from === `${y}-01-01` && to === `${y}-12-31` ? 'primary' : 'default'}
              onClick={() => { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); }} />
          ))}
          {filtered && <Button size="small" onClick={() => { setProject(''); setFrom(''); setTo(''); }}>Clear</Button>}
          <Box flex={1} />
          <SearchField value={q} onChange={setQ} placeholder="Search agency or seller" />
        </Stack>
      )}

      {error ? <LoadError what="agency sales" error={error} onRetry={load} />
        : !data ? <TableSkeletonBlock rows={10} />
        : !data.imports.length ? (
          <EmptyState title="No Mango report uploaded yet"
            message="Export the sales report by agent from Mango, one project at a time, and upload the .xls file exactly as exported." />
        ) : (
          <>
            <Stack direction="row" gap={1.5} flexWrap="wrap" mb={2}>
              <Stat label="Agencies" value={n(data.totals.agencies)} onClick={showTable} />
              <Stat label="Units sold" value={n(data.totals.units)} onClick={showTable} />
              <Stat label="Bookings" value={n(data.totals.bookings)} hint={data.totals.cancelled ? `${n(data.totals.cancelled)} later cancelled or moved — counted` : undefined} onClick={showTable} />
              <Stat label="Contract value (THB)" value={money(data.totals.value)} onClick={showTable} />
            </Stack>

            {data.search && (
              <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                “{data.search.q}”: {n(data.totals.bookings)} of {n(data.search.of)} bookings found. The figures above count only these. {data.search.basis}
              </Typography>
            )}

            {!data.lines.length ? (
              data.search
                ? <EmptyState title="Nothing found" message="No booking's agency or seller matches the search. Try another name or code, or clear the search." />
                : <EmptyState title="No bookings in this range" message="Choose another project or dates, or clear the filters." />
            ) : (
              <TableContainer ref={tableRef} component={Paper} variant="outlined" sx={{ maxHeight: 680, scrollMarginTop: 80 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper', whiteSpace: 'nowrap' } }}>
                      <RowNoHead />
                      {canAct && (
                        <TableCell padding="checkbox">
                          <Checkbox size="small" checked={sel.allSelected} indeterminate={sel.someSelected} onChange={sel.toggleAll}
                            disabled={!linkedIds.length} inputProps={{ 'aria-label': 'Select every linked agency shown' }} />
                        </TableCell>
                      )}
                      <TableCell padding="checkbox" />
                      <TableCell>Agency</TableCell>
                      <TableCell>Projects</TableCell>
                      <TableCell align="right">Units</TableCell>
                      <TableCell align="right">Bookings</TableCell>
                      <TableCell>First sale</TableCell>
                      <TableCell>Last sale</TableCell>
                      <TableCell align="right">Contract value</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {lines.map((l, i) => {
                      const b = bookings[l.agentCode];
                      return (
                        <Fragment key={l.agentCode || '(none)'}>
                          <TableRow hover onClick={() => toggle(l.agentCode)} sx={{ cursor: 'pointer', '& td': { fontVariantNumeric: 'tabular-nums' } }}>
                            <RowNoCell n={i + 1} />
                            {canAct && (
                              <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                                {l.link?.status === 'linked' && (
                                  <Checkbox size="small" checked={sel.has(l.link.agency.id)} onChange={() => l.link?.status === 'linked' && sel.toggle(l.link.agency.id)}
                                    inputProps={{ 'aria-label': `Select ${l.link.agency.name}` }} />
                                )}
                              </TableCell>
                            )}
                            <TableCell padding="checkbox">
                              <IconButton size="small" aria-label={open === l.agentCode ? `Hide bookings of ${l.name}` : `Show bookings of ${l.name}`}>
                                {open === l.agentCode ? <KeyboardArrowDown fontSize="small" /> : <KeyboardArrowRight fontSize="small" />}
                              </IconButton>
                            </TableCell>
                            <TableCell>
                              {l.link?.status === 'linked'
                                ? <Link component={RouterLink} to={`/agencies/${l.link.agency.id}`} onClick={(e) => e.stopPropagation()} fontWeight={600}>{l.name}</Link>
                                : <Typography component="span" variant="body2" fontWeight={600}>{l.name}</Typography>}
                              <RegisterChip link={l.link} />
                              <Typography variant="caption" color="text.secondary" display="block">
                                {l.agentCode ? `Mango ${l.agentCode}` : 'Bookings Mango records with no agent'}
                                {l.link?.status === 'linked' ? ` · ${l.link.agency.code}` : ''}
                                {l.agentCode && (l.link?.status !== 'linked' || l.link.manual) && (
                                  <>
                                    {' · '}
                                    <Link component="button" type="button" variant="caption" onClick={(e) => { e.stopPropagation(); setLinking({ agentCode: l.agentCode, name: l.name }); }}>
                                      {l.link?.status === 'linked' ? 'Change link' : 'Link to an agency'}
                                    </Link>
                                    {l.link?.status === 'linked' && (
                                      <>
                                        {' · '}
                                        <Link component="button" type="button" variant="caption" color="text.secondary" onClick={(e) => { e.stopPropagation(); unlink(l); }}>Unlink</Link>
                                      </>
                                    )}
                                  </>
                                )}
                              </Typography>
                            </TableCell>
                            <TableCell sx={{ maxWidth: 220 }}>{l.projects.join(', ')}</TableCell>
                            <TableCell align="right" sx={{ fontWeight: 800 }}>{n(l.units)}</TableCell>
                            <TableCell align="right">
                              {n(l.bookings)}
                              {l.cancelled > 0 && <Typography variant="caption" color="text.secondary" display="block">{n(l.cancelled)} cancelled/moved</Typography>}
                            </TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(l.firstSale)}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(l.lastSale)}</TableCell>
                            <TableCell align="right">{money(l.value)}</TableCell>
                          </TableRow>
                          {open === l.agentCode && (
                            <TableRow>
                              <TableCell colSpan={canAct ? 10 : 9} sx={{ bgcolor: 'action.hover', p: 1.5 }}>
                                {b === 'loading' || !b ? <TableSkeletonBlock rows={3} />
                                  : 'error' in b ? <Alert severity="error">{b.error}</Alert>
                                  : (
                                    <Box sx={{ overflowX: 'auto', width: 0, minWidth: '100%' }}>
                                      <Table size="small" sx={{ minWidth: 1100, '& td, & th': { whiteSpace: 'nowrap' } }}>
                                        <TableHead>
                                          <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                                            <TableCell>Book date</TableCell><TableCell>Project</TableCell><TableCell>Building</TableCell>
                                            <TableCell>Unit</TableCell><TableCell>Customer</TableCell><TableCell>Type</TableCell>
                                            <TableCell>Unit status</TableCell><TableCell>Contract</TableCell><TableCell>Transfer</TableCell>
                                            <TableCell align="right">Price</TableCell><TableCell align="right">Paid</TableCell>
                                            <TableCell>Cancel status</TableCell><TableCell>Sales staff</TableCell>
                                          </TableRow>
                                        </TableHead>
                                        <TableBody>
                                          {b.map((x) => (
                                            <TableRow key={x.id} sx={x.cancelStatus ? { '& td': { color: 'text.secondary' } } : undefined}>
                                              <TableCell>{day(x.bookDate)}</TableCell>
                                              <TableCell>{x.project}</TableCell>
                                              <TableCell>{x.building}</TableCell>
                                              <TableCell>{x.unit}{x.units > 1 ? ` (${x.units} units)` : ''}{x.originalUnit ? ` · was ${x.originalUnit}` : ''}</TableCell>
                                              <TableCell>
                                                {x.customerName
                                                  ? <Link component="button" type="button" variant="body2" onClick={() => setCustomer(x.customerName)}>{x.customerName}</Link>
                                                  : ''}
                                              </TableCell>
                                              <TableCell>{x.customerType}</TableCell>
                                              <TableCell>{x.unitStatus}</TableCell>
                                              <TableCell>{day(x.contractDate)}</TableCell>
                                              <TableCell>{day(x.transferDate)}</TableCell>
                                              <TableCell align="right">{money(x.price)}</TableCell>
                                              <TableCell align="right">{money(x.paidAmount)}</TableCell>
                                              <TableCell>{x.cancelStatus}</TableCell>
                                              <TableCell>{x.saleStaff}</TableCell>
                                            </TableRow>
                                          ))}
                                        </TableBody>
                                      </Table>
                                    </Box>
                                  )}
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </>
        )}

      {/* the ticked agencies: Create Visit Plans; Assign seller (AgencyBulkActions) */}
      {canAct && <AgencyBulkActions selected={selectedAgencies} onClear={sel.clear} onRemove={sel.toggle} />}

      {/* Asks before replacing what a project shows. A report exported with a narrower date
          filter than last time would otherwise quietly shrink that project's history. */}
      <Dialog open={!!preview} onClose={() => !busy && setPreview(null)} maxWidth="md" fullWidth>
        <DialogTitle>Upload {preview?.data.fileName}?</DialogTitle>
        <DialogContent>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Project</TableCell><TableCell align="right">In this file</TableCell><TableCell>Booked</TableCell><TableCell>Showing now</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {preview?.data.projects.map((p) => (
                <TableRow key={p.project}>
                  <TableCell>{p.project}</TableCell>
                  <TableCell align="right">{n(p.rows)} bookings · {n(p.units)} units</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(p.firstSale)} – {day(p.lastSale)}</TableCell>
                  <TableCell>
                    {p.current ? `${n(p.current.rows)} bookings, uploaded ${when(p.current.uploadedAt)}` : 'Nothing yet'}
                    {p.current && p.rows < p.current.rows && (
                      <Typography variant="caption" color="warning.main" display="block">
                        This file has {n(p.current.rows - p.rows)} fewer bookings than the one showing now.
                      </Typography>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.secondary" display="block" mt={1.5}>
            Each project will show this file instead of its previous upload. Earlier uploads are kept under Uploads and can be brought back by removing this one.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreview(null)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={confirmUpload} disabled={busy}>Upload</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={history !== null} onClose={() => setHistory(null)} maxWidth="md" fullWidth>
        <DialogTitle>Uploads</DialogTitle>
        <DialogContent>
          {history && !history.length ? <Typography color="text.secondary">No uploads yet.</Typography> : (
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                  <TableCell>Uploaded</TableCell><TableCell>Project</TableCell><TableCell>File</TableCell>
                  <TableCell align="right">Bookings</TableCell><TableCell /><TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {history?.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{when(i.createdAt)}{i.uploadedByName ? ` · ${i.uploadedByName}` : ''}</TableCell>
                    <TableCell>{i.project}</TableCell>
                    <TableCell sx={{ wordBreak: 'break-all' }}>{i.fileName}</TableCell>
                    <TableCell align="right">{n(i.rowCount)}</TableCell>
                    <TableCell>{i.current && <Chip size="small" color="primary" label="Showing" />}</TableCell>
                    <TableCell>
                      <IconButton size="small" aria-label={`Remove upload of ${i.project}`} onClick={() => removeImport(i)}><DeleteOutline fontSize="small" /></IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogContent>
        <DialogActions><Button onClick={() => setHistory(null)}>Close</Button></DialogActions>
      </Dialog>

      <MangoCustomerDialog name={customer} onClose={() => setCustomer(null)} />
      <MangoLinkDialog agent={linking} onClose={() => setLinking(null)} onLinked={() => { toast.success('Linked'); load(); }} />

      {/* Raise-only, and asks first: the register's figures also come from the Booking webhook,
          CTN and hand edits, and the uploads do not cover every project yet. */}
      <Dialog open={!!regPlan} onClose={() => !busy && setRegPlan(null)} maxWidth="md" fullWidth>
        <DialogTitle>Update the agency register from Mango?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" mb={1.5}>
            {regPlan && `${n(regPlan.linkedAgencies)} agencies are linked to Mango sales; ${n(regPlan.changes)} would change.`}
            {' '}Figures only go up: units sold and the last sale date are raised where Mango shows more, Mango's projects are added, and
            “Sells our projects” is turned on. Nothing is lowered, because the uploads do not cover every project yet. Each change is kept in the agency's history.
          </Typography>
          {regPlan && regPlan.plan.length > 0 && (
            <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'background.paper' } }}>
                    <TableCell>Agency</TableCell><TableCell align="right">Units sold</TableCell><TableCell>Last sale</TableCell><TableCell>Also</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {regPlan.plan.map((p) => {
                    const added = (p.after.mainProjects ?? []).filter((x) => !((p.before.mainProjects as string[] | undefined) ?? []).includes(x));
                    return (
                      <TableRow key={p.agency.id}>
                        <TableCell>{p.agency.name}</TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{p.after.totalUnitsSold !== undefined ? `${p.before.totalUnitsSold ?? '—'} → ${p.after.totalUnitsSold}` : ''}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{p.after.lastSaleDate !== undefined ? `${day((p.before.lastSaleDate as string | null) ?? null) || '—'} → ${day(p.after.lastSaleDate)}` : ''}</TableCell>
                        <TableCell>
                          {[added.length ? `Projects: ${added.join(', ')}` : '', p.after.sellsOurProjects ? 'Sells our projects: Yes' : ''].filter(Boolean).join(' · ')}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRegPlan(null)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={applyRegister} disabled={busy || !regPlan?.changes}>Update {regPlan ? n(regPlan.changes) : ''} agencies</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!custPlan} onClose={() => !busy && setCustPlan(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Add Mango customers to Customers?</DialogTitle>
        <DialogContent>
          {custPlan && (
            <>
              <Typography variant="body2" mb={1}>
                <b>{n(custPlan.toCreate)}</b> customers will be added, and <b>{n(custPlan.found)}</b> already in Customers will be linked.
                {custPlan.alreadyLinked > 0 && ` ${n(custPlan.alreadyLinked)} were added or linked before.`}
              </Typography>
              <Typography variant="body2" color="text.secondary" mb={1}>
                They are added as customers from Mango with their project, unit and agency in the note, marked as imported history so they do not count as new leads on reports and no one is notified.
              </Typography>
              {custPlan.sameNameTwice.length > 0 && (
                <Alert severity="info" sx={{ mb: 1 }}>
                  Skipped, because two customers already have the name: {custPlan.sameNameTwice.join(', ')}.
                </Alert>
              )}
              {custPlan.sample.length > 0 && (
                <Typography variant="caption" color="text.secondary">For example: {custPlan.sample.join(', ')}…</Typography>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCustPlan(null)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={applyCustomers} disabled={busy || !custPlan || (custPlan.toCreate + custPlan.found === 0)}>Add</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
