import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '../components/toast';
import {
  Box, Typography, Paper, Stack, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  TextField, MenuItem, Button, LinearProgress, Dialog, DialogTitle, DialogContent, DialogActions,
  IconButton, Tooltip, Collapse, TableContainer, Alert,
} from '@mui/material';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import RequestQuoteRoundedIcon from '@mui/icons-material/RequestQuoteRounded';
import SellRoundedIcon from '@mui/icons-material/SellRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { api, errMsg } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ExportOnly } from '../auth/exportAccess';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import StaffName from '../components/StaffName';
import TablePager from '../components/TablePager';
import { TableSkeleton } from '../components/Skeletons';
import { confirmAction } from '../components/confirm';
import { usePagination } from '../hooks/usePagination';
import { usePageState } from '../hooks/usePageState';
import { statusColor, statusLabel } from '../utils/status';
import { unitEditPatch } from '../utils/unitEdit';
import { importKeptNote } from '../utils/unitNotes';
import { formatDate, formatDateTime, formatMoney } from '../utils/format';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useDraft } from '../hooks/useDraft';
import { useNavigate } from 'react-router-dom';

const REQUEST_TYPES = [
  { v: 'hold', label: 'Hold' }, { v: 'booking', label: 'Booking' },
  { v: 'quotation', label: 'Quotation' }, { v: 'inquiry', label: 'Inquiry' },
];
const REQ_STATUSES = ['new', 'closer_review', 'appointment_set', 'followed_up', 'won', 'lost'];
interface UnitRequest {
  id: string; requestType: string; project?: string | null; room?: string | null; status: string;
  budget?: string | null; wantType?: string | null; location?: string | null;
  customerName?: string | null; nationality?: string | null; customerInThailand?: boolean | null;
  buyerType?: string | null; agencyName?: string | null; closerId?: string | null;
  requestedByName?: string | null; closerName?: string | null; closerNote?: string | null;
  /** requestedById / closerId are USER ids (unit-request.service names both from prisma.user). */
  requestedById?: string | null;
  appointmentAt?: string | null; followUpAt?: string | null; createdAt: string;
}
// `/users/options` returns id + name only; the role filter is applied server-side.
interface UserRef { id: string; name: string; }
interface ProjectMeta {
  id: string; name: string; location?: string; priceRange?: string; pitch?: string;
  marketingLink?: string; photoLink?: string; brochureLink?: string; videoLink?: string;
  virtualTourLink?: string; floorPlanLink?: string; unitPlanLink?: string; mapLink?: string;
  webpageLink?: string; draftContractLink?: string; bankAccount?: string; paymentPlan?: string; facilities?: string;
}

interface Unit {
  id: string; project: string; building?: string | null; floor?: string | null; room: string;
  roomType?: string | null; status: string; size?: string | null; view?: string | null;
  priceTC?: number | null; priceFQ?: number | null; priceTQ?: number | null;
  furniture?: string | null; isPromo?: boolean; promoNote?: string | null; note?: string | null;
}
/** AC-04 - what `GET /bookings/quota-report` answers. */
interface QuotaGroup {
  project: string; building: string | null;
  units: number; available: number; reserved: number; booked: number; sold: number;
  offerableThaiQuota: number; offerableForeignQuota: number; offerableThaiCompany: number; unpriced: number;
  soldUnderThaiQuota: number; soldUnderForeignQuota: number; soldUnderOther: number;
}
interface QuotaReport {
  groups: QuotaGroup[];
  totals: Omit<QuotaGroup, 'project' | 'building'> & { projects: number; buildings: number };
  basis: string;
  provenance: { fromMango: number; fromElsewhere: number; mangoNewestAt: string | null; note: string };
  masterPlanView: { available: boolean; reason: string };
}

interface ProjectStat {
  project: string; total: number; available: number; booked: number; other: number;
  promo: number; minPrice: number | null; maxPrice: number | null;
}
interface PriceHist { id: string; priceTC?: number | null; priceFQ?: number | null; priceTQ?: number | null; source?: string | null; createdAt: string; }

const money = (n?: number | null) => formatMoney(n);

// map ส่วนหัวจาก Google Sheet → key ที่ import endpoint ต้องการ
const HEADER_MAP: Record<string, string> = {
  project: 'project', building: 'building', floor: 'floor', room: 'room', status: 'status',
  size: 'size', view: 'view', 'price tc': 'priceTC', 'price fq': 'priceFQ', 'price tq': 'priceTQ',
  type: 'roomType', furniture: 'furniture', note: 'note',
};

function parseCsv(text: string): Record<string, unknown>[] {
  const parseLine = (line: string) => {
    const out: string[] = []; let cur = '', q = false;
    for (const c of line) {
      if (c === '"') q = !q;
      else if (c === ',' && !q) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  };
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const headers = parseLine(lines[0]).map((h) => h.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = parseLine(line);
    const row: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      const key = HEADER_MAP[h];
      if (key) row[key] = (cells[i] ?? '').trim();
    });
    return row;
  }).filter((r) => r.project && r.room);
}

