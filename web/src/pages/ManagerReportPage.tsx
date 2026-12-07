import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import DrillDown from '../components/DrillDown';
import LoadError from '../components/LoadError';
import IncompleteNotice from '../components/IncompleteNotice';
import PersonChip from '../components/PersonChip';
import SellerTargetsDialog from '../components/SellerTargetsDialog';
import { CardSkeleton } from '../components/Skeletons';
import { presetRange } from '../components/dateRangePresets';
import { PicVisitModal, type PicVisitRef } from './Crm360FlowPage';
import { AuthPhoto } from '../components/LeadPhotosTab';
import { businessToday } from '../utils/today';
import { formatDate, formatDateTime, formatMoney, formatMoneyShort } from '../utils/format';
import { statusLabel } from '../utils/status';

/**
 * Manager Report (owner, 2026-12-05): "the day full reporting from each department, sales, agency,
 * marketing ... big and clear letters ... if we click we can see the data".
 *
 * One request, `GET /manager-report`, and every figure on it is counted by the rule the page that
 * owns it already uses (api/src/manager-report/manager-report.service.ts says which, and the
 * `counting` lines it returns are shown under each section). So the visitors here are CRM 360's,
 * the agency visits and calls are Seller Performance's, the holding deals are the Holding page's.
 * A number here that disagreed with its own page would be worse than no number.
 *
 * Every figure opens the records behind it: office visits open the same drill-down CRM 360 uses
 * (the visits the server tagged while counting), agency visits and calls open the visit plan,
 * where it can be edited and discussed, deals open on the deal board, tasks on the Management board.
 *
 * The range, the person and the open section are kept in the URL, so Back from a record returns to
 * the same report.
 */

type Pace = 'met' | 'on_track' | 'behind' | 'no_target';
type TargetFig = { actual: number; target: number | null; pct: number | null; pace: Pace };
type PlanRow = {
  id: string; date: string; time: string | null; employeeId: string; seller: string; agencyId: string | null; agency: string;
  status: string; done: boolean; summary: string | null; recipient: string | null;
};
type Split = Record<string, { planned: number; done: number }>;
type DealMove = 'reservation' | 'holding' | 'closed' | 'cancelled';
type DealRow = {
  bookingId: string; move: DealMove; at: string; reason: string | null; customer: string; project: string; room: string;
  units: number; value: number; rental: boolean; seller: string; agencyId: string | null; agency: string | null; leadId: string | null;
};
type MoveTotal = { deals: number; units: number; value: number };
type SaleState = 'sold' | 'cancelled';
type SaleRow = {
  id: string; state: SaleState; date: string | null; bookingId: string | null; project: string; room: string; customer: string;
  seller: string; number: string | null; units: number; value: number;
};
type Report = {
  range: { from: string; to: string; today: string; period: string; monthStart: string; asOf: string };
  person: { employeeId: string; name: string; photoUrl: string | null } | null;
  incomplete: boolean; missing: string[];
  counting: Record<string, string>;
  headline: {
    visitors: number; agencyVisits: number; calls: number; callLog: number; onlineLeads: number;
    sold: number; soldValue: number; cancelled: number; cancelledValue: number;
    reserved: number; putOnHold: number; holdingNow: number; adSpend: number;
  };
  visitors: null | {
    total: number; withAgency: number; direct: number; walkIn: number; online: number; call: number;
    oldCustomers: number; newCustomers: number; agencyBroughtCustomer: number; agencyNoCustomer: number;
    orientation: number; meetManagement: number;
    modes: Record<Mode, number> | null;
    purposes: [string, number][];
    projects: { name: string; total: number }[];
    agencies: { name: string; withCustomer: number; withoutCustomer: number }[];
    newAgencies: number;
    drill?: { visits: PicVisitRef[]; tags: Record<string, number[]> };
  };
  agencyVisits: { done: number; planned: number; agencies: number; bySeller: { employeeId: string; seller: string; count: number; agencies: number }[]; rows: PlanRow[] };
  calls: {
    done: number; planned: number; textsDone: number; unmarked: number; rows: PlanRow[];
    log: { total: number; outbound: number; missed: number; rows: {
      id: string; at: string; employeeId: string | null; seller: string; contact: string; direction: string | null; status: string | null;
      durationSec: number | null; leadId: string | null; agencyId: string | null; campaign: boolean;
    }[] };
  };
  onlineLeads: { total: number; byChannel: { key: string; count: number }[]; rows: { id: string; name: string; channel: string | null; at: string; owners: string[] }[] };
  marketing: {
    hasData: boolean; lastDate: string | null; lastSyncedAt: string | null; spend: number; impressions: number; clicks: number; leads: number;
    days: { date: string; spend: number; impressions: number; clicks: number; leads: number }[];
    ads: { adId: string; ad: string; campaign: string; account: string; spend: number; impressions: number; clicks: number; leads: number; days: number; thumbnailUrl: string | null; title: string | null; status: string | null }[];
    freya: { label: string; url: string }[]; companyWide: boolean;
  };
  /** Rooms sold and cancelled: Mango's, as CRM 360's Deals Closed; the deal board only when Mango is not connected. */
  sales: { source: 'mango' | 'agency_care'; sold: { units: number; value: number }; cancelled: { units: number; value: number }; rows: SaleRow[] };
  deals: { reservation: MoveTotal; holding: MoveTotal; closed: MoveTotal; cancelled: MoveTotal; rows: DealRow[]; now: { holding: number; reservation: number; total: number; value: number } | null };
  tasks: { open: number; overdue: number; waiting: number; awaiting: number; team: { employeeId: string; name: string; position: string; photoUrl: string | null; active: number; today: number; overdue: number; waiting: number; workload: string }[] };
  meetings: { id: string; type: string; title: string; date: string; time: string | null; attendees: number; agendaItems: number; actionItems: number }[];
  photos: {
    visits: number; photos: number; rows: (PlanRow & { urls: string[] })[];
    customerReports: { total: number; customers: number; cards: { leadId: string; customer: string; by: string; date: string; at: string; recordIds: string[] }[] };
  };
  sellers: {
    employeeId: string; name: string; code: string | null; position: string | null; photoUrl: string | null;
    split: Split; callLog: number; onlineLeads: number; tasks: { open: number; overdue: number };
    month: { visits: TargetFig; calls: TargetFig; sales: TargetFig & { units: number } };
  }[];
  targets: {
    period: string; visits: TargetFig; calls: TargetFig; sales: TargetFig; sellersWithTargets: number;
    /** Sold by somebody who is not a seller in the table, or under a Mango name nobody has mapped. */
    salesOther: { units: number; value: number; names: string[] } | null;
  };
};

