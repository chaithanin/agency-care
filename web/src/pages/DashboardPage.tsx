import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, Grid, Card, CardContent,
  Dialog, DialogTitle, DialogContent, IconButton, InputAdornment, Divider, MenuItem, Button,
} from '@mui/material';
import {
  Search, Groups, PeopleAlt, Close,
  CheckCircle, DoNotDisturbOn, FiberManualRecord,
} from '@mui/icons-material';
import { Link } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import { toast } from '../components/toast';
import DashboardAppointments from '../components/DashboardAppointments';
import { AuthPhoto } from '../components/LeadPhotosTab';
import DrillDown from '../components/DrillDown';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import { businessDaysAgo, businessToday } from '../utils/today';
import HoldFollowUpDialog, { DEADLINE_COLOR, deadlineText, type HoldDealInfo, type HoldSummary } from '../components/holding/HoldFollowUpDialog';
import CountUp from '../components/ui/CountUp';

/** How the counting numbers on this page read. They take the raw value, not a formatted string. */
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n)}%`;

/** done / planned for one kind of activity. done = completed with a report; planned excludes cancelled / rescheduled / postponed. */
interface DonePlanned { done: number; planned: number }
type SplitBucket = 'weVisit' | 'visitUs' | 'call' | 'text' | 'bringCustomer' | 'callTextUnmarked' | 'other';
interface OvSeller {
  id: string; name: string; code: string; position: string;
  agencies: number;
  /** By kind of activity (owner, 2026-11-30) — api/src/dashboard/seller-activity-split.ts. */
  split?: Record<SplitBucket, DonePlanned>;
  status: string; offReason: string | null;
}

/**
 * The Seller Performance columns, in the order the owner chose (2026-11-30). They replace the old
 * Visit / Calls pair, where "Visit" was every plan that was not the Call / Text workflow.
 */
const SELLER_COLUMNS: { key: SplitBucket; label: string; hint: string }[] = [
  { key: 'weVisit', label: 'We Visit Them', hint: 'Site visits to the agency' },
  { key: 'visitUs', label: 'Visit Us', hint: 'The agency comes to our office' },
  { key: 'call', label: 'Call', hint: 'Call / Text plans recorded as a call, and Call Follow-ups' },
  { key: 'text', label: 'Text', hint: 'Call / Text plans recorded as a text, and LINE follow-ups' },
  { key: 'bringCustomer', label: 'Bring Customer', hint: 'The agency brings a customer' },
];
const pair = (p?: DonePlanned) => `${p?.done ?? 0}/${p?.planned ?? 0}`;

/** The two buckets with no column, by the name the drill-down shows. */
const EXTRA_LABEL: Record<'callTextUnmarked' | 'other', string> = {
  callTextUnmarked: 'Call / Text not marked',
  other: 'Event / other',
};

/** What a row counts that has no column: Call / Text not marked call or text, and events / other plans. */
function sellerExtras(s: OvSeller): { parts: { bucket: 'callTextUnmarked' | 'other'; text: string }[]; long: string } | null {
  const u = s.split?.callTextUnmarked; const o = s.split?.other;
  const parts: { bucket: 'callTextUnmarked' | 'other'; text: string }[] = []; const long: string[] = [];
  if (u?.planned) {
    parts.push({ bucket: 'callTextUnmarked', text: `${u.planned} call/text unmarked` });
    long.push(`${u.planned} planned call/text not yet marked call or text (${u.done} done) — counted in neither Call nor Text`);
  }
  if (o?.planned) {
    parts.push({ bucket: 'other', text: `${o.planned} other` });
    long.push(`${o.planned} event / other plans (${o.done} done) — no column of their own`);
  }
  return parts.length ? { parts, long: long.join('. ') } : null;
}

/**
 * Seller Performance drill-downs (requested 2026-12-03: "when we click the number it should open and
 * show the data"). A "done / planned" cell opens the planned plans behind it, each marked done or
 * not; the AGENCY figure opens the agencies assigned. The server counts both the way the table does
 * (`GET /dashboard/seller-plans` and `/seller-agencies`), so a list has as many rows as the figure.
 */
interface SellerPlanRow {
  id: string; date: string; time: string | null; agencyId: string | null; agency: string;
  status: string; outcome: string | null; done: boolean; reportComplete: boolean; summary: string | null;
}
interface SellerAgencyRow {
  assignmentId: string; assignedAt: string; agencyId: string | null; code: string; name: string;
  level: string | null; zone: string | null; province: string | null; status: string | null; lastVisitAt: string | null;
}
type SellerDrill =
  | { kind: 'plans'; seller: OvSeller; bucket: SplitBucket; label: string; figure: string; rows: SellerPlanRow[] | null; error: string }
  | { kind: 'agencies'; seller: OvSeller; label: string; figure: string; rows: SellerAgencyRow[] | null; error: string };

/**
 * A figure in the Seller Performance table that opens what it counts, through the app's one
 * drill-down primitive (`DrillDown`), so a click means the same thing here as on every dashboard.
 *
 * No `onClick` means nothing to open - "0/0" would only open an empty list - and DrillDown then
 * renders the plain number, with no hover or pointer it could not honour.
 */
function DrillFigure({ text, label, onClick }: { text: string; label: string; onClick?: () => void }) {
  return (
    <DrillDown onClick={onClick} label={onClick ? `Show the ${label}` : undefined}>
      <Box component="span" sx={onClick ? {
        display: 'block', textAlign: 'center', fontWeight: 700, color: 'primary.main',
        textDecoration: 'underline', textUnderlineOffset: 3, px: 1, py: 0.25,
      } : undefined}>
        {text}
      </Box>
    </DrillDown>
  );
}
interface OvAppt { id: string; time: string; seller: string; agency: string; contact: string; type: string; status: string }
interface Overview {
  date: string;
  range: { from: string; to: string };
  newLeads: { total: number; byType: { walk_in: number; online: number; call?: number; agency: number; unspecified: number }; platforms: { key: string; label: string; count: number }[] };
  holdings: number;
  activity: { visitAgency: number; callText: number; officeVisit: number; total: number };
  weekPlan: { planned: number; visitedSuccessfully: number; unableToComplete: number; completionPct: number };
  totals: { activeAgencies: number; assignedAgencies: number; activeAssignments: number; sellers: number };
  attendance: { working: { name: string; code: string }[]; off: { name: string; code: string; reason: string | null }[] };
  sellers: OvSeller[];
  todayAppointments: OvAppt[];
}
interface FilterOpts { teams: { id: string; name: string }[]; sellers: { id: string; name: string; code: string; teamId: string | null; position: string }[] }
interface ComplianceRow { name: string; position: string; planned: number; met: boolean }
/**
 * `agency` and `photoIds` (2026-12-03) are optional on purpose: the page and the API deploy as one
 * image but a browser can hold the old page for a while, and an older answer must still render.
 */
interface NewLeadRow { id: string; name: string; type: string; phone: string; email: string; sales: string; status: string; interestedProject: string; registered: string; agency?: string; photoIds?: string[] }

/**
 * One Photo Evidence thumbnail in the New Leads list.
 *
 * The picture is fetched only once its cell is on screen. A photo can be 2 MB and a month-long
 * range lists hundreds of leads, so loading every one when the list opens would download far more
 * than anyone looks at. The image comes through `AuthPhoto`, i.e. the access-checked photo route —
 * someone who may not see that customer gets "unavailable" here, exactly as on the customer page.
 */
function LeadThumb({ recordId, more, onOpen }: { recordId: string; more: number; onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return undefined; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  const open = (e: { stopPropagation: () => void }) => { e.stopPropagation(); onOpen(); };
  return (
    <Stack direction="row" alignItems="center" gap={0.75}>
      <Box ref={ref} role="button" tabIndex={0} aria-label="Open photo"
        onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } }}
        sx={{ width: 56, height: 56, borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider', flexShrink: 0, cursor: 'pointer', bgcolor: 'action.hover' }}>
        {seen && <AuthPhoto recordId={recordId} style={{ cursor: 'pointer' }} />}
      </Box>
      {more > 0 && <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>+{more}</Typography>}
    </Stack>
  );
}
interface HoldingRow {
  id: string; bookingNo: string; customer: string; phone: string; agency: string; project: string; unit: string; value: number | null; bookingFee: number | null; quota: string; bookingDate: string; sales: string; closer: string;
  /** The hold: the day it began, the day it ends (null = never set), and where it stands against that. */
  holdFrom: string; holdTo: string | null; daysHeld: number; state: HoldSummary['state']; days: number | null;
}
interface PlanRow { id: string; date: string; agency: string; seller: string; status: string; reportComplete: boolean; reason: string }
interface PlanReport {
  id: string; planDate: string; status: string; actionType?: string | null;
  agency?: { code: string; name: string } | null; employee?: { name: string } | null;
  report?: { purposes: string[]; visitType?: string | null; summary?: string | null; conversation?: string | null; problems?: string | null; actionPlan?: string | null; interestLevel?: string | null; newLeads?: number | null; nextVisitDate?: string | null; recipientName?: string | null } | null;
}

const todayStr = () => businessToday();
const fmtDate = (s: string) => formatDate(s);
/** "5 days overdue", "Finishes today", "3 days left" - the hold against its finish date. */
const holdOverdueText = (r: Pick<HoldingRow, 'state' | 'days'>) => (
  r.state === 'overdue' ? deadlineText(r).replace(/ over$/, ' overdue') : r.state === 'today' ? 'Finishes today' : deadlineText(r)
);
const fmtShort = (s: string) => formatDate(s, { day: '2-digit', month: 'short' });

/** Title whose leading word tracks the selected date range. */
function rangeTitle(from: string, to: string): string {
  const t = todayStr();
  if (from === to) {
    if (from === t) return "Today's Overview";
    if (from === businessDaysAgo(1)) return "Yesterday's Overview";
    return `Overview · ${fmtDate(from)}`;
  }
  return `Overview · ${fmtShort(from)} – ${fmtDate(to)}`;
}

/** Small "live now — ignores the date range" marker. */
function LivePill() {
  return (
    <Tooltip title="Live now — a current snapshot, not affected by the date range">
      <Chip size="small" icon={<FiberManualRecord sx={{ fontSize: 10, color: '#16a34a !important' }} />} label="LIVE"
        sx={{ height: 18, fontSize: 10, fontWeight: 700, letterSpacing: '.05em', color: '#16a34a', bgcolor: 'rgba(22,163,74,.12)' }} />
    </Tooltip>
  );
}

export default function DashboardPage() {
  // ── Master date-range (single source of truth) + Team/Seller filters ──
  const [from, setFrom] = useState(todayStr());
  const [to, setTo] = useState(todayStr());
  const [team, setTeam] = useState('');
  const [seller, setSeller] = useState('');
  const [opts, setOpts] = useState<FilterOpts>({ teams: [], sellers: [] });
  const [search, setSearch] = useState('');

  const [ov, setOv] = useState<Overview | null>(null);
  const [dpc, setDpc] = useState<{ totalUsers: number; meetingTarget: number; belowTarget: number; target: number; rows: ComplianceRow[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  // drill state
  const [compDrill, setCompDrill] = useState<{ title: string; rows: ComplianceRow[]; showMet: boolean } | null>(null);
  const [planDrill, setPlanDrill] = useState<{ title: string; rows: PlanRow[] } | null>(null);
  const [report, setReport] = useState<PlanReport | null>(null);
  // New Lead drill (list + inline detail)
  const [nlDrill, setNlDrill] = useState<{ rows: NewLeadRow[]; loading: boolean } | null>(null);
  const [nlInfo, setNlInfo] = useState<NewLeadRow | null>(null);
  /** The Photo Evidence viewer for one lead: its photo record ids and which one is showing. */
  const [nlPhotos, setNlPhotos] = useState<{ name: string; ids: string[]; i: number } | null>(null);
  // Holding drill (list + inline detail)
  const [holdDrill, setHoldDrill] = useState<{ rows: HoldingRow[]; loading: boolean; error?: string } | null>(null);
  const [holdInfo, setHoldInfo] = useState<HoldingRow | null>(null);
  const [holdFollow, setHoldFollow] = useState<HoldDealInfo | null>(null);
  // Activity breakdown drill
  const [actDrill, setActDrill] = useState(false);
  // Seller Performance drill (2026-12-03) - the plans behind a cell, or the agencies behind a row
  const [sellerDrill, setSellerDrill] = useState<SellerDrill | null>(null);
  const [sellerDrillDoneOnly, setSellerDrillDoneOnly] = useState(false);

  const q = () => { const p = new URLSearchParams(); p.set('from', from); p.set('to', to); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };
  const scopeQ = () => { const p = new URLSearchParams(); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };

  useEffect(() => {
    api.get<FilterOpts>('/dashboard/filters').then((r) => setOpts(r.data)).catch(() => {});
  }, []);

  // seller options cascade from the selected team
  const sellerOpts = useMemo(() => opts.sellers.filter((s) => !team || s.teamId === team), [opts.sellers, team]);
  // reset seller if it falls outside the chosen team
  useEffect(() => { if (seller && !sellerOpts.some((s) => s.id === seller)) setSeller(''); }, [team]); // eslint-disable-line

  useEffect(() => {
    setLoading(true);
    setError('');
    Promise.all([
      api.get<Overview>(`/dashboard/overview?${q()}`).then((r) => setOv(r.data)).catch((e) => { setOv(null); setError(errMsg(e)); }),
      // compliance panel is secondary — if it fails the panel just stays hidden
      api.get(`/daily-compliance/kpi?${scopeQ()}`).then((r) => setDpc(r.data)).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [from, to, team, seller, reloadKey]); // eslint-disable-line

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matchWords = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const sellersFiltered = useMemo(() => (ov?.sellers ?? []).filter((s) => !words.length || matchWords(`${s.name} ${s.code} ${s.position}`)), [ov, search]); // eslint-disable-line

  const openPlanDrill = async (bucket: string, title: string) => {
    setPlanDrill({ title, rows: [] });
    try { const r = await api.get<PlanRow[]>(`/dashboard/plan-list?bucket=${bucket}&${scopeQ()}`); setPlanDrill({ title, rows: r.data ?? [] }); }
    catch { setPlanDrill({ title, rows: [] }); }
  };
  /** The range the table is showing, in words, for the drill-down's title. */
  const rangeWords = from === to ? (from === todayStr() ? 'today' : fmtDate(from)) : `${fmtShort(from)} – ${fmtDate(to)}`;
  const openSellerPlans = async (s: OvSeller, bucket: SplitBucket, label: string) => {
    const figure = pair(s.split?.[bucket]);
    setSellerDrillDoneOnly(false);
    setSellerDrill({ kind: 'plans', seller: s, bucket, label, figure, rows: null, error: '' });
    try {
      const p = new URLSearchParams({ employeeId: s.id, bucket, from, to });
      const r = await api.get<SellerPlanRow[]>(`/dashboard/seller-plans?${p.toString()}`);
      setSellerDrill((d) => (d && d.kind === 'plans' && d.seller.id === s.id && d.bucket === bucket ? { ...d, rows: r.data ?? [] } : d));
    } catch (e) {
      setSellerDrill((d) => (d && d.kind === 'plans' && d.seller.id === s.id && d.bucket === bucket ? { ...d, rows: [], error: errMsg(e) } : d));
    }
  };
  const openSellerAgencies = async (s: OvSeller) => {
    setSellerDrill({ kind: 'agencies', seller: s, label: 'Agencies assigned', figure: String(s.agencies), rows: null, error: '' });
    try {
      const r = await api.get<SellerAgencyRow[]>(`/dashboard/seller-agencies?${new URLSearchParams({ employeeId: s.id }).toString()}`);
      setSellerDrill((d) => (d && d.kind === 'agencies' && d.seller.id === s.id ? { ...d, rows: r.data ?? [] } : d));
    } catch (e) {
      setSellerDrill((d) => (d && d.kind === 'agencies' && d.seller.id === s.id ? { ...d, rows: [], error: errMsg(e) } : d));
    }
  };
  const openReport = async (planId: string) => {
    try { const r = await api.get<PlanReport>(`/dashboard/plan/${planId}/report`); setReport(r.data); } catch (e) { toast.error(errMsg(e)); }
  };
  const openNewLeads = async () => {
    setNlDrill({ rows: [], loading: true });
    try { const r = await api.get<NewLeadRow[]>(`/dashboard/new-leads?${q()}`); setNlDrill({ rows: r.data ?? [], loading: false }); }
    catch { setNlDrill({ rows: [], loading: false }); }
  };
  const loadHolding = async () => {
    setHoldDrill((d) => ({ rows: d?.rows ?? [], loading: true }));
    try { const r = await api.get<HoldingRow[]>(`/dashboard/holding?${scopeQ()}`); setHoldDrill({ rows: r.data ?? [], loading: false }); }
    catch (e) { setHoldDrill((d) => ({ rows: d?.rows ?? [], loading: false, error: errMsg(e) })); }
  };
  const openHolding = () => { setHoldDrill(null); void loadHolding(); };
  // The hold's own dialog: its finish date, why it is still on hold, the follow-ups. Same one as Holding / Reservation.
  const openFollowUp = (r: HoldingRow) => setHoldFollow({ id: r.id, bookingNo: r.bookingNo, customer: r.customer, project: r.project || '—', room: r.unit || '—', agency: r.agency || '—' });

  const holdCount = useMemo(() => {
    const rows = holdDrill?.rows ?? [];
    return {
      overdue: rows.filter((r) => r.state === 'overdue').length,
      soon: rows.filter((r) => r.state === 'soon' || r.state === 'today').length,
      none: rows.filter((r) => r.state === 'none').length,
    };
  }, [holdDrill]);

  const nl = ov?.newLeads;
  const breakdown = nl ? [
    ['Walk-in', nl.byType.walk_in], ['Online', nl.byType.online], ['Call', nl.byType.call ?? 0], ['Agency', nl.byType.agency],
    ...(nl.byType.unspecified ? [['Unspecified', nl.byType.unspecified] as [string, number]] : []),
  ] as [string, number][] : [];

  return (
    <Box>
      {/* Header — dynamic title + master date-range */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Typography variant="h5" fontWeight={700}>{rangeTitle(from, to)}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TextField size="small" type="date" label="From" value={from} onChange={(e) => { const v = e.target.value; setFrom(v); if (v > to) setTo(v); }} InputLabelProps={{ shrink: true }} />
          <TextField size="small" type="date" label="To" value={to} onChange={(e) => { const v = e.target.value; setTo(v); if (v < from) setFrom(v); }} InputLabelProps={{ shrink: true }} />
        </Stack>
      </Stack>

      {loading && <LinearProgress sx={{ mb: 1 }} />}

      {/* Search + Team + Seller */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} mb={2}>
        <TextField fullWidth size="small" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search everything — seller / agency / customer / numbers (multiple words at once)"
          InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
        <TextField select size="small" label="Team" value={team} onChange={(e) => setTeam(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value=""><em>All Teams</em></MenuItem>
          {opts.teams.map((tm) => <MenuItem key={tm.id} value={tm.id}>{tm.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label="Seller" value={seller} onChange={(e) => setSeller(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value=""><em>All Sellers</em></MenuItem>
          {sellerOpts.map((s) => <MenuItem key={s.id} value={s.id}>{s.name} ({s.code})</MenuItem>)}
        </TextField>
      </Stack>

      {error && !loading && <LoadError what="the dashboard overview" error={error} onRetry={() => setReloadKey((k) => k + 1)} />}
      {loading && !ov && !error && <CardSkeleton count={3} />}

      {ov && (
        <Box mb={3}>
          {/* Stat cards: New Lead Registered (range) · Holding (live) · Sellers Active Today (live) */}
          {/*
            Label sizes (requested 2026-12-03: "the boss needs to read it clearly"). These labels were
            12px with 10px grey lines under them, which is unreadable from across a desk. The label
            under each figure is now 16px and the line that explains it 13px, in the secondary text
            colour rather than the disabled one. The Compliance row below follows the same sizes.
          */}
          <Grid container spacing={2} mb={1}>
            <Grid item xs={12} sm={6} md={4}>
              <Card variant="outlined" onClick={openNewLeads} sx={{ borderTop: '3px solid #4F46E5', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
                <CardContent sx={{ py: 1.75 }}>
                  <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>New Customer Registered</Typography>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#4F46E5', lineHeight: 1.1 }}>
                    <CountUp value={nl?.total ?? 0} format={int} index={0} />
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>{from === to ? fmtDate(from) : `${fmtShort(from)} – ${fmtDate(to)}`}</Typography>
                  <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
                    {breakdown.map(([lab, n], i) => (
                      <Typography key={lab} variant="body2" sx={{ fontSize: 14 }}>
                        {i > 0 && <Box component="span" sx={{ color: 'text.disabled', mx: 0.4 }}>·</Box>}
                        <b>{lab}</b> {n}
                      </Typography>
                    ))}
                  </Box>
                  {nl && nl.byType.online > 0 && nl.platforms.length > 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ display: 'block', mt: 0.5, fontSize: 13 }}>
                      Online: {nl.platforms.map((p) => `${p.label} ${p.count}`).join(' · ')}
                    </Typography>
                  )}
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <Card variant="outlined" onClick={openHolding} sx={{ borderTop: '3px solid #f59e0b', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#f59e0b', lineHeight: 1.1 }}>
                    <CountUp value={ov.holdings} format={int} index={1} />
                  </Typography>
                  <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Holding</Typography>
                  <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>deals in the Holding stage now</Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <Card variant="outlined" onClick={() => setActDrill(true)} sx={{ borderTop: '3px solid #16a34a', height: '100%', cursor: 'pointer', '&:hover': { boxShadow: 3 } }}>
                <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                  <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                  <Typography variant="h4" fontWeight={800} sx={{ color: '#16a34a', lineHeight: 1.1 }}>
                    <CountUp value={ov.activity.total} format={int} index={2} />
                  </Typography>
                  <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Total Salespeople Activity Today</Typography>
                  <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>visit agency + call/text + office visit</Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* Daily Activity Compliance — live; three clickable boxes */}
          {dpc && (
            <Paper sx={{ p: 2, mb: 2 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.5}>
                <Stack direction="row" alignItems="center" gap={1}>
                  <Typography variant="subtitle1" fontWeight={800}>Daily Activity Compliance</Typography>
                  <LivePill />
                </Stack>
                <Chip size="small" label={`Target ≥ ${dpc.target}`} variant="outlined" />
              </Stack>
              <Grid container spacing={2}>
                {([
                  ['Total Users', dpc.totalUsers, '#6366f1', 'total'],
                  ['Salespeople who meet planning target', dpc.meetingTarget, '#22c55e', 'meeting'],
                  ['Salespeople who don\'t meet planning target', dpc.belowTarget, dpc.belowTarget ? '#ef4444' : '#94a3b8', 'below'],
                ] as [string, number, string, string][]).map(([label, val, color, kind], i) => (
                  <Grid item xs={4} key={label}>
                    <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, cursor: 'pointer', '&:hover': { boxShadow: 3 } }}
                      onClick={() => {
                        const rows = kind === 'meeting' ? dpc.rows.filter((r) => r.met) : kind === 'below' ? dpc.rows.filter((r) => !r.met) : dpc.rows;
                        setCompDrill({ title: label, rows, showMet: kind === 'total' });
                      }}>
                      <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                        <Typography variant="h5" fontWeight={800} sx={{ color }}>
                          <CountUp value={val} format={int} index={i} />
                        </Typography>
                        <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16, lineHeight: 1.3 }}>{label}</Typography>
                      </CardContent>
                    </Card>
                  </Grid>
                ))}
              </Grid>
            </Paper>
          )}

          {/* Plan vs Actual — live this week */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" alignItems="center" gap={1} mb={1.5}>
              <Typography variant="subtitle1" fontWeight={800}>Plan vs Actual</Typography>
              <LivePill />
              <Typography variant="caption" color="text.disabled">this week</Typography>
            </Stack>
            <Grid container spacing={2}>
              {/* Agencies (far-left) — Assigned (scoped) | Active (global). Live counts. */}
              <Grid item xs={12} sm={2.4}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #0891b2', height: '100%' }}>
                  <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                    <Stack direction="row" divider={<Divider orientation="vertical" flexItem />} spacing={1.5} justifyContent="center">
                      <Box>
                        <Typography variant="h5" fontWeight={800} sx={{ color: '#0891b2' }}>
                          <CountUp value={ov.totals.assignedAgencies} format={int} />
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 10.5, lineHeight: 1.2 }}>Total Assigned<br />Agencies</Typography>
                      </Box>
                      <Box>
                        <Typography variant="h5" fontWeight={800} sx={{ color: '#0e7490' }}>
                          <CountUp value={ov.totals.activeAgencies} format={int} index={1} />
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 10.5, lineHeight: 1.2 }}>Total Active<br />Agencies</Typography>
                      </Box>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
              {/*
                `val` is the raw number and `fmt` says how it reads. The last tile used to be the
                string `${completionPct}%`, which a counter cannot interpolate — a pre-formatted
                string is exactly what stopped these tiles animating elsewhere.
              */}
              {([
                ['Planned', ov.weekPlan.planned, '#475569', 'All plans this week', 'planned', int],
                ['Visited Successfully', ov.weekPlan.visitedSuccessfully, '#16a34a', 'Completed successfully', 'visited', int],
                ['Unable to Complete Visit / Call', ov.weekPlan.unableToComplete, '#dc2626', 'Cancelled / couldn’t complete', 'unable', int],
                ['Plan Completion', ov.weekPlan.completionPct, '#7c3aed', `${ov.weekPlan.completionPct}% of planned executed`, '', pct],
              ] as [string, number, string, string, string, (n: number) => string][]).map(([label, val, color, sub, bucket, fmt], i) => (
                <Grid item xs={6} sm={2.4} key={label}>
                  <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, height: '100%', cursor: bucket ? 'pointer' : 'default', '&:hover': bucket ? { boxShadow: 3 } : undefined }}
                    onClick={bucket ? () => openPlanDrill(bucket, label) : undefined}>
                    <CardContent sx={{ py: 1.5, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color }}>
                        <CountUp value={val} format={fmt} index={i} />
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                      <Typography variant="caption" color="text.disabled" sx={{ fontSize: 10 }}>{sub}</Typography>
                    </CardContent>
                  </Card>
                </Grid>
              ))}
            </Grid>
          </Paper>

          {/* Seller table + attendance (boxes 6 / 7) */}
          {/* minmax(0, ...): the seller table scrolls in its own box; with a plain 1fr it made the whole page wider than a phone */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: '2fr 1fr' }, gap: 2 }}>
            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <Groups fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Seller Performance</Typography>
              </Stack>
              <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                Done / planned · {rangeWords} · done = completed with a report · click a number to see what it counts
              </Typography>
              <Box sx={{ maxHeight: 340, overflowY: 'auto', overflowX: 'auto' }}>
                <Table size="small" stickyHeader sx={{ minWidth: 760 }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover', whiteSpace: 'nowrap' } }}>
                    <TableCell>Salesperson</TableCell><TableCell align="center">Agency</TableCell>
                    {SELLER_COLUMNS.map((c) => (
                      <TableCell key={c.key} align="center"><Tooltip title={c.hint}><span>{c.label}</span></Tooltip></TableCell>
                    ))}
                    <TableCell align="center">Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {sellersFiltered.length === 0 ? (
                      <TableRow><TableCell colSpan={SELLER_COLUMNS.length + 3} sx={{ p: 0 }}>
                        {words.length
                          ? <EmptyState title="No matching salespeople" message="Try different search words, or clear the search." />
                          : <EmptyState title="No salespeople yet" message="Salespeople in the selected team appear here." />}
                      </TableCell></TableRow>
                    ) : sellersFiltered.map((s) => {
                      const extras = sellerExtras(s);
                      return (
                      <TableRow key={s.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>{s.name}</Typography><Typography variant="caption" color="text.secondary">{s.code}</Typography>
                          {extras && (
                            <Tooltip title={extras.long}>
                              <Typography variant="caption" color="text.secondary" display="block" sx={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
                                {'+ '}
                                {extras.parts.map((x, i) => (
                                  <Box component="span" key={x.bucket}>
                                    {i > 0 && ' · '}
                                    <Box component="button" type="button" onClick={() => openSellerPlans(s, x.bucket, EXTRA_LABEL[x.bucket])}
                                      aria-label={`Show ${s.name}'s ${EXTRA_LABEL[x.bucket]} plans`}
                                      sx={{ font: 'inherit', color: 'inherit', bgcolor: 'transparent', border: 0, p: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 2 }}>
                                      {x.text}
                                    </Box>
                                  </Box>
                                ))}
                              </Typography>
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell align="center">
                          <DrillFigure text={String(s.agencies)} label={`agencies assigned to ${s.name}`}
                            onClick={s.agencies > 0 ? () => openSellerAgencies(s) : undefined} />
                        </TableCell>
                        {SELLER_COLUMNS.map((c) => (
                          <TableCell key={c.key} align="center">
                            <DrillFigure text={pair(s.split?.[c.key])} label={`${c.label} plans of ${s.name}`}
                              onClick={(s.split?.[c.key]?.planned ?? 0) > 0 ? () => openSellerPlans(s, c.key, c.label) : undefined} />
                          </TableCell>
                        ))}
                        <TableCell align="center">
                          {s.status === 'off'
                            ? <Chip size="small" color="error" icon={<DoNotDisturbOn />} label={s.offReason || 'off'} />
                            : <Chip size="small" color="success" icon={<CheckCircle />} label="Working" />}
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            </Paper>

            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <PeopleAlt fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Who&apos;s Working Today</Typography>
              </Stack>
              <Typography variant="caption" color="success.main" fontWeight={700}>Working ({ov.attendance.working.length})</Typography>
              <Box display="flex" flexWrap="wrap" gap={0.5} mb={1.5} mt={0.5}>
                {ov.attendance.working.map((w) => <Chip key={w.code} size="small" label={w.name} color="success" variant="outlined" />)}
              </Box>
              <Divider />
              <Typography variant="caption" color="error.main" fontWeight={700} sx={{ mt: 1, display: 'block' }}>Off / Leave ({ov.attendance.off.length})</Typography>
              <Box display="flex" flexWrap="wrap" gap={0.5} mt={0.5}>
                {ov.attendance.off.length === 0 ? <Typography variant="caption" color="text.disabled">— None —</Typography>
                  : ov.attendance.off.map((o) => <Chip key={o.code} size="small" label={`${o.name} (${o.reason})`} color="error" variant="outlined" />)}
              </Box>
            </Paper>
          </Box>

          {/* Today's appointments (box 8) — gallery appointments: today's list + figures, and a period */}
          <DashboardAppointments search={search} />
        </Box>
      )}

      {/* ── Compliance drill dialog ── */}
      <Dialog open={!!compDrill} onClose={() => setCompDrill(null)} maxWidth="sm" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>{compDrill?.title} ({compDrill?.rows.length ?? 0})</Typography><Tooltip title="Close"><IconButton onClick={() => setCompDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          <Table size="small">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell align="right">Plans Today</TableCell>{compDrill?.showMet && <TableCell align="center">Met</TableCell>}</TableRow></TableHead>
            <TableBody>
              {(compDrill?.rows ?? []).map((r, i) => (
                <TableRow key={i}>
                  <TableCell>{r.name} <Typography component="span" variant="caption" color="text.secondary">({r.position})</Typography></TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, color: r.met ? 'success.main' : 'error.main' }}>{r.planned}</TableCell>
                  {compDrill?.showMet && <TableCell align="center">{r.met ? <CheckCircle titleAccess="Met" sx={{ fontSize: 16, color: 'success.main' }} /> : <DoNotDisturbOn titleAccess="Not met" sx={{ fontSize: 16, color: 'error.main' }} />}</TableCell>}
                </TableRow>
              ))}
              {(compDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 3 }}>No one here</TableCell></TableRow>}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>

      {/* ── Plan vs Actual drill dialog ── */}
      <Dialog open={!!planDrill} onClose={() => setPlanDrill(null)} maxWidth="md" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>{planDrill?.title} ({planDrill?.rows.length ?? 0})</Typography><Tooltip title="Close"><IconButton onClick={() => setPlanDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          <Table size="small" stickyHeader>
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Seller</TableCell><TableCell>Report</TableCell><TableCell>Reason</TableCell></TableRow></TableHead>
            <TableBody>
              {(planDrill?.rows ?? []).map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openReport(r.id)}>
                  <TableCell>{fmtShort(r.date)}</TableCell>
                  <TableCell>{r.agency}</TableCell>
                  <TableCell>{r.seller}</TableCell>
                  <TableCell><Chip size="small" label={r.reportComplete ? '✓ Completed' : 'Pending'} color={r.reportComplete ? 'success' : 'warning'} variant="outlined" /></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{r.reason || '—'}</Typography></TableCell>
                </TableRow>
              ))}
              {(planDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No plans</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>Click a row to see the report the sales person filled in.</Typography>
        </DialogContent>
      </Dialog>

      {/* ── Seller Performance drill (2026-12-03) ──
          Rendered BEFORE the report modal: a report opened from a row here must sit on top of it. */}
      <Dialog open={!!sellerDrill} onClose={() => setSellerDrill(null)} maxWidth="md" fullWidth>
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
            <Box>
              <Typography fontWeight={700}>
                {sellerDrill?.seller.name} · {sellerDrill?.label}
                <Typography component="span" fontWeight={800} color="primary.main" sx={{ ml: 1 }}>{sellerDrill?.figure}</Typography>
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {sellerDrill?.kind === 'plans'
                  ? `${rangeWords} · done = completed with a report · cancelled, rescheduled and postponed plans are not counted`
                  : 'Agencies this salesperson looks after now (active assignments)'}
              </Typography>
            </Box>
            <Tooltip title="Close"><IconButton onClick={() => setSellerDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip>
          </Stack>
        </DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {sellerDrill && sellerDrill.rows === null && <LinearProgress sx={{ mb: 1 }} />}
          {sellerDrill?.error && <LoadError compact what="this list" error={sellerDrill.error}
            onRetry={() => (sellerDrill.kind === 'plans'
              ? openSellerPlans(sellerDrill.seller, sellerDrill.bucket, sellerDrill.label)
              : openSellerAgencies(sellerDrill.seller))} />}

          {sellerDrill?.kind === 'plans' && sellerDrill.rows && !sellerDrill.error && (() => {
            const all = sellerDrill.rows;
            const doneCount = all.filter((r) => r.done).length;
            const shown = sellerDrillDoneOnly ? all.filter((r) => r.done) : all;
            return (
              <>
                <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap">
                  <Chip label={`Planned (${all.length})`} onClick={() => setSellerDrillDoneOnly(false)}
                    color={!sellerDrillDoneOnly ? 'primary' : 'default'} variant={!sellerDrillDoneOnly ? 'filled' : 'outlined'} />
                  <Chip label={`Done (${doneCount})`} onClick={() => setSellerDrillDoneOnly(true)}
                    color={sellerDrillDoneOnly ? 'success' : 'default'} variant={sellerDrillDoneOnly ? 'filled' : 'outlined'} />
                </Stack>
                <Table size="small" stickyHeader>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                    <TableCell>Date</TableCell><TableCell>Agency</TableCell><TableCell>Status</TableCell><TableCell>Report</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {shown.map((r) => (
                      <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => openReport(r.id)}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {fmtShort(r.date)}{r.time ? ` · ${r.time}` : ''}
                        </TableCell>
                        <TableCell>
                          {r.agencyId
                            ? <Link to={`/agencies/${r.agencyId}`} onClick={(e) => e.stopPropagation()}>{r.agency || '—'}</Link>
                            : (r.agency || '—')}
                          {r.summary && (
                            <Typography variant="caption" color="text.secondary" display="block" noWrap sx={{ maxWidth: 360 }}>{r.summary}</Typography>
                          )}
                        </TableCell>
                        <TableCell><Chip size="small" label={statusLabel(r.status)} color={statusColor(r.status, 'plan')} /></TableCell>
                        <TableCell>
                          <Chip size="small" variant="outlined"
                            label={r.done ? '✓ Done' : r.reportComplete ? 'Report written' : 'No report yet'}
                            color={r.done ? 'success' : r.reportComplete ? 'info' : 'warning'} />
                        </TableCell>
                      </TableRow>
                    ))}
                    {shown.length === 0 && (
                      <TableRow><TableCell colSpan={4} align="center" sx={{ color: 'text.secondary', py: 3 }}>
                        {sellerDrillDoneOnly ? 'None of these is done yet' : 'No plans'}
                      </TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
                <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>
                  Click a row to see the report the salesperson filled in, or the agency name to open the agency.
                </Typography>
              </>
            );
          })()}

          {sellerDrill?.kind === 'agencies' && sellerDrill.rows && !sellerDrill.error && (
            <Table size="small" stickyHeader>
              <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell align="right">No.</TableCell><TableCell>Agency</TableCell><TableCell>Level</TableCell>
                <TableCell>Zone</TableCell><TableCell>Assigned</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {sellerDrill.rows.map((a, i) => (
                  <TableRow key={a.assignmentId} hover>
                    <TableCell align="right" sx={{ color: 'text.secondary' }}>{i + 1}</TableCell>
                    <TableCell>
                      {a.agencyId ? <Link to={`/agencies/${a.agencyId}`}>{a.name || a.code}</Link> : (a.name || a.code)}
                      <Typography variant="caption" color="text.secondary" display="block">
                        {[a.code, a.status && a.status !== 'active' ? a.status : ''].filter(Boolean).join(' · ')}
                      </Typography>
                    </TableCell>
                    <TableCell>{a.level ?? '—'}</TableCell>
                    <TableCell>{[a.zone, a.province].filter(Boolean).join(' · ') || '—'}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtShort(a.assignedAt.slice(0, 10))}</TableCell>
                  </TableRow>
                ))}
                {sellerDrill.rows.length === 0 && (
                  <TableRow><TableCell colSpan={5} align="center" sx={{ color: 'text.secondary', py: 3 }}>No agencies assigned</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Report summary modal ── */}
      <Dialog open={!!report} onClose={() => setReport(null)} maxWidth="sm" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Visit Report</Typography><Tooltip title="Close"><IconButton onClick={() => setReport(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {report && (
            <Box>
              <Typography variant="body2" fontWeight={700}>{report.agency?.code} {report.agency?.name}</Typography>
              <Typography variant="caption" color="text.secondary">{fmtDate(report.planDate)} · {report.employee?.name} · <Chip size="small" label={statusLabel(report.status)} color={statusColor(report.status, 'plan')} sx={{ height: 18 }} /></Typography>
              {!report.report ? (
                <Typography variant="body2" color="text.disabled" sx={{ mt: 2 }}>No report was filled in for this plan yet.</Typography>
              ) : (
                <Stack spacing={1.25} sx={{ mt: 2 }}>
                  {([['Meeting Summary', report.report.summary], ['Conversation', report.report.conversation], ['Problems', report.report.problems], ['Next Action', report.report.actionPlan], ['Interest Level', report.report.interestLevel], ['Recipient', report.report.recipientName]] as [string, string | null | undefined][])
                    .filter(([, v]) => v && String(v).trim())
                    .map(([lab, v]) => (
                      <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2">{v}</Typography></Box>
                    ))}
                  {report.report.newLeads ? <Box><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">New Leads</Typography><Typography variant="body2">{report.report.newLeads}</Typography></Box> : null}
                </Stack>
              )}
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* ── New Lead Registered drill: list ── */}
      <Dialog open={!!nlDrill} onClose={() => setNlDrill(null)} maxWidth="lg" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>New Customers Registered ({nlDrill?.rows.length ?? 0})<Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{from === to ? fmtDate(from) : `${fmtShort(from)} – ${fmtDate(to)}`}</Typography></Typography><Tooltip title="Close"><IconButton onClick={() => setNlDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {nlDrill?.loading && <LinearProgress sx={{ mb: 1 }} />}
          <Table size="small" stickyHeader>
            <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}><TableCell>Name</TableCell><TableCell>Type</TableCell><TableCell>Registered</TableCell><TableCell>Sales</TableCell><TableCell>Agency</TableCell><TableCell>Phone</TableCell><TableCell>Photo</TableCell></TableRow></TableHead>
            <TableBody>
              {(nlDrill?.rows ?? []).map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setNlInfo(r)}>
                  <TableCell sx={{ fontWeight: 600 }}>{r.name}</TableCell>
                  <TableCell><Typography variant="caption">{r.type}</Typography></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{fmtShort(r.registered)}</Typography></TableCell>
                  <TableCell><Typography variant="caption">{r.sales}</Typography></TableCell>
                  {/* Which agency brought the customer, then the Photo Evidence (2026-12-03). */}
                  <TableCell><Typography variant="body2" fontWeight={r.agency ? 600 : 400} color={r.agency ? 'text.primary' : 'text.secondary'}>{r.agency || '—'}</Typography></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{r.phone || '—'}</Typography></TableCell>
                  <TableCell>
                    {r.photoIds?.length
                      ? <LeadThumb recordId={r.photoIds[0]} more={r.photoIds.length - 1} onOpen={() => setNlPhotos({ name: r.name, ids: r.photoIds ?? [], i: 0 })} />
                      : <Typography variant="caption" color="text.secondary">—</Typography>}
                  </TableCell>
                </TableRow>
              ))}
              {!nlDrill?.loading && (nlDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ color: 'text.secondary', py: 3 }}>No new customers in this range</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>Click a customer to see the details, or a photo to enlarge it.</Typography>
        </DialogContent>
      </Dialog>

      {/* Photo Evidence viewer for one lead (2026-12-03): opened from a thumbnail in the list or in Lead Details. */}
      <Dialog open={!!nlPhotos} onClose={() => setNlPhotos(null)} maxWidth="lg">
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
            <Typography fontWeight={700}>
              {nlPhotos?.name}
              {nlPhotos && nlPhotos.ids.length > 1 && (
                <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{nlPhotos.i + 1} / {nlPhotos.ids.length}</Typography>
              )}
            </Typography>
            <Tooltip title="Close"><IconButton onClick={() => setNlPhotos(null)} aria-label="Close"><Close /></IconButton></Tooltip>
          </Stack>
        </DialogTitle>
        <DialogContent dividers sx={{ textAlign: 'center' }}>
          <Box sx={{ minWidth: 280, minHeight: 200, display: 'grid', placeItems: 'center' }}>
            {nlPhotos && (
              <AuthPhoto key={nlPhotos.ids[nlPhotos.i]} recordId={nlPhotos.ids[nlPhotos.i]}
                style={{ objectFit: 'contain', maxWidth: '85vw', maxHeight: '70vh', width: 'auto', height: 'auto', cursor: 'default' }} />
            )}
          </Box>
          {nlPhotos && nlPhotos.ids.length > 1 && (
            <Stack direction="row" justifyContent="center" gap={1} mt={1.5}>
              <Button size="small" variant="outlined" disabled={nlPhotos.i === 0} onClick={() => setNlPhotos((p) => (p ? { ...p, i: p.i - 1 } : p))}>Previous</Button>
              <Button size="small" variant="outlined" disabled={nlPhotos.i === nlPhotos.ids.length - 1} onClick={() => setNlPhotos((p) => (p ? { ...p, i: p.i + 1 } : p))}>Next</Button>
            </Stack>
          )}
        </DialogContent>
      </Dialog>

      {/* ── New Lead inline info modal ── */}
      <Dialog open={!!nlInfo} onClose={() => setNlInfo(null)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Customer Details</Typography><Tooltip title="Close"><IconButton onClick={() => setNlInfo(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {nlInfo && (
            <Stack spacing={1.25}>
              <Box><Typography variant="h6" fontWeight={800}>{nlInfo.name}</Typography><Chip size="small" label={nlInfo.type} variant="outlined" sx={{ mt: 0.5 }} /></Box>
              {([
                ['Contact', [nlInfo.phone, nlInfo.email].filter(Boolean).join(' · ')],
                ['Assigned Sales', nlInfo.sales],
                ['Agency', nlInfo.agency ?? ''],
                ['Status', nlInfo.status],
                ['Interested Project', nlInfo.interestedProject],
                ['Registered', fmtDate(nlInfo.registered)],
              ] as [string, string][]).filter(([, v]) => v && v.trim()).map(([lab, v]) => (
                <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2">{v}</Typography></Box>
              ))}
              {!!nlInfo.photoIds?.length && (
                <Box>
                  <Typography variant="caption" color="text.secondary" fontWeight={700} display="block" mb={0.5}>Photo Evidence ({nlInfo.photoIds.length})</Typography>
                  <Stack direction="row" gap={0.75} flexWrap="wrap">
                    {nlInfo.photoIds.map((pid, i) => (
                      <LeadThumb key={pid} recordId={pid} more={0} onOpen={() => setNlPhotos({ name: nlInfo.name, ids: nlInfo.photoIds ?? [], i })} />
                    ))}
                  </Stack>
                </Box>
              )}
              <Button component={Link} to={`/customers/${nlInfo.id}`} variant="outlined" size="small" sx={{ alignSelf: 'flex-start', mt: 0.5 }}>→ Open the customer page</Button>
            </Stack>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Holding drill: list ── */}
      <Dialog open={!!holdDrill} onClose={() => setHoldDrill(null)} maxWidth="lg" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Holding Deals ({holdDrill?.rows.length ?? 0})<LivePill /></Typography><Tooltip title="Close"><IconButton onClick={() => setHoldDrill(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers sx={{ overflowX: 'auto' }}>
          {holdDrill?.loading && <LinearProgress sx={{ mb: 1 }} />}
          {holdDrill?.error && <LoadError what="the holding deals" error={holdDrill.error} compact onRetry={() => void loadHolding()} />}
          {!!holdDrill?.rows.length && (
            <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5}>
              <Chip size="small" color={holdCount.overdue ? 'error' : 'default'} label={`${holdCount.overdue} overdue`} />
              <Chip size="small" color={holdCount.soon ? 'warning' : 'default'} label={`${holdCount.soon} finish within 3 days`} />
              <Chip size="small" variant="outlined" label={`${holdCount.none} with no finish date`} />
            </Stack>
          )}
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                <TableCell>Customer</TableCell><TableCell>Agency</TableCell><TableCell>Holding date</TableCell><TableCell>Project</TableCell>
                <TableCell>Holding finish</TableCell><TableCell align="right">Value</TableCell><TableCell>Sales</TableCell><TableCell>Overdue</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(holdDrill?.rows ?? []).map((r) => (
                <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setHoldInfo(r)}>
                  <TableCell sx={{ fontWeight: 600 }}>{r.customer}</TableCell>
                  <TableCell><Typography variant="caption">{r.agency || '—'}</Typography></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <Typography variant="body2">{fmtDate(r.holdFrom)}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.daysHeld === 0 ? 'since today' : `${r.daysHeld} day${r.daysHeld === 1 ? '' : 's'} on hold`}</Typography>
                  </TableCell>
                  <TableCell><Typography variant="caption">{r.project || '—'}</Typography></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.holdTo
                      ? <Typography variant="body2">{fmtDate(r.holdTo)}</Typography>
                      : <Button size="small" sx={{ ml: -0.75 }} onClick={(e) => { e.stopPropagation(); openFollowUp(r); }}>Set finish date</Button>}
                  </TableCell>
                  <TableCell align="right"><Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(r.value)}</Typography></TableCell>
                  <TableCell><Typography variant="caption">{r.sales || '—'}</Typography></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {r.state === 'none'
                      ? <Typography variant="caption" color="text.secondary">No finish date</Typography>
                      : <Chip size="small" color={DEADLINE_COLOR[r.state]} variant={r.state === 'ok' ? 'outlined' : 'filled'} label={holdOverdueText(r)} sx={{ fontWeight: 700 }} />}
                  </TableCell>
                </TableRow>
              ))}
              {!holdDrill?.loading && !holdDrill?.error && (holdDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ color: 'text.secondary', py: 3 }}>No holding deals</TableCell></TableRow>}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Holding date = the day the deal went on hold. Holding finish = the deal&apos;s expiry date. Click a deal to see its details.
          </Typography>
        </DialogContent>
      </Dialog>

      {/* ── Holding inline info modal ── */}
      <Dialog open={!!holdInfo} onClose={() => setHoldInfo(null)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Holding Deal</Typography><Tooltip title="Close"><IconButton onClick={() => setHoldInfo(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {holdInfo && (
            <Stack spacing={1.25}>
              <Box><Typography variant="h6" fontWeight={800}>{holdInfo.customer}</Typography>{holdInfo.phone && <Typography variant="caption" color="text.secondary">{holdInfo.phone}</Typography>}</Box>
              {([
                ['Agency', holdInfo.agency],
                ['Sales / Closer', [holdInfo.sales, holdInfo.closer].filter(Boolean).join(' / ')],
                ['Project / Unit', [holdInfo.project, holdInfo.unit].filter(Boolean).join(' · ')],
                ['Selling Price', holdInfo.value != null ? formatMoney(holdInfo.value) : ''],
                ['Booking Fee', holdInfo.bookingFee != null ? formatMoney(holdInfo.bookingFee) : ''],
                ['Quota', holdInfo.quota],
                ['Stage', 'Holding'],
                ['Booking Date', holdInfo.bookingDate ? fmtDate(holdInfo.bookingDate) : ''],
                ['Holding date', `${fmtDate(holdInfo.holdFrom)} · ${holdInfo.daysHeld} day${holdInfo.daysHeld === 1 ? '' : 's'} on hold`],
                ['Holding finish', holdInfo.holdTo ? `${fmtDate(holdInfo.holdTo)} · ${holdOverdueText(holdInfo)}` : 'Not set'],
              ] as [string, string][]).filter(([, v]) => v && v.trim()).map(([lab, v]) => (
                <Box key={lab}><Typography variant="caption" color="text.secondary" fontWeight={700} display="block">{lab}</Typography><Typography variant="body2">{v}</Typography></Box>
              ))}
              <Stack direction="row" gap={1} flexWrap="wrap" mt={0.5}>
                <Button variant="contained" size="small" onClick={() => { const r = holdInfo; setHoldInfo(null); openFollowUp(r); }}>{holdInfo.holdTo ? 'Follow up' : 'Set finish date'}</Button>
                <Button component={Link} to={`/deals?q=${encodeURIComponent(holdInfo.bookingNo)}`} variant="outlined" size="small">→ Open the deal</Button>
              </Stack>
            </Stack>
          )}
        </DialogContent>
      </Dialog>
      <HoldFollowUpDialog deal={holdFollow} onClose={() => setHoldFollow(null)} onChanged={() => void loadHolding()} />

      {/* ── Activity breakdown drill ── */}
      <Dialog open={actDrill} onClose={() => setActDrill(false)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Total Salespeople Activity Today<LivePill /></Typography><Tooltip title="Close"><IconButton onClick={() => setActDrill(false)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
        <DialogContent dividers>
          {ov && (
            <Stack spacing={1}>
              {([
                ['Visit Agency', ov.activity.visitAgency, 'check-ins logged'],
                ['Call / Text', ov.activity.callText, 'calls & texts logged'],
                ['Office Visit', ov.activity.officeVisit, 'office visits logged'],
              ] as [string, number, string][]).map(([lab, n, sub]) => (
                <Stack key={lab} direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.75, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Box><Typography variant="body2" fontWeight={700}>{lab}</Typography><Typography variant="caption" color="text.disabled">{sub}</Typography></Box>
                  <Typography variant="h6" fontWeight={800} sx={{ color: '#16a34a' }}>{n}</Typography>
                </Stack>
              ))}
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ pt: 0.75 }}>
                <Typography variant="body2" fontWeight={800}>Total activities</Typography>
                <Typography variant="h5" fontWeight={800} sx={{ color: '#16a34a' }}>{ov.activity.total}</Typography>
              </Stack>
            </Stack>
          )}
        </DialogContent>
      </Dialog>

    </Box>
  );
}