export default function PriceListPage() {
  const { user } = useAuth();
  // #3 — manage = Admin / Project Admin / Marketing (+ manager); Agency = read-only
  const canManage = ['admin', 'super_admin', 'manager', 'marketing'].includes(user?.role ?? '');
  // Booking is management's (2026-12-09) — marketing manages the price list but cannot book from it.
  const canBook = ['admin', 'super_admin', 'manager'].includes(user?.role ?? '');

  const [stats, setStats] = useState<ProjectStat[]>([]);
  /**
   * AC-04 - the quota report, for whatever is filtered right now.
   *
   * It asks the SERVER with the same filters the unit list uses, rather than counting the rows the
   * page happens to hold: the list is paged and the acceptance is that the report counts matching
   * units, not visible ones.
   */
  const [quota, setQuota] = useState<QuotaReport | null>(null);
  const [quotaOpen, setQuotaOpen] = usePageState('priceList.quotaOpen', false);
  const [quotaErr, setQuotaErr] = useState('');
  const [project, setProject] = usePageState('priceList.project', '', { url: 'project' });
  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(false);
  const [statsErr, setStatsErr] = useState<string | null>(null);
  const [unitsErr, setUnitsErr] = useState<string | null>(null);

  // filters
  const [status, setStatus] = usePageState('priceList.status', '', { url: 'status' });
  const [type, setType] = usePageState('priceList.type', '', { url: 'type' });
  const [promoOnly, setPromoOnly] = usePageState('priceList.promo', false);
  const [q, setQ] = usePageState('priceList.q', '', { url: 'q' });

  const [importOpen, setImportOpen] = useState(false);
  const [histUnit, setHistUnit] = useState<Unit | null>(null);
  const [editUnit, setEditUnit] = useState<Unit | null>(null);
  const [expanded, setExpanded] = usePageState<Record<string, boolean>>('priceList.expanded', {});

  const deleteUnit = async (u: Unit) => {
    if (!(await confirmAction({ title: `Delete unit ${u.room}?`, message: "This removes the unit and its price history. This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return;
    try { await api.delete(`/bookings/units/${u.id}`); loadUnits(); loadStats(); }
    catch (e) { toast.error(errMsg(e)); }
  };

  const [view, setView] = usePageState<'units' | 'requests' | 'files'>('priceList.view', 'units');
  const [reqUnit, setReqUnit] = useState<Unit | null>(null);   // unit being requested (dialog open)
  const [closers, setClosers] = useState<UserRef[]>([]);
  const [reqStats, setReqStats] = useState<Record<string, number>>({});
  const [projectsMeta, setProjectsMeta] = useState<ProjectMeta[]>([]);
  useEffect(() => {
    // Was the admin-only full list, fetched only to keep the four roles below — so a salesperson
    // raising a unit request got a 403 and an empty Closer dropdown. The filter is now server-side.
    api.get<UserRef[]>('/users/options', { params: { role: 'closer,manager,admin,super_admin' } })
      .then((r) => setClosers(r.data ?? [])).catch(() => {});
    api.get<Record<string, number>>('/unit-requests/stats').then((r) => setReqStats(r.data ?? {})).catch(() => {});
    api.get<ProjectMeta[]>('/projects').then((r) => setProjectsMeta(r.data ?? [])).catch(() => {});
  }, []);
  const projectMeta = useMemo(() => {
    if (!project) return null;
    const p = project.toLowerCase();
    return projectsMeta.find((m) => m.name.toLowerCase() === p)
      ?? projectsMeta.find((m) => p.includes(m.name.toLowerCase()) || m.name.toLowerCase().includes(p)) ?? null;
  }, [project, projectsMeta]);
  const reqPendingCount = (reqStats.new ?? 0) + (reqStats.closer_review ?? 0);

  const loadStats = useCallback(() => {
    setStatsErr(null);
    api.get<ProjectStat[]>('/bookings/price-list-stats').then((r) => {
      setStats(r.data);
      if (!project && r.data.length) setProject(r.data[0].project);
    }).catch((e) => setStatsErr(errMsg(e)));
  }, [project]);
  useEffect(() => { loadStats(); }, [loadStats]);

  const loadUnits = useCallback(() => {
    if (!project) { setUnits([]); return; }
    setLoading(true); setUnitsErr(null);
    api.get<Unit[]>('/bookings/units', {
      params: { project, status: status || undefined, type: type || undefined, promo: promoOnly ? 'true' : undefined, q: q || undefined },
    }).then((r) => setUnits(r.data)).catch((e) => { setUnits([]); setUnitsErr(errMsg(e)); }).finally(() => setLoading(false));
  }, [project, status, type, promoOnly, q]);
  useEffect(() => { loadUnits(); }, [loadUnits]);

  const types = useMemo(() => [...new Set(units.map((u) => u.roomType).filter(Boolean))] as string[], [units]);


  // ── ฟิลเตอร์เพิ่มเติม (ทำฝั่ง client บนยูนิตของโครงการที่โหลดมาแล้ว) ──
  const [floorF, setFloorF] = usePageState('priceList.floor', '');
  const [viewF, setViewF] = usePageState('priceList.viewF', '');
  const [sizeF, setSizeF] = usePageState('priceList.size', '');
  const [roomF, setRoomF] = usePageState('priceList.room', '');
  const [priceTier, setPriceTier] = usePageState<'FQ' | 'TQ' | 'TC' | ''>('priceList.tier', '');
  const [minPrice, setMinPrice] = usePageState('priceList.minPrice', '');
  const [maxPrice, setMaxPrice] = usePageState('priceList.maxPrice', '');

  /**
   * AC-04 - fetch the quota report with the SAME filters, from the server.
   *
   * Counting the rows this page holds would count visible units, and the acceptance is that the
   * report counts matching units. It only loads while the panel is open, because it is a second
   * query over the whole project and nobody should pay for it on every page view.
   */
  const loadQuota = useCallback(() => {
    if (!quotaOpen) return;
    setQuotaErr('');
    api.get<QuotaReport>('/bookings/quota-report', {
      params: {
        project: project || undefined,
        status: status || undefined,
        floor: floorF || undefined,
        size: sizeF || undefined,
        room: roomF || undefined,
      },
    }).then((r) => setQuota(r.data)).catch((e) => { setQuota(null); setQuotaErr(errMsg(e)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotaOpen, project, status, floorF, sizeF, roomF]);
  useEffect(() => { loadQuota(); }, [loadQuota]);
  const numSort = (a: string, b: string) => (Number(a) - Number(b)) || a.localeCompare(b);
  const floors = useMemo(() => ([...new Set(units.map((u) => u.floor).filter(Boolean))] as string[]).sort(numSort), [units]);
  const views = useMemo(() => ([...new Set(units.map((u) => u.view).filter(Boolean))] as string[]).sort(), [units]);
  const sizes = useMemo(() => ([...new Set(units.map((u) => u.size).filter(Boolean))] as string[]).sort(numSort), [units]);
  const tierPrice = (u: Unit) => (priceTier === 'FQ' ? u.priceFQ : priceTier === 'TQ' ? u.priceTQ : u.priceTC);
  const filteredUnits = useMemo(() => units.filter((u) => {
    if (floorF && (u.floor || '') !== floorF) return false;
    if (viewF && (u.view || '') !== viewF) return false;
    if (sizeF && (u.size || '') !== sizeF) return false;
    if (roomF && !(u.room || '').toLowerCase().includes(roomF.toLowerCase())) return false;
    if (priceTier) {
      const p = tierPrice(u);
      if (minPrice && (p == null || p < Number(minPrice))) return false;
      if (maxPrice && (p == null || p > Number(maxPrice))) return false;
    }
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [units, floorF, viewF, sizeF, roomF, priceTier, minPrice, maxPrice]);

  // group units by building → floor
  const grouped = useMemo(() => {
    const g: Record<string, Record<string, Unit[]>> = {};
    for (const u of filteredUnits) {
      const b = u.building || '—'; const f = u.floor || '—';
      ((g[b] ??= {})[f] ??= []).push(u);
    }
    return g;
  }, [filteredUnits]);

  const togglePromo = async (u: Unit) => {
    try {
      await api.patch(`/bookings/units/${u.id}/promo`, { isPromo: !u.isPromo, promoNote: u.promoNote ?? undefined });
      loadUnits(); loadStats();
    } catch (e) { toast.error(errMsg(e)); }
  };
  const navigate = useNavigate();
  const unitFiltersActive = !!(status || type || promoOnly || q || floorF || sizeF || viewF || roomF || priceTier);
  const clearUnitFilters = () => {
    setStatus(''); setType(''); setPromoOnly(false); setQ('');
    setFloorF(''); setSizeF(''); setViewF(''); setRoomF(''); setPriceTier(''); setMinPrice(''); setMaxPrice('');
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Price List</Typography>
          <Typography variant="caption" color="text.secondary">Unit availability & pricing (FQ / TQ / TC) per project</Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant={view === 'units' ? 'contained' : 'outlined'} onClick={() => setView('units')}>Units</Button>
          <Button size="small" variant={view === 'requests' ? 'contained' : 'outlined'} onClick={() => setView('requests')}>
            Requests{reqPendingCount ? ` (${reqPendingCount})` : ''}
          </Button>
          <Button size="small" variant={view === 'files' ? 'contained' : 'outlined'} onClick={() => setView('files')}>Price List Files</Button>
          {canManage && view === 'units' && (
            <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => setImportOpen(true)}>
              Import
            </Button>
          )}
        </Stack>
      </Stack>

      {view === 'requests' && (
        <RequestsPanel closers={closers} canManage={canManage} currentUserId={user?.id ?? ''}
          onChange={() => api.get<Record<string, number>>('/unit-requests/stats').then((r) => setReqStats(r.data ?? {})).catch(() => {})} />
      )}

      {view === 'files' && <PriceListFilesPanel canManage={canManage} />}

      {view === 'units' && <>
      {/* project cards */}
      <Stack direction="row" spacing={1.5} sx={{ overflowX: 'auto', py: 1.5 }}>
        {statsErr && <Box sx={{ flex: 1 }}><LoadError what="projects" error={statsErr} onRetry={loadStats} /></Box>}
        {!statsErr && stats.length === 0 && (
          <Box sx={{ flex: 1 }}>
            <EmptyState title="No units imported yet" message={canManage ? 'Import units from the price list sheet to get started.' : 'Units appear here once they are imported.'}
              onImport={canManage ? () => setImportOpen(true) : undefined} importLabel="Import" />
          </Box>
        )}
        {stats.map((s) => {
          const on = s.project === project;
          return (
            <Paper key={s.project} onClick={() => setProject(s.project)}
              sx={{ p: 1.5, minWidth: 180, cursor: 'pointer', flexShrink: 0, border: 2, borderColor: on ? 'primary.main' : 'transparent', bgcolor: on ? 'primary.50' : 'background.paper' }}>
              <Typography variant="subtitle2" fontWeight={700} noWrap title={s.project}>{s.project}</Typography>
              <Stack direction="row" spacing={0.5} mt={0.5} flexWrap="wrap" useFlexGap>
                <Chip size="small" color={statusColor('available', 'unit')} label={`${s.available} avail`} sx={{ height: 20 }} />
                <Chip size="small" color={statusColor('booked', 'unit')} label={`${s.booked} booked`} sx={{ height: 20 }} />
                {s.promo > 0 && <Chip size="small" color="warning" icon={<StarRoundedIcon />} label={s.promo} sx={{ height: 20 }} />}
              </Stack>
              <Typography variant="caption" color="text.secondary">{s.total} units · {money(s.minPrice)}–{money(s.maxPrice)}</Typography>
            </Paper>
          );
        })}
      </Stack>

      {/* filters */}
      {project && (
        <Paper sx={{ p: 1.5, mb: 2 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
            {/* AC-04 - the quota report sits with the filters it obeys. */}
            <Button size="small" variant={quotaOpen ? 'contained' : 'outlined'} onClick={() => setQuotaOpen((v) => !v)}>
              {quotaOpen ? 'Hide quota report' : 'Quota report'}
            </Button>
            <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 120 }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="available">Available</MenuItem>
              <MenuItem value="booked">Booked</MenuItem>
              <MenuItem value="reserved">Reserved</MenuItem>
              <MenuItem value="sold">Sold</MenuItem>
            </TextField>
            <TextField select size="small" label="Type" value={type} onChange={(e) => setType(e.target.value)} sx={{ minWidth: 120 }}>
              <MenuItem value="">All</MenuItem>
              {types.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Floor" value={floorF} onChange={(e) => setFloorF(e.target.value)} sx={{ minWidth: 100 }}>
              <MenuItem value="">All</MenuItem>
              {floors.map((f) => <MenuItem key={f} value={f}>{f}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="Size" value={sizeF} onChange={(e) => setSizeF(e.target.value)} sx={{ minWidth: 100 }}>
              <MenuItem value="">All</MenuItem>
              {sizes.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
            <TextField select size="small" label="View" value={viewF} onChange={(e) => setViewF(e.target.value)} sx={{ minWidth: 140 }}>
              <MenuItem value="">All</MenuItem>
              {views.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
            </TextField>
            <TextField size="small" label="Room" value={roomF} onChange={(e) => setRoomF(e.target.value)} sx={{ width: 110 }} />
            <TextField select size="small" label="Price by" value={priceTier} onChange={(e) => setPriceTier(e.target.value as any)} sx={{ minWidth: 110 }}>
              <MenuItem value="">— none —</MenuItem>
              <MenuItem value="FQ">Price FQ</MenuItem>
              <MenuItem value="TQ">Price TQ</MenuItem>
              <MenuItem value="TC">Price TC</MenuItem>
            </TextField>
            <TextField size="small" type="number" label="Min" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} disabled={!priceTier} sx={{ width: 110 }} />
            <TextField size="small" type="number" label="Max" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} disabled={!priceTier} sx={{ width: 110 }} />
            {(floorF || sizeF || viewF || roomF || priceTier) && (
              <Button size="small" onClick={() => { setFloorF(''); setSizeF(''); setViewF(''); setRoomF(''); setPriceTier(''); setMinPrice(''); setMaxPrice(''); }}>Clear</Button>
            )}
            <TextField size="small" placeholder="Search room / view / type" value={q} onChange={(e) => setQ(e.target.value)} sx={{ flex: 1, minWidth: 160 }} />
            <Button size="small" variant={promoOnly ? 'contained' : 'outlined'} color="warning" startIcon={<StarRoundedIcon />} onClick={() => setPromoOnly((v) => !v)}>
              Hot deals
            </Button>
            <Typography variant="caption" color="text.secondary">
              {filteredUnits.length}{filteredUnits.length !== units.length ? ` of ${units.length}` : ''} units
            </Typography>
          </Stack>
        </Paper>
      )}

      {/* AC-04 - units by project and building, split by ownership quota. */}
      {quotaOpen && quotaErr && (
        <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setQuotaErr('')}>
          Could not load the quota report - {quotaErr}
        </Alert>
      )}
      {quotaOpen && quota && (
        <Paper sx={{ mb: 1.5, overflowX: 'auto' }}>
          <Box sx={{ px: 2, pt: 1.5 }}>
            <Typography variant="subtitle1" fontWeight={800}>Quota report</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
              {quota.totals.projects} project(s) · {quota.totals.buildings} building group(s) · {quota.totals.units} unit(s) matching the filters above
            </Typography>
            {/* The basis is shown with the numbers: a quota count with no stated basis is one
                somebody reconciles against Mango and concludes the system is wrong. */}
            <Typography variant="caption" color="text.secondary" display="block">{quota.basis}</Typography>
            <Typography variant="caption" color={quota.provenance.fromMango ? 'text.secondary' : 'warning.main'} display="block">
              {quota.provenance.note}
            </Typography>
            {!quota.masterPlanView.available && (
              <Typography variant="caption" color="text.disabled" display="block">
                Master-plan view: {quota.masterPlanView.reason}
              </Typography>
            )}
          </Box>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Project</TableCell>
                <TableCell>Building</TableCell>
                <TableCell align="right">Units</TableCell>
                <TableCell align="right">Available</TableCell>
                <TableCell align="right">Reserved</TableCell>
                <TableCell align="right">Booked</TableCell>
                <TableCell align="right">Sold</TableCell>
                <TableCell align="right">Offerable Thai</TableCell>
                <TableCell align="right">Offerable Foreign</TableCell>
                <TableCell align="right">Offerable Thai Co.</TableCell>
                <TableCell align="right">No price</TableCell>
                <TableCell align="right">Sold Thai</TableCell>
                <TableCell align="right">Sold Foreign</TableCell>
                <TableCell align="right">Sold other</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {quota.groups.map((g) => (
                <TableRow key={`${g.project}|${g.building ?? ''}`} hover>
                  <TableCell>{g.project}</TableCell>
                  <TableCell>
                    {/* A blank building is missing data, not a building called "". */}
                    {g.building ?? <Typography variant="caption" color="text.disabled">not recorded</Typography>}
                  </TableCell>
                  <TableCell align="right">{g.units}</TableCell>
                  <TableCell align="right">{g.available}</TableCell>
                  <TableCell align="right">{g.reserved}</TableCell>
                  <TableCell align="right">{g.booked}</TableCell>
                  <TableCell align="right">{g.sold}</TableCell>
                  <TableCell align="right">{g.offerableThaiQuota}</TableCell>
                  <TableCell align="right">{g.offerableForeignQuota}</TableCell>
                  <TableCell align="right">{g.offerableThaiCompany}</TableCell>
                  <TableCell align="right">{g.unpriced}</TableCell>
                  <TableCell align="right">{g.soldUnderThaiQuota}</TableCell>
                  <TableCell align="right">{g.soldUnderForeignQuota}</TableCell>
                  <TableCell align="right">{g.soldUnderOther}</TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell colSpan={2}><Typography variant="caption" fontWeight={800}>Total</Typography></TableCell>
                <TableCell align="right">{quota.totals.units}</TableCell>
                <TableCell align="right">{quota.totals.available}</TableCell>
                <TableCell align="right">{quota.totals.reserved}</TableCell>
                <TableCell align="right">{quota.totals.booked}</TableCell>
                <TableCell align="right">{quota.totals.sold}</TableCell>
                <TableCell align="right">{quota.totals.offerableThaiQuota}</TableCell>
                <TableCell align="right">{quota.totals.offerableForeignQuota}</TableCell>
                <TableCell align="right">{quota.totals.offerableThaiCompany}</TableCell>
                <TableCell align="right">{quota.totals.unpriced}</TableCell>
                <TableCell align="right">{quota.totals.soldUnderThaiQuota}</TableCell>
                <TableCell align="right">{quota.totals.soldUnderForeignQuota}</TableCell>
                <TableCell align="right">{quota.totals.soldUnderOther}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </Paper>
      )}

      {projectMeta && <ProjectInfoPanel meta={projectMeta} />}

      {loading && units.length === 0 ? (
        <Paper sx={{ mb: 1.5 }}><Table size="small"><TableBody><TableSkeleton cols={11} rows={6} /></TableBody></Table></Paper>
      ) : loading && <LinearProgress />}
      {unitsErr && !loading && <LoadError what="units" error={unitsErr} onRetry={loadUnits} />}

      {/* units grouped by building → floor */}
      {Object.entries(grouped).map(([building, floors]) => {
        const key = `b-${building}`;
        const open = expanded[key] ?? true;
        const count = Object.values(floors).reduce((a, f) => a + f.length, 0);
        return (
          <Paper key={building} sx={{ mb: 1.5 }}>
            <Stack direction="row" alignItems="center" sx={{ p: 1.5, cursor: 'pointer' }} onClick={() => setExpanded((e) => ({ ...e, [key]: !open }))}>
              <ExpandMoreRoundedIcon sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: '0.2s' }} />
              <Typography variant="subtitle1" fontWeight={700} sx={{ ml: 0.5 }}>Building {building}</Typography>
              <Chip size="small" label={`${count} units`} sx={{ ml: 1 }} />
            </Stack>
            <Collapse in={open}>
              <TableContainer sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Room</TableCell><TableCell>Floor</TableCell><TableCell>Type</TableCell>
                    <TableCell>Size</TableCell><TableCell>View</TableCell>
                    <TableCell align="right">Price FQ</TableCell><TableCell align="right">Price TQ</TableCell><TableCell align="right">Price TC</TableCell>
                    <TableCell>Status</TableCell><TableCell align="center">Hot</TableCell><TableCell align="center"></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {Object.entries(floors).flatMap(([, list]) => list).map((u) => (
                    <TableRow key={u.id} hover sx={{ bgcolor: u.isPromo ? 'warning.50' : undefined }}>
                      <TableCell sx={{ fontWeight: 700 }}>{u.room}</TableCell>
                      <TableCell>{u.floor || '—'}</TableCell>
                      <TableCell>{u.roomType || '—'}</TableCell>
                      <TableCell>{u.size || '—'}</TableCell>
                      <TableCell><Typography variant="caption">{u.view || '—'}</Typography></TableCell>
                      <TableCell align="right" sx={{ fontWeight: 600 }}>{money(u.priceFQ)}</TableCell>
                      <TableCell align="right">{money(u.priceTQ)}</TableCell>
                      <TableCell align="right">{money(u.priceTC)}</TableCell>
                      <TableCell><Chip size="small" color={statusColor(u.status, 'unit')} label={statusLabel(u.status)} sx={{ height: 20, textTransform: 'capitalize' }} /></TableCell>
                      <TableCell align="center">
                        {canManage ? (
                          <Tooltip title={u.isPromo ? (u.promoNote || 'Hot deal') : 'Mark as hot deal'}>
                            <IconButton size="small" aria-label={u.isPromo ? `Remove hot deal from ${u.room}` : `Mark ${u.room} as hot deal`} aria-pressed={!!u.isPromo} onClick={() => togglePromo(u)} color="warning">
                              {u.isPromo ? <StarRoundedIcon fontSize="small" /> : <StarBorderRoundedIcon fontSize="small" />}
                            </IconButton>
                          </Tooltip>
                        ) : (u.isPromo && <StarRoundedIcon fontSize="small" color="warning" titleAccess="Hot deal" />)}
                      </TableCell>
                      <TableCell align="center">
                        <Stack direction="row" spacing={0}>
                          <Tooltip title="Request hold / booking / quotation">
                            <span>
                              <IconButton size="small" color="primary" aria-label={`Request hold / booking / quotation for ${u.room}`} disabled={u.status !== 'available'} onClick={() => setReqUnit(u)}>
                                <RequestQuoteRoundedIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          {/* Straight through to Booking with this unit already chosen (owner,
                              2026-10-02). Only a unit that is still available can be booked. */}
                          {canBook && (u.status ?? 'available') === 'available' && (
                            <Tooltip title="Create a booking for this unit">
                              <IconButton
                                size="small" color="primary" aria-label={`Create a booking for unit ${u.room}`}
                                onClick={() => navigate(`/bookings?unit=${encodeURIComponent(u.id)}&project=${encodeURIComponent(u.project)}`)}
                              >
                                <SellRoundedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          <Tooltip title="Price history">
                            <IconButton size="small" aria-label={`Price history for ${u.room}`} onClick={() => setHistUnit(u)}><HistoryRoundedIcon fontSize="small" /></IconButton>
                          </Tooltip>
                          {canManage && (
                            <>
                              <Tooltip title="Edit unit"><IconButton size="small" aria-label={`Edit unit ${u.room}`} onClick={() => setEditUnit(u)}><EditRoundedIcon fontSize="small" /></IconButton></Tooltip>
                              <Tooltip title="Delete unit"><IconButton size="small" color="error" aria-label={`Delete unit ${u.room}`} onClick={() => deleteUnit(u)}><DeleteOutlineRoundedIcon fontSize="small" /></IconButton></Tooltip>
                            </>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </TableContainer>
            </Collapse>
          </Paper>
        );
      })}
      {project && !loading && !unitsErr && filteredUnits.length === 0 && (
        <Paper>
          {unitFiltersActive || units.length > 0
            ? <EmptyState title="No matching units" message="No units match these filters. Try clearing some of them." onCreate={clearUnitFilters} createLabel="Clear filters" />
            : <EmptyState title="No units in this project yet" message={canManage ? 'Import units for this project from the price list sheet.' : 'Units appear here once they are imported.'}
                onImport={canManage ? () => setImportOpen(true) : undefined} importLabel="Import" />}
        </Paper>
      )}
      </>}

      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); loadStats(); loadUnits(); }} />}
      {histUnit && <HistoryDialog unit={histUnit} onClose={() => setHistUnit(null)} />}
      {editUnit && <EditUnitDialog unit={editUnit} onClose={() => setEditUnit(null)} onSaved={() => { setEditUnit(null); loadUnits(); loadStats(); }} />}
      {reqUnit && <RequestDialog unit={reqUnit} closers={closers} onClose={() => setReqUnit(null)}
        onDone={() => { setReqUnit(null); setView('requests'); api.get<Record<string, number>>('/unit-requests/stats').then((r) => setReqStats(r.data ?? {})).catch(() => {}); }} />}
    </Box>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>('');
  const rows = useMemo(() => (text.trim() ? parseCsv(text) : []), [text]);

  const run = async () => {
    if (!rows.length) return;
    setBusy(true); setResult('');
    try {
      const r = await api.post<{ created: number; updated: number; priceChanges: number; statusKept?: number }>('/bookings/units/import', { rows });
      setResult(`✅ Created ${r.data.created}, updated ${r.data.updated}, price changes recorded ${r.data.priceChanges}.${importKeptNote(r.data.statusKept)}`);
      // Long enough to read the line about units that kept their status, when there is one.
      setTimeout(onDone, r.data.statusKept ? 6000 : 1200);
    } catch (e) { setResult('❌ ' + errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Import units from sheet (CSV)</DialogTitle>
      <DialogContent>
        <Typography variant="caption" color="text.secondary">
          Paste the sheet as CSV (File → Download → CSV, or copy cells). Expected columns:
          Project, Building, Floor, Room, Status, Size, View, Price TC, Price FQ, Price TQ, Type, Note. Matched by Project + Room (upsert).
        </Typography>
        <TextField multiline minRows={8} fullWidth value={text} onChange={(e) => setText(e.target.value)} placeholder="Project,Building,Floor,Room,Status,..." sx={{ mt: 1.5, fontFamily: 'monospace' }} />
        <Typography variant="caption" color={rows.length ? 'success.main' : 'text.secondary'} sx={{ mt: 1, display: 'block' }}>
          Parsed {rows.length} valid rows.
        </Typography>
        {result && <Typography variant="body2" sx={{ mt: 1 }}>{result}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={!rows.length || busy} onClick={run}>Import {rows.length || ''}</Button>
      </DialogActions>
    </Dialog>
  );
}

function HistoryDialog({ unit, onClose }: { unit: Unit; onClose: () => void }) {
  const [rows, setRows] = useState<PriceHist[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setRows(null); setErr(null);
    api.get<PriceHist[]>(`/bookings/units/${unit.id}/price-history`).then((r) => setRows(r.data)).catch((e) => { setErr(errMsg(e)); setRows([]); });
  }, [unit.id]);
  useEffect(() => { load(); }, [load]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Price history — {unit.project} / {unit.room}</DialogTitle>
      <DialogContent>
        {rows === null && <LinearProgress />}
        {err && <LoadError compact what="price history" error={err} onRetry={load} />}
        {rows && !err && rows.length === 0 && <Typography color="text.secondary">No history recorded.</Typography>}
        {rows && rows.length > 0 && (
          <Table size="small">
            <TableHead><TableRow><TableCell>Date</TableCell><TableCell align="right">FQ</TableCell><TableCell align="right">TQ</TableCell><TableCell align="right">TC</TableCell><TableCell>Source</TableCell></TableRow></TableHead>
            <TableBody>
              {rows.map((h) => (
                <TableRow key={h.id}>
                  <TableCell>{formatDate(h.createdAt)}</TableCell>
                  <TableCell align="right">{money(h.priceFQ)}</TableCell>
                  <TableCell align="right">{money(h.priceTQ)}</TableCell>
                  <TableCell align="right">{money(h.priceTC)}</TableCell>
                  <TableCell>{h.source || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

// ข้อมูลโครงการ — media links + bank account + payment plan + facilities (docx บรรทัด 36/39)
function ProjectInfoPanel({ meta }: { meta: ProjectMeta }) {
  const [open, setOpen] = useState(false);
  const links: [string, string | undefined][] = [
    ['Photos', meta.photoLink], ['Video', meta.videoLink], ['Virtual tour', meta.virtualTourLink],
    ['Floor plan', meta.floorPlanLink], ['Unit plan', meta.unitPlanLink], ['Brochure', meta.brochureLink],
    ['Map', meta.mapLink], ['Webpage', meta.webpageLink], ['Marketing', meta.marketingLink],
    ['Draft contract', meta.draftContractLink],
  ];
  const available = links.filter(([, u]) => u);
  const hasDocs = meta.bankAccount || meta.paymentPlan || meta.facilities;
  if (!available.length && !hasDocs && !meta.pitch) return null;
  return (
    <Paper sx={{ p: 1.5, mb: 2, bgcolor: 'grey.50' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ cursor: 'pointer' }} onClick={() => setOpen((o) => !o)}>
        <Typography variant="subtitle2" fontWeight={700}>Project info — {meta.name}</Typography>
        <ExpandMoreRoundedIcon sx={{ transform: open ? 'none' : 'rotate(-90deg)', transition: '0.2s' }} />
      </Stack>
      {meta.pitch && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{meta.pitch}</Typography>}
      <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mt: 1 }}>
        {available.map(([label, url]) => (
          <Button key={label} size="small" variant="outlined" component="a" href={url!} target="_blank" rel="noreferrer" sx={{ textTransform: 'none' }}>{label}</Button>
        ))}
        {available.length === 0 && <Typography variant="caption" color="text.disabled">No media links added yet.</Typography>}
      </Stack>
      <Collapse in={open}>
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {meta.facilities && <Box><Typography variant="caption" fontWeight={700}>Facilities</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{meta.facilities}</Typography></Box>}
          {meta.paymentPlan && <Box><Typography variant="caption" fontWeight={700}>Payment plan</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{meta.paymentPlan}</Typography></Box>}
          {meta.bankAccount && <Box><Typography variant="caption" fontWeight={700}>Company bank account</Typography><Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{meta.bankAccount}</Typography></Box>}
        </Stack>
      </Collapse>
    </Paper>
  );
}

// สร้างคำขอ hold/booking/quotation จากยูนิต — เก็บ 5 ข้อมูลตาม GTG inquiry flow
function RequestDialog({ unit, closers, onClose, onDone }: { unit: Unit; closers: UserRef[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    requestType: 'hold', budget: '', wantType: unit.roomType ?? '', location: '',
    customerName: '', customerAge: '', nationality: '', customerInThailand: 'true',
    familyType: '', buyerType: 'first_time', repeatDetail: '', agencyName: '', closerId: '', note: '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const [initialF] = useState(f);
  const dirty = JSON.stringify(f) !== JSON.stringify(initialF);
  const guard = useUnsavedGuard(dirty);
  const draft = useDraft<typeof f>(`unit-request-${unit.id}`, f);
  const [draftHandled, setDraftHandled] = useState(false);
  const closeForm = () => { if (dirty) draft.clear(); onClose(); };

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await api.post('/unit-requests', {
        requestType: f.requestType, unitId: unit.id, project: unit.project, room: unit.room,
        budget: f.budget || undefined, wantType: f.wantType || undefined, location: f.location || undefined,
        customerName: f.customerName || undefined, customerAge: f.customerAge || undefined, nationality: f.nationality || undefined,
        customerInThailand: f.customerInThailand === 'true', familyType: f.familyType || undefined,
        buyerType: f.buyerType, repeatDetail: f.buyerType === 'repeat' ? (f.repeatDetail || undefined) : undefined,
        agencyName: f.agencyName || undefined, closerId: f.closerId || undefined, note: f.note || undefined,
      });
      draft.clear();
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={guard(closeForm)} maxWidth="sm" fullWidth>
      <DialogTitle>Request — {unit.project} / {unit.room}</DialogTitle>
      <DialogContent>
        {!draftHandled && draft.saved && (
          <Alert severity="info" sx={{ mb: 1.5 }}
            action={<>
              <Button color="inherit" size="small" onClick={() => { if (draft.saved) setF(draft.saved); setDraftHandled(true); }}>Restore</Button>
              <Button color="inherit" size="small" onClick={() => { draft.clear(); setDraftHandled(true); }}>Discard</Button>
            </>}>
            You have an unsaved draft from before.
          </Alert>
        )}
        <Typography variant="caption" color="text.secondary">Capture the 5 qualifying points, then hand off to a Closer for the best offer.</Typography>
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          <TextField select size="small" label="Request type" value={f.requestType} onChange={(e) => set('requestType', e.target.value)}>
            {REQUEST_TYPES.map((t) => <MenuItem key={t.v} value={t.v}>{t.label}</MenuItem>)}
          </TextField>
          <TextField size="small" label="1) Budget" value={f.budget} onChange={(e) => set('budget', e.target.value)} />
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" label="2) Type wanted" value={f.wantType} onChange={(e) => set('wantType', e.target.value)} sx={{ flex: 1 }} />
            <TextField size="small" label="3) Location" value={f.location} onChange={(e) => set('location', e.target.value)} sx={{ flex: 1 }} />
          </Stack>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>4) Customer</Typography>
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" label="Name" value={f.customerName} onChange={(e) => set('customerName', e.target.value)} sx={{ flex: 2 }} />
            <TextField size="small" label="Age" value={f.customerAge} onChange={(e) => set('customerAge', e.target.value)} sx={{ flex: 1 }} />
            <TextField size="small" label="Nationality" value={f.nationality} onChange={(e) => set('nationality', e.target.value)} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" spacing={1.5}>
            <TextField select size="small" label="Where" value={f.customerInThailand} onChange={(e) => set('customerInThailand', e.target.value)} sx={{ flex: 1 }}>
              <MenuItem value="true">In Thailand</MenuItem>
              <MenuItem value="false">Overseas (video call)</MenuItem>
            </TextField>
            <TextField select size="small" label="Family" value={f.familyType} onChange={(e) => set('familyType', e.target.value)} sx={{ flex: 1 }}>
              <MenuItem value="">—</MenuItem><MenuItem value="family">Family</MenuItem>
              <MenuItem value="retiree">Retiree</MenuItem><MenuItem value="single">Single</MenuItem>
            </TextField>
          </Stack>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>5) Buyer</Typography>
          <Stack direction="row" spacing={1.5}>
            <TextField select size="small" label="Buyer type" value={f.buyerType} onChange={(e) => set('buyerType', e.target.value)} sx={{ flex: 1 }}>
              <MenuItem value="first_time">First-time</MenuItem><MenuItem value="repeat">Repeat</MenuItem>
            </TextField>
            {f.buyerType === 'repeat' && (
              <TextField size="small" label="Last project / type / spend" value={f.repeatDetail} onChange={(e) => set('repeatDetail', e.target.value)} sx={{ flex: 2 }} />
            )}
          </Stack>
          <TextField size="small" label="Agency" value={f.agencyName} onChange={(e) => set('agencyName', e.target.value)} />
          <TextField select size="small" label="Assign Closer (optional)" value={f.closerId} onChange={(e) => set('closerId', e.target.value)}>
            <MenuItem value="">— assign later —</MenuItem>
            {closers.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <TextField size="small" label="Note" multiline minRows={2} value={f.note} onChange={(e) => set('note', e.target.value)} />
          {err && <Typography variant="caption" color="error">{err}</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(closeForm)}>Cancel</Button>
        <Button variant="contained" disabled={busy} onClick={save}>Create request</Button>
      </DialogActions>
    </Dialog>
  );
}

// รายการคำขอ + จัดการสถานะ (assign closer / นัดหมาย / won-lost)
function RequestsPanel({ closers, canManage, currentUserId, onChange }: { closers: UserRef[]; canManage: boolean; currentUserId: string; onChange: () => void }) {
  const [rows, setRows] = useState<UnitRequest[] | null>(null);
  const [statusF, setStatusF] = usePageState('priceListRequests.status', '');
  const [manage, setManage] = useState<UnitRequest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr(null);
    api.get<UnitRequest[]>('/unit-requests', { params: { status: statusF || undefined } })
      .then((r) => setRows(r.data)).catch((e) => { setErr(errMsg(e)); setRows([]); });
  }, [statusF]);
  const pg = usePagination(rows ?? [], 'unit-requests');
  useEffect(() => { load(); }, [load]);

  return (
    <Box>
      <Stack direction="row" spacing={1.5} alignItems="center" mb={1.5}>
        <TextField select size="small" label="Status" value={statusF} onChange={(e) => setStatusF(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">All</MenuItem>
          {REQ_STATUSES.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
        </TextField>
        <Typography variant="caption" color="text.secondary">{rows?.length ?? 0} requests</Typography>
      </Stack>
      {rows === null && <Paper><Table size="small"><TableBody><TableSkeleton cols={9} rows={5} /></TableBody></Table></Paper>}
      {err && <LoadError what="requests" error={err} onRetry={load} />}
      {rows && !err && rows.length === 0 && (
        <Paper>
          {statusF
            ? <EmptyState title="No matching requests" message="No requests have this status. Pick another status or show all." onCreate={() => setStatusF('')} createLabel="Show all" />
            : <EmptyState title="No requests yet" message="Request a hold, booking or quotation from an available unit on the Units tab." />}
        </Paper>
      )}
      {rows && rows.length > 0 && (
        <Paper sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Type</TableCell><TableCell>Unit</TableCell><TableCell>Customer</TableCell>
                <TableCell>Agency</TableCell><TableCell>Sales</TableCell><TableCell>Closer</TableCell>
                <TableCell>Status</TableCell><TableCell>Appointment</TableCell><TableCell></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pg.pageRows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell sx={{ textTransform: 'capitalize' }}>{r.requestType}</TableCell>
                  <TableCell>{r.project} / {r.room}</TableCell>
                  <TableCell><Typography variant="caption">{[r.customerName, r.nationality].filter(Boolean).join(', ') || '—'}{r.customerInThailand === false && ' 🌏'}</Typography></TableCell>
                  <TableCell>{r.agencyName || '—'}</TableCell>
                  <TableCell><StaffName name={r.requestedByName} userId={r.requestedById} /></TableCell>
                  <TableCell>{r.closerName ? <StaffName name={r.closerName} userId={r.closerId} /> : <Chip size="small" label="unassigned" sx={{ height: 18 }} />}</TableCell>
                  <TableCell><Chip size="small" color={statusColor(r.status)} label={statusLabel(r.status)} sx={{ height: 20 }} /></TableCell>
                  <TableCell><Typography variant="caption">{r.appointmentAt ? formatDateTime(r.appointmentAt) : '—'}</Typography></TableCell>
                  <TableCell><Button size="small" onClick={() => setManage(r)}>Manage</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePager {...pg.pager} />
        </Paper>
      )}
      {manage && <ManageRequestDialog req={manage} closers={closers} canManage={canManage} currentUserId={currentUserId}
        onClose={() => setManage(null)} onDone={() => { setManage(null); load(); onChange(); }} />}
    </Box>
  );
}

function ManageRequestDialog({ req, closers, canManage, currentUserId, onClose, onDone }: { req: UnitRequest; closers: UserRef[]; canManage: boolean; currentUserId: string; onClose: () => void; onDone: () => void }) {
  const [closerId, setCloserId] = useState(req.closerId ?? '');
  const [closerNote, setCloserNote] = useState(req.closerNote ?? '');
  const [appointmentAt, setAppointmentAt] = useState(req.appointmentAt ? req.appointmentAt.slice(0, 16) : '');
  const [followUpAt, setFollowUpAt] = useState(req.followUpAt ? req.followUpAt.slice(0, 10) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const isCloser = req.closerId === currentUserId || canManage;

  const patch = async (extra: Record<string, unknown>) => {
    setBusy(true); setErr('');
    try { await api.patch(`/unit-requests/${req.id}`, extra); onDone(); }
    catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  const assign = async () => {
    if (!closerId) return;
    setBusy(true); setErr('');
    try { await api.patch(`/unit-requests/${req.id}/assign`, { closerId }); onDone(); }
    catch (e) { setErr(errMsg(e)); setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{req.requestType.toUpperCase()} — {req.project} / {req.room}</DialogTitle>
      <DialogContent>
        <Stack spacing={0.5} sx={{ mb: 2 }}>
          <Typography variant="body2"><b>Budget:</b> {req.budget || '—'} · <b>Type:</b> {req.wantType || '—'} · <b>Location:</b> {req.location || '—'}</Typography>
          <Typography variant="body2"><b>Customer:</b> {[req.customerName, req.nationality].filter(Boolean).join(', ') || '—'} {req.customerInThailand === false ? '(overseas → video call)' : ''}</Typography>
          <Typography variant="body2"><b>Buyer:</b> {req.buyerType || '—'} · <b>Sales:</b> {req.requestedByName ? <StaffName name={req.requestedByName} userId={req.requestedById} inline size={18} /> : '—'}</Typography>
        </Stack>

        {canManage && (
          <Stack direction="row" spacing={1} alignItems="center" mb={2}>
            <TextField select size="small" label="Closer" value={closerId} onChange={(e) => setCloserId(e.target.value)} sx={{ flex: 1 }}>
              <MenuItem value="">—</MenuItem>
              {closers.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
            <Button variant="outlined" size="small" disabled={busy || !closerId} onClick={assign}>Assign</Button>
          </Stack>
        )}

        {isCloser && <>
          <TextField fullWidth size="small" label="Closer note (best offer / story)" multiline minRows={2} value={closerNote} onChange={(e) => setCloserNote(e.target.value)} sx={{ mb: 2 }} />
          <Stack direction="row" spacing={1.5} mb={2}>
            <TextField size="small" type="datetime-local" label="Appointment" InputLabelProps={{ shrink: true }} value={appointmentAt} onChange={(e) => setAppointmentAt(e.target.value)} sx={{ flex: 1 }} />
            <TextField size="small" type="date" label="Follow-up" InputLabelProps={{ shrink: true }} value={followUpAt} onChange={(e) => setFollowUpAt(e.target.value)} sx={{ flex: 1 }} />
          </Stack>
        </>}
        {err && <Typography variant="caption" color="error">{err}</Typography>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        <Button onClick={onClose}>Close</Button>
        {isCloser && <Button disabled={busy} onClick={() => patch({ closerNote, appointmentAt: appointmentAt || null, followUpAt: followUpAt || null })}>Save</Button>}
        {isCloser && <Button color="info" disabled={busy} onClick={() => patch({ status: 'followed_up', followUpAt: followUpAt || null })}>Followed up</Button>}
        {isCloser && <Button color="success" variant="contained" disabled={busy} onClick={() => patch({ status: 'won' })}>Won</Button>}
        {isCloser && <Button color="error" disabled={busy} onClick={() => patch({ status: 'lost' })}>Lost</Button>}
      </DialogActions>
    </Dialog>
  );
}

// #3 — Edit unit info (Price List management). Price change → recorded in version history by the backend.
const UNIT_STATUS = ['available', 'reserved', 'booked', 'sold'];
function EditUnitDialog({ unit, onClose, onSaved }: { unit: Unit; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    floor: unit.floor ?? '', roomType: unit.roomType ?? '', size: unit.size ?? '', view: unit.view ?? '',
    status: unit.status ?? 'available',
    priceFQ: unit.priceFQ != null ? String(unit.priceFQ) : '', priceTQ: unit.priceTQ != null ? String(unit.priceTQ) : '',
    priceTC: unit.priceTC != null ? String(unit.priceTC) : '', furniture: unit.furniture ?? '', note: unit.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const [initialF] = useState(f);
  const guard = useUnsavedGuard(JSON.stringify(f) !== JSON.stringify(initialF));
  const save = async () => {
    if (busy) return;
    for (const [k, label] of [['priceFQ', 'Price FQ'], ['priceTQ', 'Price TQ'], ['priceTC', 'Price TC']] as const) {
      const v = f[k].replace(/,/g, '').trim();
      if (v && (isNaN(Number(v)) || Number(v) < 0)) { setErr(`${label} must be a number of 0 or more`); return; }
    }
    setBusy(true); setErr('');
    // Only what was changed - see unitEditPatch. Sending the whole form wrote the status the
    // dialog opened with back over a hold a deal had taken in the meantime.
    const body = unitEditPatch(initialF, f);
    if (!Object.keys(body).length) { setBusy(false); onSaved(); return; }
    try { await api.patch(`/bookings/units/${unit.id}`, body); onSaved(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={guard(onClose)} maxWidth="sm" fullWidth>
      <DialogTitle>Edit unit · {unit.building ? `${unit.building}-` : ''}{unit.room}</DialogTitle>
      <DialogContent dividers>
        {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Stack direction="row" spacing={2}>
            <TextField size="small" fullWidth label="Floor" value={f.floor} onChange={(e) => upd('floor', e.target.value)} />
            <TextField size="small" fullWidth label="Room Type" value={f.roomType} onChange={(e) => upd('roomType', e.target.value)} />
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField size="small" fullWidth label="Size" value={f.size} onChange={(e) => upd('size', e.target.value)} />
            <TextField size="small" fullWidth label="View" value={f.view} onChange={(e) => upd('view', e.target.value)} />
            <TextField size="small" select fullWidth label="Status" value={f.status} onChange={(e) => upd('status', e.target.value)}>
              {UNIT_STATUS.map((s) => <MenuItem key={s} value={s}>{statusLabel(s)}</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction="row" spacing={2}>
            <TextField size="small" fullWidth label="Price FQ" value={f.priceFQ} onChange={(e) => upd('priceFQ', e.target.value)} />
            <TextField size="small" fullWidth label="Price TQ" value={f.priceTQ} onChange={(e) => upd('priceTQ', e.target.value)} />
            <TextField size="small" fullWidth label="Price TC" value={f.priceTC} onChange={(e) => upd('priceTC', e.target.value)} />
          </Stack>
          <TextField size="small" fullWidth label="Furniture" value={f.furniture} onChange={(e) => upd('furniture', e.target.value)} />
          <TextField size="small" fullWidth label="Note" value={f.note} onChange={(e) => upd('note', e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={guard(onClose)} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

// HR-00047 — Price List PDF files: upload / version history / effective-expiry / preview / download / delete
interface PLFile {
  id: string; project?: string | null; fileUrl: string; fileName: string;
  effectiveDate?: string | null; expiryDate?: string | null; version: number; note?: string | null;
  isActive: boolean; createdAt: string;
}
function PriceListFilesPanel({ canManage }: { canManage: boolean }) {
  const [files, setFiles] = useState<PLFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [upOpen, setUpOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () => { setLoading(true); setErr(null); api.get<PLFile[]>('/bookings/price-list-files').then((r) => setFiles(r.data ?? [])).catch((e) => setErr(errMsg(e))).finally(() => setLoading(false)); };
  useEffect(() => { load(); }, []);
  const del = async (f: PLFile) => { if (!(await confirmAction({ title: `Delete "${f.fileName}" (v${f.version})?`, message: "This can't be undone.", confirmLabel: 'Delete', destructive: true }))) return; try { await api.delete(`/bookings/price-list-files/${f.id}`); load(); } catch (e) { toast.error(errMsg(e)); } };
  const fileHref = (u: string) => (u.startsWith('http') ? u : u);
  const d = (s?: string | null) => formatDate(s);
  return (
    <Box>
      <Stack direction="row" alignItems="center" sx={{ mb: 1.5 }}>
        <Typography variant="subtitle1" fontWeight={700}>Price List PDF files</Typography>
        <Box flexGrow={1} />
        {canManage && <Button variant="contained" size="small" startIcon={<UploadFileRoundedIcon />} onClick={() => setUpOpen(true)}>Upload price list</Button>}
      </Stack>
      {loading ? <Paper variant="outlined"><Table size="small"><TableBody><TableSkeleton cols={7} rows={4} /></TableBody></Table></Paper>
      : err ? <LoadError what="price list files" error={err} onRetry={load} />
      : files.length === 0 ? (
        <Paper variant="outlined">
          <EmptyState title="No price list files yet" message={canManage ? 'Upload a price list PDF so the team can preview and download it.' : 'Price list files appear here once they are uploaded.'}
            onCreate={canManage ? () => setUpOpen(true) : undefined} createLabel="Upload price list" />
        </Paper>
      ) : (
        <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              {['Project', 'File', 'Version', 'Effective', 'Expiry', 'Status', ''].map((h) => <TableCell key={h}>{h}</TableCell>)}
            </TableRow></TableHead>
            <TableBody>
              {files.map((f) => (
                <TableRow key={f.id} hover>
                  <TableCell>{f.project || <em>General</em>}</TableCell>
                  <TableCell>{f.fileName}{f.note ? <Typography variant="caption" color="text.secondary" display="block">{f.note}</Typography> : null}</TableCell>
                  <TableCell>v{f.version}</TableCell>
                  <TableCell>{d(f.effectiveDate)}</TableCell>
                  <TableCell>{d(f.expiryDate)}</TableCell>
                  <TableCell>{f.isActive ? <Chip size="small" color="success" label="Current" /> : <Chip size="small" variant="outlined" label="Old" />}</TableCell>
                  <TableCell align="right">
                    <Button size="small" component="a" href={fileHref(f.fileUrl)} target="_blank" rel="noreferrer">Preview</Button>
                    <ExportOnly><Button size="small" component="a" href={fileHref(f.fileUrl)} download={f.fileName}>Download</Button></ExportOnly>
                    {canManage && <Button size="small" color="error" onClick={() => del(f)}>Delete</Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
      {upOpen && <UploadPLDialog onClose={() => setUpOpen(false)} onDone={() => { setUpOpen(false); load(); }} />}
    </Box>
  );
}
function UploadPLDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ project: '', effectiveDate: '', expiryDate: '', note: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const upd = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const save = async () => {
    if (!file) { setErr('Choose the price list file to upload'); return; }
    if (f.effectiveDate && f.expiryDate && f.expiryDate < f.effectiveDate) { setErr('The expiry date must be on or after the effective date'); return; }
    setBusy(true); setErr('');
    try {
      const fd = new FormData(); fd.append('file', file);
      Object.entries(f).forEach(([k, v]) => { if (v) fd.append(k, v); });
      await api.post('/bookings/price-list-files', fd); onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Upload price list</DialogTitle>
      <DialogContent dividers>
        {err && <Typography color="error" sx={{ mb: 1 }}>{err}</Typography>}
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Button variant="outlined" component="label" startIcon={<UploadFileRoundedIcon />}>
            {file ? file.name : 'Choose PDF / file'}
            <input hidden type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Button>
          <TextField size="small" label="Project (optional)" value={f.project} onChange={(e) => upd('project', e.target.value)} helperText="Leave empty for a general price list" />
          <Stack direction="row" spacing={2}>
            <TextField size="small" fullWidth type="date" label="Effective date" InputLabelProps={{ shrink: true }} value={f.effectiveDate} onChange={(e) => upd('effectiveDate', e.target.value)} />
            <TextField size="small" fullWidth type="date" label="Expiry date" InputLabelProps={{ shrink: true }} value={f.expiryDate} onChange={(e) => upd('expiryDate', e.target.value)} />
          </Stack>
          <TextField size="small" label="Note" value={f.note} onChange={(e) => upd('note', e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || !file}>Upload</Button>
      </DialogActions>
    </Dialog>
  );
}