const PRESET_KEYS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This week' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
];
const TARGET_ROLES = ['super_admin', 'admin', 'manager', 'closer'];
const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('en-US');
const MOVE_META: Record<DealMove, { label: string; color: 'primary' | 'warning' | 'success' | 'error' }> = {
  reservation: { label: 'Reservation', color: 'primary' },
  holding: { label: 'Holding', color: 'warning' },
  closed: { label: 'Closed', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'error' },
};
const SALE_META: Record<SaleState, { label: string; color: 'success' | 'error' }> = {
  sold: { label: 'Booked / closed', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'error' },
};
const PACE_META: Record<Pace, { label: string; color: 'success' | 'info' | 'error' | 'default' }> = {
  met: { label: 'Target met', color: 'success' },
  on_track: { label: 'On track', color: 'info' },
  behind: { label: 'Behind', color: 'error' },
  no_target: { label: 'No target', color: 'default' },
};
type Mode = 'marina_office' | 'online_meeting' | 'project_visit';
const MODE_LABEL: Record<Mode, string> = { marina_office: 'At Marina Office', online_meeting: 'Online meeting', project_visit: 'Went to see the project / land' };
const MODES = Object.keys(MODE_LABEL) as Mode[];
const durationText = (s: number | null) => (s == null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

// ── building blocks ───────────────────────────────────────────────────────────────────────────

function Section({ id, title, hint, right, children }: { id: string; title: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Paper id={`mr-${id}`} variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, mb: 2.5, borderRadius: 2, scrollMarginTop: 80 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-start' }} gap={1} sx={{ mb: 1.5 }}>
        <Box>
          <Typography component="h2" sx={{ fontSize: { xs: 20, md: 24 }, fontWeight: 800, lineHeight: 1.2 }}>{title}</Typography>
          {hint && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{hint}</Typography>}
        </Box>
        {right && <Box sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{right}</Box>}
      </Stack>
      {children}
    </Paper>
  );
}

/** A headline figure: big enough to read across a meeting room. */
function BigTile({ label, value, sub, color, onClick, to }: { label: string; value: ReactNode; sub?: ReactNode; color: string; onClick?: () => void; to?: string }) {
  return (
    <DrillDown onClick={onClick} to={to} label={`Open ${label}`}>
      <Paper variant="outlined" sx={{ p: 2, height: '100%', borderRadius: 2, borderTop: '5px solid', borderTopColor: color }}>
        <Typography sx={{ fontSize: 16, fontWeight: 700, color: 'text.secondary' }}>{label}</Typography>
        <Typography sx={{ fontSize: { xs: 36, md: 46 }, fontWeight: 800, lineHeight: 1.1, color, mt: 0.5 }}>{value}</Typography>
        {sub && <Typography sx={{ fontSize: 14, color: 'text.secondary', mt: 0.5 }}>{sub}</Typography>}
      </Paper>
    </DrillDown>
  );
}

/** A figure inside a section. Opens its records when it has any; a zero is plain text. */
function Fig({ label, value, onClick, to, tone }: { label: string; value: ReactNode; onClick?: () => void; to?: string; tone?: string }) {
  const n = typeof value === 'number' ? value : 1;
  return (
    <DrillDown onClick={n > 0 ? onClick : undefined} to={n > 0 ? to : undefined} label={`Open ${label}`}>
      <Box sx={{ p: 1.5, height: '100%', borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
        <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1, color: tone ?? 'text.primary' }}>{typeof value === 'number' ? num(value) : value}</Typography>
        <Typography sx={{ fontSize: 15, fontWeight: 600, color: 'text.secondary', mt: 0.25 }}>{label}</Typography>
      </Box>
    </DrillDown>
  );
}

function Grid({ min = 170, children }: { min?: number; children: ReactNode }) {
  return <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>{children}</Box>;
}

function Empty({ children }: { children: ReactNode }) {
  return <Typography sx={{ py: 2, color: 'text.secondary', fontSize: 15 }}>{children}</Typography>;
}

function PaceChip({ t }: { t: TargetFig }) {
  const m = PACE_META[t.pace];
  return <Chip size="small" color={m.color} variant={t.pace === 'no_target' ? 'outlined' : 'filled'} label={t.pct === null ? m.label : `${t.pct}% · ${m.label}`} sx={{ fontWeight: 700 }} />;
}

function TargetCell({ t, money }: { t: TargetFig; money?: boolean }) {
  const fmt = (n: number) => (money ? formatMoneyShort(n) : num(n));
  return (
    <Box sx={{ minWidth: 140 }}>
      <Typography sx={{ fontSize: 16, fontWeight: 700 }}>
        {fmt(t.actual)}{t.target !== null && <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500 }}> / {fmt(t.target)}</Box>}
      </Typography>
      {t.target !== null && (
        <LinearProgress variant="determinate" value={Math.min(100, t.pct ?? 0)} color={t.pace === 'behind' ? 'error' : t.pace === 'met' ? 'success' : 'primary'}
          sx={{ height: 6, borderRadius: 3, my: 0.5 }} />
      )}
      <PaceChip t={t} />
    </Box>
  );
}

/** A table that opens a record from each row. */
function RowsTable<T>({ rows, cols, onRow, empty, max = 50, total }: {
  rows: T[]; cols: { label: string; render: (r: T) => ReactNode; align?: 'left' | 'right' | 'center'; w?: number }[];
  onRow?: (r: T) => void; empty: string; max?: number;
  /** How many there are in all, when the list carries only the newest of them. */
  total?: number;
}) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <Empty>{empty}</Empty>;
  const shown = all ? rows : rows.slice(0, max);
  return (
    <>
      <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
        <Table size="small">
          <TableHead>
            <TableRow>{cols.map((c) => <TableCell key={c.label} align={c.align} sx={{ fontWeight: 700, fontSize: 14, width: c.w }}>{c.label}</TableCell>)}</TableRow>
          </TableHead>
          <TableBody>
            {shown.map((r, i) => (
              <TableRow key={i} hover={!!onRow} onClick={onRow ? () => onRow(r) : undefined} sx={onRow ? { cursor: 'pointer' } : undefined}>
                {cols.map((c) => <TableCell key={c.label} align={c.align} sx={{ fontSize: 15 }}>{c.render(r)}</TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {rows.length > max && (
        <Button size="small" onClick={() => setAll((a) => !a)} sx={{ mt: 0.5 }}>{all ? 'Show fewer' : `Show ${total && total > rows.length ? 'the newest' : 'all'} ${num(rows.length)}`}</Button>
      )}
      {!!total && total > rows.length && (
        <Typography variant="body2" color="text.secondary">This list carries the newest {num(rows.length)} of {num(total)}. The figures above count all of them.</Typography>
      )}
    </>
  );
}

// ── the page ──────────────────────────────────────────────────────────────────────────────────

export default function ManagerReportPage({ role }: { role?: string }) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const today = businessToday();
  const from = sp.get('mrFrom') || today;
  const to = sp.get('mrTo') || from;
  const personId = sp.get('mrPerson') || '';
  const [custom, setCustom] = useState(false);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [people, setPeople] = useState<{ employeeId: string; name: string }[]>([]);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [dealFilter, setDealFilter] = useState<DealMove | null>(null);
  const [saleFilter, setSaleFilter] = useState<SaleState | null>(null);
  const [visitModal, setVisitModal] = useState<{ pic: string; purpose: string; visits: PicVisitRef[] } | null>(null);
  const canSetTargets = !!role && TARGET_ROLES.includes(role);

  // URL-backed filters: replace, so a date change is not a history step (HubTabs pushes sections).
  const setParams = useCallback((patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  }, [sp, setSp]);
  const setRange = (f: string, t: string) => setParams({ mrFrom: f, mrTo: t });

  useEffect(() => {
    if (from > to) return; // the To picker cannot go before From; a typed URL can - wait for a real range
    let alive = true;
    setLoading(true); setError('');
    api.get<Report>('/manager-report', { params: { from, to, ...(personId ? { employeeId: personId } : {}) } })
      .then((r) => { if (alive) { setData(r.data); setLoadedAt(new Date()); } })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to, personId, reload]);

  // the person picker lists every seller, also when the report is narrowed to one of them
  useEffect(() => {
    api.get<{ sellers: { employeeId: string; name: string }[] }>('/manager-report/targets', { params: { period: today.slice(0, 7) } })
      .then((r) => setPeople(r.data.sellers.map((s) => ({ employeeId: s.employeeId, name: s.name }))))
      .catch(() => setPeople([])); // the picker is a convenience; the report itself still loads
  }, [today]);

  const activePreset = useMemo(() => (custom ? null : PRESET_KEYS.find((p) => {
    const r = presetRange(p.key);
    return r.from === from && r.to === to;
  })?.key ?? null), [custom, from, to]);
  const rangeText = from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  const scrollTo = (id: string) => document.getElementById(`mr-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const openPlan = (r: { id: string }) => nav(`/visits/${r.id}`);
  const personParam = (id: string, name: string) => `&employee=${encodeURIComponent(id)}&who=${encodeURIComponent(name)}`;

  // office visits behind a figure: the union of the tags the server put on them while counting
  const drill = data?.visitors?.drill;
  const visitsOf = (tags: string[]) => {
    if (!drill) return [];
    const idx = new Set(tags.flatMap((t) => drill.tags[t] ?? []));
    return [...idx].map((i) => drill.visits[i]).filter(Boolean);
  };
  const openVisits = (tags: string[], title: string, sub: string) => (drill ? () => {
    const visits = visitsOf(tags);
    if (visits.length) setVisitModal({ pic: title, purpose: sub, visits });
  } : undefined);

  const v = data?.visitors;
  const h = data?.headline;
  const dealRows = (data?.deals.rows ?? []).filter((r) => !dealFilter || r.move === dealFilter);
  const saleRows = (data?.sales.rows ?? []).filter((r) => !saleFilter || r.state === saleFilter);
  const saleSource = data?.sales.source === 'mango' ? ' · Mango' : ' · deal board';
  const maxSpend = Math.max(1, ...(data?.marketing.days ?? []).map((d) => d.spend));

  return (
    <Box>
      {/* ── title, range, person, targets ── */}
      <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, mb: 2.5, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={1.5}>
          <Box>
            <Typography component="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 800, lineHeight: 1.15 }}>Manager Report</Typography>
            <Typography sx={{ fontSize: 17, color: 'text.secondary', mt: 0.5 }}>
              {rangeText}{data?.person ? ` · ${data.person.name}` : ' · Everyone'}
              {loadedAt && <> · live, loaded {loadedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</>}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="flex-start" flexWrap="wrap" useFlexGap>
            {canSetTargets && (
              <Button variant="contained" startIcon={<FlagRoundedIcon />} onClick={() => setTargetsOpen(true)} sx={{ fontWeight: 700, minHeight: 44 }}>
                Set targets
              </Button>
            )}
            <Button variant="outlined" startIcon={<RefreshRoundedIcon />} onClick={() => setReload((n) => n + 1)} disabled={loading} sx={{ minHeight: 44 }}>
              Refresh
            </Button>
          </Stack>
        </Stack>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mt: 2 }}>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap role="group" aria-label="Date range">
            {PRESET_KEYS.map((p) => (
              <Chip key={p.key} label={p.label} onClick={() => { setCustom(false); const r = presetRange(p.key); setRange(r.from, r.to); }}
                color={activePreset === p.key ? 'primary' : 'default'} variant={activePreset === p.key ? 'filled' : 'outlined'}
                sx={{ fontWeight: 700, fontSize: 15, height: 36 }} />
            ))}
            <Chip label="Custom" onClick={() => setCustom(true)} color={!activePreset ? 'primary' : 'default'} variant={!activePreset ? 'filled' : 'outlined'}
              sx={{ fontWeight: 700, fontSize: 15, height: 36 }} />
          </Stack>
          {!activePreset && (
            <Stack direction="row" spacing={1} alignItems="center">
              <TextField size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }} inputProps={{ max: to }}
                onChange={(e) => e.target.value && setRange(e.target.value, e.target.value > to ? e.target.value : to)} />
              <TextField size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }} inputProps={{ min: from }}
                onChange={(e) => e.target.value && setRange(from, e.target.value)} />
            </Stack>
          )}
          <TextField select size="small" label="Person" value={personId} onChange={(e) => setParams({ mrPerson: e.target.value || null })} sx={{ minWidth: 220 }}>
            <MenuItem value="">Everyone</MenuItem>
            {people.map((p) => <MenuItem key={p.employeeId} value={p.employeeId}>{p.name}</MenuItem>)}
            {personId && !people.some((p) => p.employeeId === personId) && <MenuItem value={personId}>{data?.person?.name ?? 'Selected person'}</MenuItem>}
          </TextField>
          {personId && (
            <Tooltip title="Back to everyone"><IconButton onClick={() => setParams({ mrPerson: null })} aria-label="Show everyone"><CloseRoundedIcon /></IconButton></Tooltip>
          )}
        </Stack>
      </Paper>

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {error && <LoadError what="the Manager Report" error={error} onRetry={() => setReload((n) => n + 1)} />}
      {!data && loading && <CardSkeleton />}
      {data?.incomplete && <IncompleteNotice missing={data.missing} onReload={() => setReload((n) => n + 1)} />}

      {data && h && (
        <>
          {/* ── the day at a glance ── */}
          <Box sx={{ display: 'grid', gap: 1.5, mb: 2.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', lg: 'repeat(5, 1fr)' } }}>
            <BigTile label="Visitors at the office" value={num(h.visitors)} color="#2563eb" onClick={() => scrollTo('visitors')}
              sub={v ? `${num(v.withAgency)} with agency · ${num(v.direct)} direct` : undefined} />
            <BigTile label="We visited agencies" value={num(h.agencyVisits)} color="#7c3aed" onClick={() => scrollTo('agency-visits')}
              sub={`${num(data.agencyVisits.agencies)} agencies · ${num(data.agencyVisits.planned)} planned`} />
            <BigTile label="Calls made" value={num(h.calls)} color="#0891b2" onClick={() => scrollTo('calls')}
              sub={`${num(h.callLog)} in the phone log`} />
            <BigTile label="Online leads" value={num(h.onlineLeads)} color="#db2777" onClick={() => scrollTo('online-leads')}
              sub={data.onlineLeads.byChannel.slice(0, 2).map((c) => `${c.key} ${c.count}`).join(' · ') || undefined} />
            <BigTile label="Ad spend" value={formatMoneyShort(h.adSpend)} color="#ea580c" onClick={() => scrollTo('marketing')}
              sub={data.marketing.hasData ? `${num(data.marketing.impressions)} impressions` : 'No ad figures for these days'} />
            <BigTile label="Units booked / closed" value={num(h.sold)} color="#16a34a" onClick={() => { setSaleFilter('sold'); scrollTo('sales'); }}
              sub={`${formatMoneyShort(h.soldValue)}${saleSource}`} />
            <BigTile label="New reservations" value={num(h.reserved)} color="#059669" onClick={() => { setDealFilter('reservation'); scrollTo('deals'); }}
              sub={`${num(h.putOnHold)} put on hold · deal board`} />
            <BigTile label="Holding now" value={num(h.holdingNow)} color="#ca8a04" to="/bookings/holding"
              sub={data.deals.now ? `${num(data.deals.now.reservation)} reserved · on the board today` : 'On the board today'} />
            <BigTile label="Units cancelled" value={num(h.cancelled)} color="#dc2626" onClick={() => { setSaleFilter('cancelled'); scrollTo('sales'); }}
              sub={`${formatMoneyShort(h.cancelledValue)}${saleSource}`} />
            <BigTile label="Overdue tasks" value={num(data.tasks.overdue)} color="#b91c1c" onClick={() => scrollTo('tasks')}
              sub={`${num(data.tasks.open)} open · ${num(data.tasks.awaiting)} awaiting approval`} />
          </Box>

          {/* ── targets, month to date ── */}
          <Section id="targets" title={`Targets · ${data.targets.period}`}
            hint={`Month to date (${formatDate(data.range.monthStart)} – ${formatDate(data.range.asOf)}). ${data.counting.targets ?? ''}`}
            right={canSetTargets ? <Button startIcon={<FlagRoundedIcon />} onClick={() => setTargetsOpen(true)}>Set targets</Button> : undefined}>
            {data.targets.sellersWithTargets === 0 ? (
              <Alert severity="info">No targets are set for {data.targets.period} yet.{canSetTargets ? ' Press Set targets to add sales, agency visit and call targets for each seller.' : ''}</Alert>
            ) : (
              <Grid min={240}>
                <Paper variant="outlined" sx={{ p: 2 }}><Typography sx={{ fontWeight: 700, mb: 1 }}>Sales</Typography><TargetCell t={data.targets.sales} money /></Paper>
                <Paper variant="outlined" sx={{ p: 2 }}><Typography sx={{ fontWeight: 700, mb: 1 }}>Agency visits</Typography><TargetCell t={data.targets.visits} /></Paper>
                <Paper variant="outlined" sx={{ p: 2 }}><Typography sx={{ fontWeight: 700, mb: 1 }}>Calls</Typography><TargetCell t={data.targets.calls} /></Paper>
              </Grid>
            )}
          </Section>

          {/* ── visitors ── */}
          <Section id="visitors" title="Visitors at the office" hint={data.counting.visitors}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/reports?section=crm360')}>CRM 360°</Button>}>
            {!v ? <Empty>The visitor figures could not be read.</Empty> : (
              <>
                <Grid>
                  <Fig label="All visitors" value={v.total} onClick={openVisits(['all'], 'Visitors', 'All visits')} />
                  <Fig label="Agency with customers" value={v.agencyBroughtCustomer} tone="#2563eb"
                    onClick={openVisits(['ab:with:brought:yes', 'ab:without:brought:yes'], 'Agency visits', 'Brought a customer')} />
                  <Fig label="Agency came alone" value={v.agencyNoCustomer}
                    onClick={openVisits(['ab:with:brought:no', 'ab:without:brought:no'], 'Agency visits', 'Came without a customer')} />
                  <Fig label="Walk-in customers" value={v.walkIn} onClick={openVisits(['direct:walkin'], 'Direct customers', 'Walk-in')} />
                  <Fig label="Online customers" value={v.online} onClick={openVisits(['direct:online'], 'Direct customers', 'Online')} />
                  <Fig label="Came after a call" value={v.call} onClick={openVisits(['direct:call'], 'Direct customers', 'Call')} />
                  <Fig label="Old customers (walk-in)" value={v.oldCustomers} onClick={openVisits(['direct:walkin:kind:existing'], 'Walk-in', 'Old customers')} />
                  <Fig label="New customers (walk-in)" value={v.newCustomers} onClick={openVisits(['direct:walkin:kind:new'], 'Walk-in', 'New customers')} />
                  <Fig label="Project orientation" value={v.orientation} onClick={openVisits(['purpose:Project Orientation'], 'Purpose', 'Project Orientation')} />
                  <Fig label="Meet management (promotion)" value={v.meetManagement} onClick={openVisits(['purpose:Meet Management'], 'Purpose', 'Meet Management')} />
                  <Fig label="New agencies" value={v.newAgencies} onClick={openVisits(['newAgency'], 'New agencies', 'First visit')} />
                  {v.modes && <Fig label={MODE_LABEL.project_visit} value={v.modes.project_visit} tone="#16a34a" onClick={openVisits(['mode:all:project_visit'], 'Meeting type', MODE_LABEL.project_visit)} />}
                </Grid>
                <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
                  <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Agencies that visited us</Typography>
                    <RowsTable rows={v.agencies} empty="No agency visited the office in this period." max={12}
                      onRow={(a) => openVisits([`agencyName:${a.name}`], a.name, 'All visits')?.()}
                      cols={[
                        { label: 'Agency', render: (a) => a.name },
                        { label: 'With customer', align: 'right', render: (a) => num(a.withCustomer) },
                        { label: 'Alone', align: 'right', render: (a) => num(a.withoutCustomer) },
                      ]} />
                  </Box>
                  <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Projects we showed</Typography>
                    {v.projects.length ? (
                      <Stack spacing={0.75}>
                        {v.projects.slice(0, 12).map((p) => {
                          const top = Math.max(1, ...v.projects.map((x) => x.total));
                          return (
                            <Box key={p.name}>
                              <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 15 }}>{p.name}</Typography><Typography sx={{ fontSize: 15, fontWeight: 700 }}>{num(p.total)}</Typography></Stack>
                              <LinearProgress variant="determinate" value={(p.total / top) * 100} sx={{ height: 8, borderRadius: 4 }} />
                            </Box>
                          );
                        })}
                      </Stack>
                    ) : <Empty>No project was recorded on the visits in this period.</Empty>}
                    {v.modes && (
                      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                        {MODES.map((k) => (
                          <Chip key={k} label={`${MODE_LABEL[k]}: ${num(v.modes?.[k])}`} variant="outlined"
                            onClick={openVisits([`mode:all:${k}`], 'Meeting type', MODE_LABEL[k])} />
                        ))}
                      </Stack>
                    )}
                  </Box>
                </Box>
              </>
            )}
          </Section>

          {/* ── we visit agencies ── */}
          <Section id="agency-visits" title="We visited agencies" hint={data.counting.agencyVisits}>
            <Grid>
              <Fig label="Visits done" value={data.agencyVisits.done} tone="#7c3aed" onClick={() => document.getElementById('mr-agency-visit-rows')?.scrollIntoView({ behavior: 'smooth' })} />
              <Fig label="Visits planned" value={data.agencyVisits.planned} />
              <Fig label="Agencies visited" value={data.agencyVisits.agencies} />
            </Grid>
            <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', md: '280px 1fr' } }}>
              <Box>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>By seller</Typography>
                <RowsTable rows={data.agencyVisits.bySeller} empty="Nobody visited an agency in this period." max={15}
                  onRow={(r) => setParams({ mrPerson: r.employeeId })}
                  cols={[
                    { label: 'Seller', render: (r) => r.seller },
                    { label: 'Visits', align: 'right', render: (r) => num(r.count) },
                    { label: 'Agencies', align: 'right', render: (r) => num(r.agencies) },
                  ]} />
              </Box>
              <Box id="mr-agency-visit-rows">
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Which agency, by whom, when</Typography>
                <RowsTable rows={data.agencyVisits.rows} empty="No agency visit was done in this period." onRow={openPlan}
                  cols={[
                    { label: 'Date', render: (r) => `${formatDate(r.date)}${r.time ? ` ${r.time}` : ''}`, w: 130 },
                    { label: 'Seller', render: (r) => r.seller },
                    { label: 'Agency', render: (r) => r.agencyId ? <Link component="button" onClick={(e) => { e.stopPropagation(); nav(`/agencies/${r.agencyId}`); }}>{r.agency}</Link> : r.agency },
                    { label: 'Met / summary', render: (r) => [r.recipient, r.summary].filter(Boolean).join(' · ') || '—' },
                  ]} />
              </Box>
            </Box>
          </Section>

          {/* ── calls ── */}
          <Section id="calls" title="Calls" hint={data.counting.calls}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/calls')}>Calls page</Button>}>
            <Grid>
              <Fig label="Call plans done" value={data.calls.done} tone="#0891b2" />
              <Fig label="Call plans planned" value={data.calls.planned} />
              <Fig label="Texts done" value={data.calls.textsDone} />
              {/* the log below is this figure's list: the Calls page takes no range from a link */}
              <Fig label="Calls in the phone log" value={data.calls.log.total} onClick={() => document.getElementById('mr-call-log')?.scrollIntoView({ behavior: 'smooth' })} />
              <Fig label="Outgoing" value={data.calls.log.outbound} />
              <Fig label="Missed / rejected" value={data.calls.log.missed} tone="#dc2626" />
            </Grid>
            <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
              <Box>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Whom we called (call plans)</Typography>
                <RowsTable rows={data.calls.rows} empty="No call plan was done in this period." onRow={openPlan} max={25}
                  cols={[
                    { label: 'Date', render: (r) => formatDate(r.date), w: 110 },
                    { label: 'Seller', render: (r) => r.seller },
                    { label: 'Called', render: (r) => r.recipient || r.agency },
                    { label: 'Summary', render: (r) => r.summary || '—' },
                  ]} />
              </Box>
              <Box id="mr-call-log">
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Phone log</Typography>
                <RowsTable rows={data.calls.log.rows} total={data.calls.log.total} empty="No call in the phone log for this period." max={25}
                  onRow={(c) => nav(c.leadId ? `/customers/${c.leadId}` : c.agencyId ? `/agencies/${c.agencyId}` : '/calls')}
                  cols={[
                    { label: 'Time', render: (c) => formatDateTime(c.at), w: 150 },
                    { label: 'Seller', render: (c) => c.seller },
                    { label: 'Contact', render: (c) => c.contact },
                    { label: 'Result', render: (c) => `${c.direction === 'inbound' ? 'In' : 'Out'} · ${statusLabel(c.status ?? '') || '—'} · ${durationText(c.durationSec)}` },
                  ]} />
              </Box>
            </Box>
          </Section>

          {/* ── online leads ── */}
          <Section id="online-leads" title="Online leads" hint={data.counting.onlineLeads}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/leads-registration')}>Leads report</Button>}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              <Chip color="secondary" label={`${num(data.onlineLeads.total)} leads`} sx={{ fontWeight: 800, fontSize: 16, height: 36 }} />
              {data.onlineLeads.byChannel.map((c) => <Chip key={c.key} variant="outlined" label={`${c.key}: ${num(c.count)}`} sx={{ fontSize: 15, height: 36 }} />)}
            </Stack>
            <RowsTable rows={data.onlineLeads.rows} total={data.onlineLeads.total} empty="No online lead registered in this period." onRow={(l) => nav(`/customers/${l.id}`)}
              cols={[
                { label: 'Registered', render: (l) => formatDateTime(l.at), w: 160 },
                { label: 'Customer', render: (l) => l.name },
                { label: 'Channel', render: (l) => l.channel || '—' },
                { label: 'Owner', render: (l) => l.owners.join(', ') || '—' },
              ]} />
          </Section>

          {/* ── marketing ── */}
          <Section id="marketing" title="Marketing" hint={`${data.counting.marketing ?? ''} Company-wide: ads are not split by seller.`}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/reports?section=marketing')}>Marketing Report</Button>}>
            {!data.marketing.hasData && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                No ad figures for these days.{data.marketing.lastDate ? ` The latest synced day is ${formatDate(data.marketing.lastDate)}.` : ''}
              </Alert>
            )}
            <Grid>
              <Fig label="Spend" value={formatMoney(data.marketing.spend)} tone="#ea580c" />
              <Fig label="Impressions" value={data.marketing.impressions} />
              <Fig label="Clicks" value={data.marketing.clicks} />
              <Fig label="Leads from ads" value={data.marketing.leads} />
            </Grid>
            {data.marketing.days.length > 1 && (
              <Box sx={{ mt: 2 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Spend per day</Typography>
                <Stack spacing={0.5}>
                  {data.marketing.days.map((d) => (
                    <Stack key={d.date} direction="row" spacing={1} alignItems="center">
                      <Typography sx={{ width: 100, fontSize: 14, flexShrink: 0 }}>{formatDate(d.date)}</Typography>
                      <Box sx={{ flex: 1 }}><LinearProgress variant="determinate" value={(d.spend / maxSpend) * 100} color="warning" sx={{ height: 10, borderRadius: 5 }} /></Box>
                      <Typography sx={{ width: 190, fontSize: 14, textAlign: 'right', flexShrink: 0 }}>{formatMoney(d.spend)} · {num(d.impressions)} impr.</Typography>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            )}
            {data.marketing.ads.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Ads, by spend</Typography>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
                  {data.marketing.ads.map((a) => (
                    <Paper key={a.adId} variant="outlined" sx={{ overflow: 'hidden', borderRadius: 1.5 }}>
                      {a.thumbnailUrl ? (
                        <Box component="img" src={a.thumbnailUrl} alt={a.title || a.ad} loading="lazy" referrerPolicy="no-referrer"
                          sx={{ width: '100%', height: 150, objectFit: 'cover', display: 'block', bgcolor: 'action.hover' }} />
                      ) : (
                        <Box sx={{ height: 150, display: 'grid', placeItems: 'center', bgcolor: 'action.hover', color: 'text.secondary', fontSize: 13 }}>No picture synced</Box>
                      )}
                      <Box sx={{ p: 1.25 }}>
                        <Typography sx={{ fontWeight: 700, fontSize: 14 }} noWrap title={a.ad}>{a.ad}</Typography>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }} noWrap title={a.campaign}>{a.campaign}</Typography>
                        <Typography sx={{ fontSize: 14, mt: 0.5 }}><b>{formatMoney(a.spend)}</b> · {num(a.impressions)} impr. · {num(a.clicks)} clicks · {num(a.leads)} leads</Typography>
                      </Box>
                    </Paper>
                  ))}
                </Box>
              </Box>
            )}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center" sx={{ mt: 2 }}>
              <Typography sx={{ fontSize: 14, color: 'text.secondary' }}>Freya reports:</Typography>
              {data.marketing.freya.map((f) => (
                <Button key={f.url} size="small" variant="outlined" href={f.url} target="_blank" rel="noreferrer" endIcon={<OpenInNewRoundedIcon />}>{f.label}</Button>
              ))}
              {data.marketing.lastSyncedAt && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Ad figures synced {formatDateTime(data.marketing.lastSyncedAt)}</Typography>}
            </Stack>
          </Section>

          {/* ── sold and cancelled ── */}
          <Section id="sales" title="Units booked / closed, and cancelled" hint={data.sales.source === 'mango' ? data.counting.sales : data.counting.salesFallback}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/bookings/sold')}>Sold Deals</Button>}>
            <Grid min={200}>
              {(Object.keys(SALE_META) as SaleState[]).map((k) => (
                <DrillDown key={k} onClick={() => setSaleFilter(saleFilter === k ? null : k)} active={saleFilter === k} label={`Show ${SALE_META[k].label} units`}>
                  <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
                    <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1 }}>{num(data.sales[k].units)}</Typography>
                    <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{SALE_META[k].label}</Typography>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{formatMoney(data.sales[k].value)}</Typography>
                  </Box>
                </DrillDown>
              ))}
            </Grid>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, mb: 1 }}>
              <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{saleFilter ? SALE_META[saleFilter].label : 'Which rooms'}</Typography>
              {saleFilter && <Chip size="small" label="Show all" onDelete={() => setSaleFilter(null)} onClick={() => setSaleFilter(null)} />}
            </Stack>
            <RowsTable rows={saleRows} empty={saleFilter === 'cancelled' ? 'No unit was cancelled in this period.' : 'No unit was booked or cancelled in this period.'}
              onRow={(r) => nav(r.bookingId ? `/deals?open=${r.bookingId}` : '/bookings/sold')}
              cols={[
                { label: 'Date', render: (r) => (r.date ? formatDate(r.date) : '—'), w: 120 },
                { label: 'State', render: (r) => <Chip size="small" color={SALE_META[r.state].color} label={SALE_META[r.state].label} /> },
                { label: 'Project · room', render: (r) => `${r.project} · ${r.room}` },
                { label: 'Customer', render: (r) => r.customer },
                { label: 'Seller', render: (r) => r.seller },
                { label: 'Number', render: (r) => r.number || '—' },
                { label: 'Value', align: 'right', render: (r) => formatMoney(r.value) },
              ]} />
          </Section>

          {/* ── deals ── */}
          <Section id="deals" title="Deals that moved on the board" hint={data.counting.deals}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/bookings/holding')}>Holding board</Button>}>
            <Grid min={200}>
              {(Object.keys(MOVE_META) as DealMove[]).map((m) => {
                const t = data.deals[m];
                return (
                  <DrillDown key={m} onClick={() => setDealFilter(dealFilter === m ? null : m)} active={dealFilter === m} label={`Show ${MOVE_META[m].label} deals`}>
                    <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider' }}>
                      <Typography sx={{ fontSize: 30, fontWeight: 800, lineHeight: 1.1 }}>{num(t.deals)}</Typography>
                      <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{MOVE_META[m].label}</Typography>
                      <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{num(t.units)} units · {formatMoneyShort(t.value)}</Typography>
                    </Box>
                  </DrillDown>
                );
              })}
            </Grid>
            {data.deals.now && (
              <Typography sx={{ fontSize: 15, mt: 1.5 }}>
                On the board today: <b>{num(data.deals.now.holding)}</b> holding, <b>{num(data.deals.now.reservation)}</b> reserved, {formatMoneyShort(data.deals.now.value)}.
              </Typography>
            )}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 2, mb: 1 }}>
              <Typography sx={{ fontWeight: 800, fontSize: 17 }}>{dealFilter ? `${MOVE_META[dealFilter].label} deals` : 'Every deal that moved'}</Typography>
              {dealFilter && <Chip size="small" label="Show all" onDelete={() => setDealFilter(null)} onClick={() => setDealFilter(null)} />}
            </Stack>
            <RowsTable rows={dealRows} empty="No deal moved in this period." onRow={(r) => nav(`/deals?open=${r.bookingId}`)}
              cols={[
                { label: 'When', render: (r) => formatDateTime(r.at), w: 150 },
                { label: 'Move', render: (r) => <Chip size="small" color={MOVE_META[r.move].color} label={MOVE_META[r.move].label} /> },
                { label: 'Customer', render: (r) => r.customer },
                { label: 'Project · room', render: (r) => `${r.project} · ${r.room}${r.units > 1 ? ` (${r.units} units)` : ''}` },
                { label: 'Value', align: 'right', render: (r) => `${formatMoneyShort(r.value)}${r.rental ? ' (lease)' : ''}` },
                { label: 'Seller · agency', render: (r) => [r.seller, r.agency].filter((x) => x && x !== '—').join(' · ') || '—' },
              ]} />
          </Section>

          {/* ── tasks ── */}
          <Section id="tasks" title="Pending tasks" hint={data.counting.tasks}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/management')}>Management board</Button>}>
            {(() => {
              const who = data.person ? personParam(data.person.employeeId, data.person.name) : '';
              return (
                <Grid>
                  <Fig label="Open" value={data.tasks.open} to={`/management/tasks?filter=open${who}`} />
                  <Fig label="Overdue" value={data.tasks.overdue} tone="#dc2626" to={`/management/tasks?filter=overdue${who}`} />
                  <Fig label="Waiting for information" value={data.tasks.waiting} to={`/management/tasks?filter=waiting${who}`} />
                  <Fig label="Waiting for approval" value={data.tasks.awaiting} to={`/management/tasks?filter=awaiting${who}`} />
                </Grid>
              );
            })()}
            {data.tasks.team.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Management team</Typography>
                <RowsTable rows={data.tasks.team} empty="" max={20}
                  onRow={(t) => nav(`/management/tasks?filter=open${personParam(t.employeeId, t.name)}`)}
                  cols={[
                    { label: 'Person', render: (t) => <PersonChip name={t.name} photoUrl={t.photoUrl} sub={t.position} /> },
                    { label: 'Open', align: 'right', render: (t) => num(t.active) },
                    { label: 'Due today', align: 'right', render: (t) => num(t.today) },
                    { label: 'Overdue', align: 'right', render: (t) => <Box component="span" sx={{ color: t.overdue ? 'error.main' : undefined, fontWeight: t.overdue ? 800 : undefined }}>{num(t.overdue)}</Box> },
                    { label: 'Waiting', align: 'right', render: (t) => num(t.waiting) },
                  ]} />
              </Box>
            )}
          </Section>

          {/* ── meetings ── */}
          <Section id="meetings" title="Meetings" hint="Management meetings in the period, with their agenda and action items."
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/management/meetings')}>All meetings</Button>}>
            <RowsTable rows={data.meetings} empty="No meeting in this period." onRow={(m) => nav(`/management/meetings/${m.id}`)}
              cols={[
                { label: 'Date', render: (m) => `${formatDate(m.date)}${m.time ? ` ${m.time}` : ''}`, w: 140 },
                { label: 'Meeting', render: (m) => m.title },
                { label: 'Type', render: (m) => statusLabel(m.type) },
                { label: 'People', align: 'right', render: (m) => num(m.attendees) },
                { label: 'Agenda', align: 'right', render: (m) => num(m.agendaItems) },
                { label: 'Actions', align: 'right', render: (m) => num(m.actionItems) },
              ]} />
          </Section>

          {/* ── photo reports ── */}
          <Section id="photos" title="Photo reports" hint={data.counting.photos}>
            <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>
              Customer photo reports · {num(data.photos.customerReports.total)} photos, {num(data.photos.customerReports.customers)} customers
            </Typography>
            {data.photos.customerReports.cards.length === 0 ? <Empty>No photo report was added to a customer in this period.</Empty> : (
              <Box sx={{ display: 'grid', gap: 1.5, mb: 2, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
                {data.photos.customerReports.cards.map((c) => (
                  <Paper key={`${c.leadId}-${c.by}-${c.date}`} variant="outlined" sx={{ p: 1.25, borderRadius: 1.5, cursor: 'pointer', '&:hover': { boxShadow: 2 } }}
                    onClick={() => nav(`/customers/${c.leadId}?tab=${encodeURIComponent('Photo report')}`)}>
                    <Stack direction="row" spacing={0.5} sx={{ mb: 1, overflow: 'hidden' }}>
                      {c.recordIds.slice(0, 4).map((id) => (
                        <Box key={id} sx={{ width: 56, height: 56, borderRadius: 1, overflow: 'hidden', flexShrink: 0 }}><AuthPhoto recordId={id} /></Box>
                      ))}
                      {c.recordIds.length > 4 && <Avatar variant="rounded" sx={{ width: 56, height: 56, fontSize: 14 }}>+{c.recordIds.length - 4}</Avatar>}
                    </Stack>
                    <Typography sx={{ fontWeight: 700, fontSize: 15 }} noWrap>{c.customer}</Typography>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{formatDate(c.date)} · {c.by} · {c.recordIds.length} photo{c.recordIds.length === 1 ? '' : 's'}</Typography>
                  </Paper>
                ))}
              </Box>
            )}
            <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>
              Visit check-in photos · {num(data.photos.photos)} photos on {num(data.photos.visits)} visits
            </Typography>
            {data.photos.rows.length === 0 ? <Empty>No visit with photos in this period.</Empty> : (
              <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
                {data.photos.rows.map((p) => (
                  <Paper key={p.id} variant="outlined" sx={{ p: 1.25, borderRadius: 1.5, cursor: 'pointer', '&:hover': { boxShadow: 2 } }} onClick={() => openPlan(p)}>
                    <Stack direction="row" spacing={0.5} sx={{ mb: 1, overflow: 'hidden' }}>
                      {p.urls.slice(0, 4).map((u) => (
                        <Box key={u} component="img" src={u} alt="" loading="lazy" sx={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 1, flexShrink: 0 }} />
                      ))}
                      {p.urls.length > 4 && <Avatar variant="rounded" sx={{ width: 56, height: 56, fontSize: 14 }}>+{p.urls.length - 4}</Avatar>}
                    </Stack>
                    <Typography sx={{ fontWeight: 700, fontSize: 15 }} noWrap>{p.agency}</Typography>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{formatDate(p.date)} · {p.seller}</Typography>
                    {p.summary && <Typography sx={{ fontSize: 13, mt: 0.5 }} noWrap title={p.summary}>{p.summary}</Typography>}
                  </Paper>
                ))}
              </Box>
            )}
          </Section>

          {/* ── sellers ── */}
          <Section id="sellers" title="Each seller" hint={`The period's work, and ${data.targets.period} against the targets (month to date). Press a name to see the report for that person.`}>
            <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {['Seller', 'Agency visits', 'Visit us', 'Calls', 'Texts', 'Phone log', 'Online leads', 'Tasks open / overdue', 'Visits vs target', 'Calls vs target', 'Sales vs target'].map((c) => (
                      <TableCell key={c} sx={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap' }}>{c}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.sellers.map((s) => (
                    <TableRow key={s.employeeId} hover>
                      <TableCell>
                        <Box sx={{ cursor: 'pointer' }} onClick={() => setParams({ mrPerson: s.employeeId })}>
                          <PersonChip name={s.name} photoUrl={s.photoUrl} sub={s.code ?? undefined} bold />
                        </Box>
                      </TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.split.weVisit?.done)}<Box component="span" sx={{ color: 'text.secondary', fontSize: 13 }}> / {num(s.split.weVisit?.planned)}</Box></TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.split.visitUs?.done)}</TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.split.call?.done)}<Box component="span" sx={{ color: 'text.secondary', fontSize: 13 }}> / {num(s.split.call?.planned)}</Box></TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.split.text?.done)}</TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.callLog)}</TableCell>
                      <TableCell sx={{ fontSize: 16 }}>{num(s.onlineLeads)}</TableCell>
                      <TableCell sx={{ fontSize: 16 }}>
                        <Link component="button" onClick={() => nav(`/management/tasks?filter=open${personParam(s.employeeId, s.name)}`)}>{num(s.tasks.open)}</Link>
                        {' / '}
                        <Link component="button" color={s.tasks.overdue ? 'error' : 'inherit'} onClick={() => nav(`/management/tasks?filter=overdue${personParam(s.employeeId, s.name)}`)}>{num(s.tasks.overdue)}</Link>
                      </TableCell>
                      <TableCell><TargetCell t={s.month.visits} /></TableCell>
                      <TableCell><TargetCell t={s.month.calls} /></TableCell>
                      <TableCell><TargetCell t={s.month.sales} money /></TableCell>
                    </TableRow>
                  ))}
                  {!data.sellers.length && <TableRow><TableCell colSpan={11}><Empty>No active sellers.</Empty></TableCell></TableRow>}
                </TableBody>
              </Table>
            </TableContainer>
            {data.targets.salesOther && (
              <Typography sx={{ fontSize: 15, mt: 1.5 }}>
                Sold in {data.targets.period} by people not in this table: <b>{num(data.targets.salesOther.units)}</b> unit{data.targets.salesOther.units === 1 ? '' : 's'},{' '}
                <b>{formatMoney(data.targets.salesOther.value)}</b> ({data.targets.salesOther.names.join(', ')}). It is in the Sales figure under Targets.
              </Typography>
            )}
          </Section>
        </>
      )}

      {visitModal && (
        <PicVisitModal pic={visitModal.pic} purpose={visitModal.purpose} period={from === to ? from : `${from} – ${to}`}
          visits={visitModal.visits} onClose={() => setVisitModal(null)} />
      )}
      {canSetTargets && (
        <SellerTargetsDialog open={targetsOpen} period={data?.targets.period ?? to.slice(0, 7)} onClose={() => setTargetsOpen(false)}
          onSaved={() => setReload((n) => n + 1)} />
      )}
    </Box>
  );
}
