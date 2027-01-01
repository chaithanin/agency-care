import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Tooltip, Typography, Grid, Card, CardContent,
  Dialog, DialogTitle, DialogContent, IconButton, InputAdornment, Divider, Link, MenuItem, Button,
} from '@mui/material';
import {
  Search, Groups, PeopleAlt, Close,
  CheckCircle, DoNotDisturbOn, FiberManualRecord,
} from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { CardSkeleton } from '../components/Skeletons';
import DashboardAppointments from '../components/DashboardAppointments';
import DrillDown from '../components/DrillDown';
import ActivityPlanTable, { type ActivityPlanRow } from '../components/ActivityPlanTable';
import ReportMark, { type ReportState } from '../components/ReportMark';
import SearchField, { NoMatchRow, useTextFilter } from '../components/SearchField';
import ActivityTodayDialog from '../components/dashboard/ActivityTodayDialog';
import AgencyTable, { type AgencyListRow } from '../components/dashboard/AgencyTable';
import ListDialog from '../components/dashboard/ListDialog';
import NewCustomersDialog from '../components/dashboard/NewCustomersDialog';
import { ACTIVITY_LINES, type ActivityNumbers } from '../utils/activityToday';
import { CALL_OR_TEXT_OPEN } from '../utils/planCategory';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate, formatMoney } from '../utils/format';
import { phoneCards } from '../utils/phoneCards';
import { businessDaysAgo, businessToday } from '../utils/today';
import HoldFollowUpDialog, { DEADLINE_COLOR, deadlineText, type HoldDealInfo, type HoldSummary } from '../components/holding/HoldFollowUpDialog';
import CountUp from '../components/ui/CountUp';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';
import { getOverview } from '../api/intelligence';
import { RecordsDialog } from '../components/intelligence/IntelRecords';
import type { Drill } from '../components/intelligence/intelModel';
import { homeSalesFilters, homeSalesFrom, isNotForThisAccount, type HomeSales } from '../utils/homeSales';
import { useOnChange } from '../hooks/useOnChange';

/** Where Seller Performance and Who's Working Today sit side by side: below it, one under the other. */
const SIDE_BY_SIDE = '@media (min-width: 1760px)';

/** How the counting numbers on this page read. They take the raw value, not a formatted string. */
const int = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n)}%`;

/** done / planned for one kind of activity. done = it was made (the report is a mark of its own); planned excludes cancelled / rescheduled / postponed. */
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
  { key: 'call', label: 'Call', hint: 'Our calls to the agency, and Call Follow-ups' },
  { key: 'text', label: 'Text', hint: 'Our messages to the agency, and LINE follow-ups' },
  { key: 'bringCustomer', label: 'Bring Customer', hint: 'The agency brings a customer' },
];
const pair = (p?: DonePlanned) => `${p?.done ?? 0}/${p?.planned ?? 0}`;

/** The two buckets with no column, by the name the drill-down shows. */
const EXTRA_LABEL: Record<'callTextUnmarked' | 'other', string> = {
  callTextUnmarked: CALL_OR_TEXT_OPEN,
  other: 'Other activities',
};

/** What a row counts that has no column: a call or text nobody said which, and the other kinds of activity. */
function sellerExtras(s: OvSeller): { parts: { bucket: 'callTextUnmarked' | 'other'; text: string }[]; long: string } | null {
  const u = s.split?.callTextUnmarked; const o = s.split?.other;
  const parts: { bucket: 'callTextUnmarked' | 'other'; text: string }[] = []; const long: string[] = [];
  if (u?.planned) {
    parts.push({ bucket: 'callTextUnmarked', text: `${u.planned} call or text not chosen` });
    long.push(`${u.planned} planned and not yet marked call or text (${u.done} made) — counted in neither Call nor Text`);
  }
  if (o?.planned) {
    parts.push({ bucket: 'other', text: `${o.planned} other` });
    long.push(`${o.planned} other activities (${o.done} made): Agency Called Us, Agency Texted Us, Old Customer, Orientation, New Agency and events — no column of their own`);
  }
  return parts.length ? { parts, long: long.join('. ') } : null;
}

/**
 * Seller Performance drill-downs (requested 2026-12-03: "when we click the number it should open and
 * show the data"). A "made / planned" cell opens the planned plans behind it, each marked made or
 * not; the AGENCY figure opens the agencies assigned. The server counts both the way the table does
 * (`GET /dashboard/seller-plans` and `/seller-agencies`), so a list has as many rows as the figure.
 */
interface SellerAgencyRow {
  assignmentId: string; assignedAt: string; agencyId: string | null; code: string; name: string;
  level: string | null; zone: string | null; province: string | null; status: string | null; lastVisitAt: string | null;
}
/** What a Seller Performance drill shows - kept with the history, so only the seller's id and name. */
type SellerOpen =
  | { kind: 'plans'; seller: { id: string; name: string }; bucket: SplitBucket; label: string; figure: string }
  | { kind: 'agencies'; seller: { id: string; name: string }; label: string; figure: string };
type SellerDrill =
  | (Extract<SellerOpen, { kind: 'plans' }> & { rows: ActivityPlanRow[] | null; error: string })
  | (Extract<SellerOpen, { kind: 'agencies' }> & { rows: SellerAgencyRow[] | null; error: string });

type HoldData = { rows: HoldingRow[]; loading: boolean; error?: string };
const HOLD_LOADING: HoldData = { rows: [], loading: true };

/**
 * What a box opened on the page shows, read when it is shown - when it opens, and again when Back or
 * Forward brings it back - and again on Retry. `null` = nothing open. The box itself keeps only what
 * names the list (usePageState, `step: true`), never the rows.
 */
function useOpened<T>(url: string | null): { data: T | null; error: string; retry: () => void } {
  const [got, setGot] = useState<{ url: string; data: T | null; error: string } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setGot({ url, data: null, error: '' });
    api.get<T>(url)
      .then((r) => { if (alive) setGot({ url, data: r.data, error: '' }); })
      .catch((e) => { if (alive) setGot({ url, data: null, error: errMsg(e) }); }); // not an empty list: "None" would be a wrong answer
    return () => { alive = false; };
  }, [url, tries]);
  const mine = got && got.url === url ? got : null;
  return { data: mine?.data ?? null, error: mine?.error ?? '', retry: () => setTries((n) => n + 1) };
}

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
  activity: ActivityNumbers;
  weekPlan: { planned: number; made?: number; visitedSuccessfully: number; unableToComplete: number; completionPct: number };
  totals: { activeAgencies: number; assignedAgencies: number; activeAssignments: number; sellers: number };
  attendance: { working: { name: string; code: string }[]; off: { name: string; code: string; reason: string | null }[] };
  sellers: OvSeller[];
  todayAppointments: OvAppt[];
}
interface FilterOpts { teams: { id: string; name: string }[]; sellers: { id: string; name: string; code: string; teamId: string | null; position: string }[] }
interface ComplianceRow { name: string; position: string; planned: number; met: boolean }
interface HoldingRow {
  id: string; bookingNo: string; customer: string; phone: string; agency: string; agencyId?: string | null; project: string; unit: string; value: number | null; bookingFee: number | null; quota: string; bookingDate: string; sales: string; closer: string;
  /** The hold: the day it began, the day it ends (null = never set), and where it stands against that. */
  holdFrom: string; holdTo: string | null; daysHeld: number; state: HoldSummary['state']; days: number | null;
}
interface PlanReport {
  id: string; planDate: string; planTime?: string | null; status: string; actionType?: string | null;
  /** "Call Agency", "We Visit the Agency Office" ... */
  type?: string; reportState?: ReportState; followUpMissing?: boolean;
  outcomeNote?: string | null; callNote?: string | null; checkinSkippedReason?: string | null; conversationLog?: string | null;
  agency?: { id?: string; code: string; name: string } | null; employee?: { name: string } | null;
  report?: { purposes: string[]; visitType?: string | null; summary?: string | null; conversation?: string | null; problems?: string | null; actionPlan?: string | null; interestLevel?: string | null; newLeads?: number | null; nextVisitDate?: string | null; recipientName?: string | null } | null;
}

const todayStr = () => businessToday();
const fmtDate = (s: string) => formatDate(s);
/** "5 days overdue", "Finishes today", "3 days left" - the hold against its finish date. */
const holdOverdueText = (r: Pick<HoldingRow, 'state' | 'days'>) => (
  r.state === 'overdue' ? deadlineText(r).replace(/ over$/, ' overdue') : r.state === 'today' ? 'Finishes today' : deadlineText(r)
);
const fmtShort = (s: string) => formatDate(s, { day: '2-digit', month: 'short' });
/** Every text of a row, so the search finds whatever a person can read in it. */
const holdingText = (r: HoldingRow) => [
  r.customer, r.phone, r.agency, r.project, r.unit, r.bookingNo, r.sales, r.closer, r.quota, formatMoney(r.value), fmtDate(r.holdFrom),
  r.holdTo ? fmtDate(r.holdTo) : 'no finish date', r.state === 'none' ? '' : holdOverdueText(r),
];
const complianceText = (r: ComplianceRow) => [r.name, r.position, r.planned, r.met ? 'met' : 'not met'];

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

/** Planned (n) / Made (m): the two halves of a "made / planned" figure, as a filter over its list. */
function MadeChips({ all, made, madeOnly, onChange }: { all: number; made: number; madeOnly: boolean; onChange: (v: boolean) => void }) {
  return (
    <>
      <Chip label={`Planned (${all})`} onClick={() => onChange(false)} aria-pressed={!madeOnly} color={!madeOnly ? 'primary' : 'default'} variant={!madeOnly ? 'filled' : 'outlined'} />
      <Chip label={`Made (${made})`} onClick={() => onChange(true)} aria-pressed={madeOnly} color={madeOnly ? 'success' : 'default'} variant={madeOnly ? 'filled' : 'outlined'} />
    </>
  );
}

export default function DashboardPage() {
  // ── Master date-range (single source of truth) + Team/Seller filters ──
  const [from, setFrom] = usePageState('dashboard.from', todayStr());
  const [to, setTo] = usePageState('dashboard.to', todayStr());
  const [team, setTeam] = usePageState('dashboard.team', '', { url: 'team' });
  const [seller, setSeller] = usePageState('dashboard.seller', '', { url: 'seller' });
  const [opts, setOpts] = useState<FilterOpts>({ teams: [], sellers: [] });
  const [search, setSearch] = usePageState('dashboard.q', '', { url: 'q' });

  const [ov, setOv] = useState<Overview | null>(null);
  const [dpc, setDpc] = useState<{ totalUsers: number; meetingTarget: number; belowTarget: number; target: number; rows: ComplianceRow[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  // drill state. Each list or report opened on the page is a step of the history (`step: true`):
  // Back from an agency, activity or deal opened in it comes back to it as it was, and Back with it
  // open closes it (owner, 2026-12-26: "if we click click and than want to go back send us to the
  // back page we been"). Only what names the list is kept; its rows are read again (useOpened).
  const [compOpen, setCompOpen] = usePageState<{ kind: string; title: string } | null>('dashboard.compDrill', null, { step: true });
  const [planOpen, setPlanOpen] = usePageState<{ bucket: string; title: string } | null>('dashboard.planDrill', null, { step: true });
  const [planDrillMadeOnly, setPlanDrillMadeOnly] = usePageState('dashboard.planDrillMadeOnly', false);
  /** The agencies behind the two agency figures of Plan vs Actual. */
  const [agencyOpen, setAgencyOpen] = usePageState<{ kind: 'assigned' | 'active'; title: string } | null>('dashboard.agencyDrill', null, { step: true });
  const [reportId, setReportId] = usePageState<string | null>('dashboard.report', null, { step: true });
  const [nlOpen, setNlOpen] = usePageState('dashboard.newCustomers', false, { step: true });
  // Holding drill (list + inline detail)
  const [holdOpen, setHoldOpen] = usePageState('dashboard.holdDrill', false, { step: true });
  const [holdData, setHoldData] = useState<HoldData | null>(null);
  const [holdInfoId, setHoldInfoId] = usePageState<string | null>('dashboard.holdInfo', null, { step: true });
  const [holdFollow, setHoldFollow] = useState<HoldDealInfo | null>(null);
  // Activity breakdown drill
  const [actDrill, setActDrill] = usePageState('dashboard.actDrill', false, { step: true });
  // Seller Performance drill (2026-12-03) - the plans behind a cell, or the agencies behind a row
  const [sellerOpen, setSellerOpen] = usePageState<SellerOpen | null>('dashboard.sellerDrill', null, { step: true });
  const [sellerDrillDoneOnly, setSellerDrillDoneOnly] = usePageState('dashboard.sellerDrillDoneOnly', false);

  const q = () => { const p = new URLSearchParams(); p.set('from', from); p.set('to', to); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };
  const scopeQ = () => { const p = new URLSearchParams(); if (team) p.set('team', team); if (seller) p.set('seller', seller); return p.toString(); };

  useEffect(() => {
    api.get<FilterOpts>('/dashboard/filters').then((r) => setOpts(r.data)).catch(() => {});
  }, []);

  // seller options cascade from the selected team
  const sellerOpts = useMemo(() => opts.sellers.filter((s) => !team || s.teamId === team), [opts.sellers, team]);
  // reset seller if it falls outside the chosen team — when the team is changed, not as the page
  // appears with the seller it came Back with (the options are not in yet then)
  useOnChange(() => { if (seller && !sellerOpts.some((s) => s.id === seller)) setSeller(''); }, [team]);
  // the Dates and Seller of the phone bar are this page's (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from, to }, set: (d) => { setFrom(d.from); setTo(d.to); } },
    seller: { people: opts.sellers, current: seller || null, set: (id) => setSeller(id ?? '') },
  });

  useEffect(() => {
    setLoading(true);
    setError('');
    Promise.all([
      api.get<Overview>(`/dashboard/overview?${q()}`).then((r) => setOv(r.data)).catch((e) => { setOv(null); setError(errMsg(e)); }),
      // compliance panel is secondary — if it fails the panel just stays hidden
      api.get(`/daily-compliance/kpi?${scopeQ()}`).then((r) => setDpc(r.data)).catch(() => {}),
    ]).finally(() => setLoading(false));
  }, [from, to, team, seller, reloadKey]); // eslint-disable-line

  // Sold units and reservations (owner, 2026-12-28): the Management Dashboard's own figures for these
  // dates, team and salesperson (utils/homeSales.ts). Read beside the overview, so a slow answer never
  // holds the rest of the page; an account that may not open that dashboard simply does not get them.
  const salesBase = useMemo(() => homeSalesFilters({ from, to, team, seller }), [from, to, team, seller]);
  const [sales, setSales] = useState<{ data: HomeSales | null; loading: boolean; error: string; hidden: boolean }>({ data: null, loading: true, error: '', hidden: false });
  const [salesAgain, setSalesAgain] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setSales((o) => ({ ...o, loading: true, error: '' }));
    getOverview(salesBase, ac.signal)
      .then((a) => setSales({ data: homeSalesFrom(a), loading: false, error: '', hidden: false }))
      .catch((e) => {
        if (ac.signal.aborted) return;
        setSales({ data: null, loading: false, error: isNotForThisAccount(e) ? '' : errMsg(e), hidden: isNotForThisAccount(e) });
      });
    return () => ac.abort();
  }, [salesBase, reloadKey, salesAgain]);
  // the units or reservations behind a tile or a salesperson's Sold, in the Management Dashboard's records box
  const [salesDrill, setSalesDrill] = usePageState<Drill | null>('dashboard.salesDrill', null, { step: true });
  const [salesQ, setSalesQ] = usePageState('dashboard.salesDrillQ', '');
  const [salesPages, setSalesPages] = usePageState('dashboard.salesDrillPages', 1);
  const [salesNarrowing, setSalesNarrowing] = usePageState('dashboard.salesNarrowing', '');
  const openSales = (d: Drill, narrowing = '') => { setSalesQ(''); setSalesPages(1); setSalesNarrowing(narrowing); setSalesDrill(d); };
  const soldOf = (id: string) => sales.data?.bySeller[id] ?? 0;
  const holdingOf = (id: string) => sales.data?.holdingBySeller[id] ?? 0;
  const showSold = !sales.hidden;

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matchWords = (hay: string) => words.every((w) => hay.toLowerCase().includes(w));
  const sellersFiltered = useMemo(() => (ov?.sellers ?? []).filter((s) => !words.length || matchWords(`${s.name} ${s.code} ${s.position}`)), [ov, search]); // eslint-disable-line

  const openPlanDrill = (bucket: string, title: string, madeOnly = false) => {
    setPlanDrillMadeOnly(madeOnly);
    setPlanOpen({ bucket, title });
  };
  const planGot = useOpened<ActivityPlanRow[]>(planOpen ? `/dashboard/plan-list?bucket=${planOpen.bucket}&${scopeQ()}` : null);
  const planDrill = planOpen && { ...planOpen, rows: planGot.data, error: planGot.error };
  const openAgencyDrill = (kind: 'assigned' | 'active', title: string) => setAgencyOpen({ kind, title });
  const agencyGot = useOpened<AgencyListRow[]>(agencyOpen ? `/dashboard/agencies?kind=${agencyOpen.kind}&${scopeQ()}` : null);
  const agencyDrill = agencyOpen && { ...agencyOpen, rows: agencyGot.data, error: agencyGot.error };
  /** The range the table is showing, in words, for the drill-down's title. */
  const rangeWords = from === to ? (from === todayStr() ? 'today' : fmtDate(from)) : `${fmtShort(from)} – ${fmtDate(to)}`;
  const openSellerPlans = (s: OvSeller, bucket: SplitBucket, label: string) => {
    setSellerDrillDoneOnly(false);
    setSellerOpen({ kind: 'plans', seller: { id: s.id, name: s.name }, bucket, label, figure: pair(s.split?.[bucket]) });
  };
  const openSellerAgencies = (s: OvSeller) =>
    setSellerOpen({ kind: 'agencies', seller: { id: s.id, name: s.name }, label: 'Agencies assigned', figure: String(s.agencies) });
  const sellerPlansGot = useOpened<ActivityPlanRow[]>(sellerOpen?.kind === 'plans'
    ? `/dashboard/seller-plans?${new URLSearchParams({ employeeId: sellerOpen.seller.id, bucket: sellerOpen.bucket, from, to }).toString()}` : null);
  const sellerAgenciesGot = useOpened<SellerAgencyRow[]>(sellerOpen?.kind === 'agencies'
    ? `/dashboard/seller-agencies?${new URLSearchParams({ employeeId: sellerOpen.seller.id }).toString()}` : null);
  const sellerDrill: SellerDrill | null = !sellerOpen ? null : sellerOpen.kind === 'plans'
    ? { ...sellerOpen, rows: sellerPlansGot.data, error: sellerPlansGot.error }
    : { ...sellerOpen, rows: sellerAgenciesGot.data, error: sellerAgenciesGot.error };
  const openReport = (planId: string) => setReportId(planId);
  const reportGot = useOpened<PlanReport>(reportId ? `/dashboard/plan/${reportId}/report` : null);
  const report = reportId ? reportGot.data : null;
  // The holding list is read when it opens (or comes back), and again after a follow-up is saved.
  const loadHolding = async () => {
    setHoldData((d) => ({ rows: d?.rows ?? [], loading: true }));
    try { const r = await api.get<HoldingRow[]>(`/dashboard/holding?${scopeQ()}`); setHoldData({ rows: r.data ?? [], loading: false }); }
    catch (e) { setHoldData((d) => ({ rows: d?.rows ?? [], loading: false, error: errMsg(e) })); }
  };
  useEffect(() => { if (holdOpen) void loadHolding(); }, [holdOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const holdDrill = holdOpen ? (holdData ?? HOLD_LOADING) : null;
  const holdInfo = holdInfoId ? holdData?.rows.find((r) => r.id === holdInfoId) ?? null : null;
  const openHolding = () => { setHoldData(null); holdFilter.setQuery(''); setHoldOpen(true); };
  // The hold's own dialog: its finish date, why it is still on hold, the follow-ups. Same one as Holding / Reservation.
  const openFollowUp = (r: HoldingRow) => setHoldFollow({ id: r.id, bookingNo: r.bookingNo, customer: r.customer, project: r.project || '—', room: r.unit || '—', agency: r.agency || '—' });

  /** The tile says what the list that was just read holds (a call can arrive while the page is open). */
  const onActivityCounted = useCallback((activity: ActivityNumbers) => setOv((o) => (o ? { ...o, activity } : o)), []);

  const holdFilter = useTextFilter<HoldingRow>(holdingText, '', 'dashboard.holdQ');
  const holdShown = holdFilter.filter(holdDrill?.rows ?? []);
  const compFilter = useTextFilter<ComplianceRow>(complianceText, '', 'dashboard.compQ');
  const compDrill = compOpen && {
    title: compOpen.title,
    showMet: compOpen.kind === 'total',
    rows: !dpc ? [] : compOpen.kind === 'meeting' ? dpc.rows.filter((r) => r.met) : compOpen.kind === 'below' ? dpc.rows.filter((r) => !r.met) : dpc.rows,
  };
  const compShown = compFilter.filter(compDrill?.rows ?? []);

  const holdCount = useMemo(() => {
    const rows = holdDrill?.rows ?? [];
    return {
      overdue: rows.filter((r) => r.state === 'overdue').length,
      soon: rows.filter((r) => r.state === 'soon' || r.state === 'today').length,
      none: rows.filter((r) => r.state === 'none').length,
    };
  }, [holdDrill]);

  /** Everything the salesperson wrote on the open plan, under the names the report form uses. */
  const reportParts = (report ? [
    ['Meeting Summary', report.report?.summary], ['Result / Next Action', report.report?.conversation], ['Problems', report.report?.problems],
    ['Next plan', report.report?.actionPlan], ['Conversation log', report.conversationLog], ['Outcome note', report.outcomeNote],
    ['No check-in', report.checkinSkippedReason], ['Confirmation call', report.callNote],
    ['Interest Level', report.report?.interestLevel && statusLabel(report.report.interestLevel)], ['Recipient', report.report?.recipientName],
  ] as [string, string | null | undefined][] : []).filter(([, v]) => v && String(v).trim());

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
              <DrillDown label="Show the new customers" onClick={() => setNlOpen(true)}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #4F46E5', height: '100%' }}>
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
              </DrillDown>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <DrillDown label="Show the holding deals" onClick={openHolding}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #f59e0b', height: '100%' }}>
                  <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                    <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                    <Typography variant="h4" fontWeight={800} sx={{ color: '#f59e0b', lineHeight: 1.1 }}>
                      <CountUp value={ov.holdings} format={int} index={1} />
                    </Typography>
                    <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Holding</Typography>
                    <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>deals in the Holding stage now</Typography>
                  </CardContent>
                </Card>
              </DrillDown>
            </Grid>
            <Grid item xs={6} sm={3} md={4}>
              <DrillDown label="Show the activities of today" onClick={() => setActDrill(true)}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #16a34a', height: '100%' }}>
                  <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                    <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                    <Typography variant="h4" fontWeight={800} sx={{ color: '#16a34a', lineHeight: 1.1 }}>
                      <CountUp value={ov.activity.total} format={int} index={2} />
                    </Typography>
                    <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Total Salespeople Activity Today</Typography>
                    <Typography variant="body2" color="text.secondary" display="block">{ACTIVITY_LINES.map((l) => `${l.label} ${l.of(ov.activity)}`).join(' · ')}</Typography>
                  </CardContent>
                </Card>
              </DrillDown>
            </Grid>
          </Grid>

          {/* Reservation (live) · Sold (the dates) - owner, 2026-12-28; the Management Dashboard's numbers */}
          {showSold && (
            <Grid container spacing={2} mb={1} mt={0}>
              <Grid item xs={6}>
                <DrillDown label="Show the reservations" onClick={sales.data ? () => openSales({ figure: 'reservations', key: null, title: 'Reservations on the board now', narrow: {} }) : undefined}>
                  <Card variant="outlined" sx={{ borderTop: '3px solid #0284c7', height: '100%' }}>
                    <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                      <Stack direction="row" justifyContent="center" alignItems="center" gap={0.75} mb={0.25}><LivePill /></Stack>
                      <Typography variant="h4" fontWeight={800} sx={{ color: '#0284c7', lineHeight: 1.1 }}>
                        {sales.data ? <CountUp value={sales.data.reservations} format={int} index={3} /> : '…'}
                      </Typography>
                      <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Reservation</Typography>
                      <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>deals in the Reservation stage now</Typography>
                      {!!sales.data?.reservationAmount && (
                        <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>{formatMoney(sales.data.reservationAmount)}</Typography>
                      )}
                    </CardContent>
                  </Card>
                </DrillDown>
              </Grid>
              <Grid item xs={6}>
                <DrillDown label="Show the units sold" onClick={sales.data ? () => openSales({ figure: 'sales', key: null, title: 'Units sold', narrow: {} }) : undefined}>
                  <Card variant="outlined" sx={{ borderTop: '3px solid #7c3aed', height: '100%' }}>
                    <CardContent sx={{ py: 1.75, textAlign: 'center', '&:last-child': { pb: 1.75 } }}>
                      <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13, mb: 0.25 }}>{rangeWords === 'today' ? `Today, ${fmtDate(from)}` : rangeWords}</Typography>
                      <Typography variant="h4" fontWeight={800} sx={{ color: '#7c3aed', lineHeight: 1.1 }}>
                        {sales.data ? <CountUp value={sales.data.sold} format={int} index={4} /> : '…'}
                      </Typography>
                      <Typography variant="body1" fontWeight={600} color="text.secondary" sx={{ fontSize: 16 }}>Sold</Typography>
                      <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>units sold in these dates</Typography>
                      {sales.data && sales.data.sold > 0 && (
                        <Typography variant="body2" color="text.secondary" display="block" sx={{ fontSize: 13 }}>
                          Mango {int(sales.data.mango)} · Deal board {int(sales.data.deals)}{sales.data.amount > 0 ? ` · ${formatMoney(sales.data.amount)}` : ''}
                        </Typography>
                      )}
                    </CardContent>
                  </Card>
                </DrillDown>
              </Grid>
              {sales.error && (
                <Grid item xs={12}>
                  <LoadError what="the units sold and reservations" error={sales.error} compact onRetry={() => setSalesAgain((n) => n + 1)} />
                </Grid>
              )}
            </Grid>
          )}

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
                        compFilter.setQuery('');
                        setCompOpen({ kind, title: label });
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

          {/* Plan vs Actual — live this week. Every figure opens what it counts (2026-12-08). */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" alignItems="center" gap={1} mb={1.5} flexWrap="wrap">
              <Typography variant="subtitle1" fontWeight={800}>Plan vs Actual</Typography>
              <LivePill />
              <Typography variant="body2" color="text.secondary">this week, Sunday to today · click a number to see what it counts</Typography>
            </Stack>
            <Grid container spacing={2}>
              {/* Agencies (far-left) — Assigned (scoped) | Active (global). Live counts. */}
              <Grid item xs={12} sm={6} md={2.8}>
                <Card variant="outlined" sx={{ borderTop: '3px solid #0891b2', height: '100%' }}>
                  <CardContent sx={{ py: 1, px: 1, '&:last-child': { pb: 1 } }}>
                    <Stack direction="row" divider={<Divider orientation="vertical" flexItem />} spacing={0.5}>
                      {([
                        ['assigned', 'Total Assigned Agencies', ov.totals.assignedAgencies, '#0891b2'],
                        ['active', 'Total Active Agencies', ov.totals.activeAgencies, '#0e7490'],
                      ] as ['assigned' | 'active', string, number, string][]).map(([kind, label, val, color], i) => (
                        <Box key={kind} flex={1}>
                          <DrillDown onClick={() => openAgencyDrill(kind, label)} label={`Show the ${label}`}>
                            <Box sx={{ p: 0.75, textAlign: 'center' }}>
                              <Typography variant="h5" fontWeight={800} sx={{ color }}><CountUp value={val} format={int} index={i} /></Typography>
                              <Typography variant="body2" color="text.secondary" lineHeight={1.25}>{label}</Typography>
                            </Box>
                          </DrillDown>
                        </Box>
                      ))}
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
              {/*
                `val` is the raw number and `fmt` says how it reads. The last tile used to be the
                string `${completionPct}%`, which a counter cannot interpolate — a pre-formatted
                string is exactly what stopped these tiles animating elsewhere.

                "Visited Successfully" counted calls and texts too. They are work done as planned, so
                the count stays and the label says what it counts (2026-12-08). Plan Completion is
                made / planned, so it opens the planned list with the made ones chosen.
              */}
              {([
                ['Planned', ov.weekPlan.planned, '#475569', 'All plans this week', 'planned', int],
                ['Completed Successfully', ov.weekPlan.visitedSuccessfully, '#16a34a', 'Visits, calls and texts made', 'visited', int],
                ['Unable to Complete Visit / Call', ov.weekPlan.unableToComplete, '#dc2626', 'Cancelled, or could not be done', 'unable', int],
                ['Plan Completion', ov.weekPlan.completionPct, '#7c3aed', ov.weekPlan.made == null ? 'Made out of planned' : `${ov.weekPlan.made} of ${ov.weekPlan.planned} made`, 'completion', pct],
              ] as [string, number, string, string, string, (n: number) => string][]).map(([label, val, color, sub, bucket, fmt], i) => (
                <Grid item xs={6} sm={6} md={2.3} key={label}>
                  <DrillDown label={`Show the plans behind ${label}`}
                    onClick={() => (bucket === 'completion' ? openPlanDrill('planned', label, true) : openPlanDrill(bucket, label))}>
                    <Card variant="outlined" sx={{ borderTop: `3px solid ${color}`, height: '100%' }}>
                      <CardContent sx={{ py: 1.5, px: 1, textAlign: 'center', '&:last-child': { pb: 1.5 } }}>
                        <Typography variant="h5" fontWeight={800} sx={{ color }}>
                          <CountUp value={val} format={fmt} index={i} />
                        </Typography>
                        <Typography variant="body1" fontWeight={600} color="text.secondary" lineHeight={1.3}>{label}</Typography>
                        <Typography variant="body2" color="text.secondary">{sub}</Typography>
                      </CardContent>
                    </Card>
                  </DrillDown>
                </Grid>
              ))}
            </Grid>
          </Paper>

          {/* Seller table + attendance (boxes 6 / 7) */}
          {/* minmax(0, ...): the seller table scrolls in its own box; with a plain 1fr it made the whole page wider than a phone.
              Side by side only from 1760px, and minmax there too (owner, 2026-12-28, "fix the sideways scroll"): with
              '2fr 1fr' from lg the table's own width (about 910px with the Sold column) pushed Who's Working Today past
              the edge and the whole page scrolled sideways on 1280-1500px screens. 1760px is where two thirds of the
              page holds the whole table, so the common 1366 / 1440 / 1536 / 1600 laptops put the attendance box under
              it and see every column; minmax keeps the page from widening whatever the names make the table. */}
          <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', [SIDE_BY_SIDE]: { gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }, gap: 2 }}>
            <Paper sx={{ p: 2 }}>
              <Stack direction="row" alignItems="center" gap={1} mb={1}>
                <Groups fontSize="small" color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>Seller Performance</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" display="block" mb={1}>
                Done / planned · {rangeWords} · done = made; a missing report is marked in the list · click a number to see what it counts
              </Typography>
              <Box sx={{ maxHeight: 340, overflowY: 'auto', overflowX: 'auto' }}>
                <Table size="small" stickyHeader sx={{ minWidth: showSold ? 920 : 760 }}>
                  <TableHead><TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover', whiteSpace: 'nowrap' } }}>
                    <TableCell>Salesperson</TableCell><TableCell align="center">Agency</TableCell>
                    {SELLER_COLUMNS.map((c) => (
                      <TableCell key={c.key} align="center"><Tooltip title={c.hint}><span>{c.label}</span></Tooltip></TableCell>
                    ))}
                    {showSold && (
                      <TableCell align="center">
                        <Tooltip title="Units sold in these dates, counted like the Management Dashboard. A sale counts for its salesperson and its closer."><span>Sold</span></Tooltip>
                      </TableCell>
                    )}
                    {/* Holding (owner, 2026-12-30): units on hold on the deal board now, which Sold never counts */}
                    {showSold && (
                      <TableCell align="center">
                        <Tooltip title="Deals on the Holding side of the Holding / Reservation stage now, counted like the Management Dashboard. The dates do not hide them. A deal counts for its salesperson and its closer."><span>Holding</span></Tooltip>
                      </TableCell>
                    )}
                    <TableCell align="center">Status</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {sellersFiltered.length === 0 ? (
                      <TableRow><TableCell colSpan={SELLER_COLUMNS.length + (showSold ? 5 : 3)} sx={{ p: 0 }}>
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
                        {showSold && (
                          <TableCell align="center">
                            {!sales.data ? <Typography component="span" color="text.disabled">…</Typography> : (
                              <DrillFigure text={int(soldOf(s.id))} label={`units ${s.name} sold`}
                                onClick={soldOf(s.id) > 0 ? () => openSales({ figure: 'sales', key: null, title: `Units sold · ${s.name}`, narrow: { sellerId: s.id } }, s.name) : undefined} />
                            )}
                          </TableCell>
                        )}
                        {showSold && (
                          <TableCell align="center">
                            {!sales.data ? <Typography component="span" color="text.disabled">…</Typography> : (
                              <DrillFigure text={int(holdingOf(s.id))} label={`deals ${s.name} has on Holding`}
                                onClick={holdingOf(s.id) > 0 ? () => openSales({ figure: 'holdings', key: null, title: `Holding · ${s.name}`, narrow: { sellerId: s.id } }, s.name) : undefined} />
                            )}
                          </TableCell>
                        )}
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
      <ListDialog open={!!compDrill} onClose={() => setCompOpen(null)} maxWidth="sm" title={compDrill?.title} count={compDrill?.rows.length} what="this list">
        <Stack direction="row" gap={1} mb={1.5} alignItems="center" flexWrap="wrap">
          <SearchField value={compFilter.query} onChange={compFilter.setQuery} width="min(300px, 100%)" placeholder="Search name or position" />
          {compFilter.active && <Typography variant="body2" color="text.secondary" role="status">{compShown.length} of {compDrill?.rows.length ?? 0}</Typography>}
        </Stack>
        <Table size="small">
          <TableHead><TableRow><TableCell>Name</TableCell><TableCell align="right">Plans Today</TableCell>{compDrill?.showMet && <TableCell align="center">Met</TableCell>}</TableRow></TableHead>
          <TableBody>
            {compShown.map((r, i) => (
              <TableRow key={i}>
                <TableCell>{r.name} <Typography component="span" variant="body2" color="text.secondary">({r.position})</Typography></TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, color: r.met ? 'success.main' : 'error.main' }}>{r.planned}</TableCell>
                {compDrill?.showMet && <TableCell align="center">{r.met ? <CheckCircle titleAccess="Met" sx={{ fontSize: 16, color: 'success.main' }} /> : <DoNotDisturbOn titleAccess="Not met" sx={{ fontSize: 16, color: 'error.main' }} />}</TableCell>}
              </TableRow>
            ))}
            {(compDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 3 }}>No one here</TableCell></TableRow>}
            {!!compDrill?.rows.length && !compShown.length && <NoMatchRow query={compFilter.query} cols={3} what="person" onClear={() => compFilter.setQuery('')} />}
          </TableBody>
        </Table>
      </ListDialog>

      {/* ── Plan vs Actual drill dialog ── */}
      <ListDialog open={!!planDrill} onClose={() => setPlanOpen(null)} title={planDrill?.title} what="these plans"
        count={planDrill?.rows && (planDrillMadeOnly ? `${planDrill.rows.filter((r) => r.worked).length} of ${planDrill.rows.length} made` : planDrill.rows.length)}
        note="This week, Sunday to today · click a row to read the whole report, or the agency to open it"
        loading={!!planDrill && !planDrill.rows && !planDrill.error} error={planDrill?.error}
        onRetry={planGot.retry}>
        {planDrill?.rows && (
          <ActivityPlanTable rows={planDrillMadeOnly ? planDrill.rows.filter((r) => r.worked) : planDrill.rows} showSeller onOpen={(r) => openReport(r.id)}
            empty={planDrillMadeOnly ? 'None of these was made yet' : 'No plans'}
            tools={planDrill.bucket === 'planned' && (
              <MadeChips all={planDrill.rows.length} made={planDrill.rows.filter((r) => r.worked).length} madeOnly={planDrillMadeOnly} onChange={setPlanDrillMadeOnly} />
            )} />
        )}
      </ListDialog>

      {/* ── The agencies behind Total Assigned / Total Active ── */}
      <ListDialog open={!!agencyDrill} onClose={() => setAgencyOpen(null)} title={agencyDrill?.title} count={agencyDrill?.rows?.length} what="these agencies"
        note={agencyDrill?.kind === 'active' ? 'Every active agency of the company, with or without a seller' : 'Agencies a seller looks after now'}
        loading={!!agencyDrill && !agencyDrill.rows && !agencyDrill.error} error={agencyDrill?.error}
        onRetry={agencyGot.retry}>
        {agencyDrill?.rows && <AgencyTable rows={agencyDrill.rows} empty="No agencies" />}
      </ListDialog>

      {/* ── Seller Performance drill (2026-12-03) ──
          Rendered BEFORE the report modal: a report opened from a row here must sit on top of it. */}
      <ListDialog open={!!sellerDrill} onClose={() => setSellerOpen(null)} what="this list"
        title={`${sellerDrill?.seller.name ?? ''} · ${sellerDrill?.label ?? ''}`} count={sellerDrill?.figure}
        note={sellerDrill?.kind === 'plans'
          ? `Done / planned, done = made · ${rangeWords} · cancelled, rescheduled and postponed plans are not counted`
          : 'Agencies this salesperson looks after now (active assignments)'}
        loading={!!sellerDrill && sellerDrill.rows === null && !sellerDrill.error} error={sellerDrill?.error}
        onRetry={sellerDrill?.kind === 'plans' ? sellerPlansGot.retry : sellerAgenciesGot.retry}>
        {sellerDrill?.kind === 'plans' && sellerDrill.rows && (
          <ActivityPlanTable rows={sellerDrillDoneOnly ? sellerDrill.rows.filter((r) => r.done) : sellerDrill.rows} onOpen={(r) => openReport(r.id)}
            empty={sellerDrillDoneOnly ? 'None of these was made yet' : 'No plans'}
            tools={<MadeChips all={sellerDrill.rows.length} made={sellerDrill.rows.filter((r) => r.done).length} madeOnly={sellerDrillDoneOnly} onChange={setSellerDrillDoneOnly} />} />
        )}
        {sellerDrill?.kind === 'agencies' && sellerDrill.rows && (
          <AgencyTable rows={sellerDrill.rows.map((a) => ({ ...a, id: a.agencyId, key: a.assignmentId }))} empty="No agencies assigned" />
        )}
      </ListDialog>

      {/* ── Total Salespeople Activity Today: the numbers and the records behind them ── */}
      {ov && (
        <ActivityTodayDialog open={actDrill} figures={ov.activity} query={scopeQ()} onClose={() => setActDrill(false)}
          onCounted={onActivityCounted} onOpenPlan={openReport} />
      )}

      {/* ── Report summary modal: after the lists, because a report opened from one sits on top of it ── */}
      <ListDialog open={!!reportId} onClose={() => setReportId(null)} maxWidth="sm" title={report?.type ?? 'Activity report'} what="this report"
        loading={!!reportId && !report && !reportGot.error} error={reportGot.error} onRetry={reportGot.retry}
        note={report ? [fmtDate(report.planDate), report.planTime, report.employee?.name].filter(Boolean).join(' · ') : ''}>
        {report && (
          <Stack spacing={1.5}>
            <Box>
              <Typography variant="h6" component="p">
                {report.agency?.id ? <Link component={RouterLink} to={`/agencies/${report.agency.id}`} underline="hover">{report.agency.code} {report.agency.name}</Link> : `${report.agency?.code ?? ''} ${report.agency?.name ?? ''}`}
              </Typography>
              <Stack direction="row" gap={0.75} mt={0.5} flexWrap="wrap" useFlexGap>
                <Chip size="small" label={statusLabel(report.status)} color={statusColor(report.status, 'plan')} />
                <ReportMark reportState={report.reportState} followUpMissing={report.followUpMissing} />
              </Stack>
            </Box>
            {!reportParts.length && <Typography variant="body1" color="text.secondary">Nothing was written about this activity yet.</Typography>}
            {reportParts.map(([lab, v]) => (
              <Box key={lab}><Typography variant="body2" color="text.secondary" fontWeight={700}>{lab}</Typography><Typography variant="body1" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{v}</Typography></Box>
            ))}
            {report.report?.newLeads ? <Box><Typography variant="body2" color="text.secondary" fontWeight={700}>New Leads</Typography><Typography variant="body1">{report.report.newLeads}</Typography></Box> : null}
            <Button component={RouterLink} to={`/visits/${report.id}`} variant="contained" sx={{ alignSelf: 'flex-start' }}>Open the activity</Button>
          </Stack>
        )}
      </ListDialog>

      <NewCustomersDialog open={nlOpen} query={q()} range={from === to ? fmtDate(from) : `${fmtShort(from)} – ${fmtDate(to)}`} onClose={() => setNlOpen(false)} />

      {/* ── Holding drill: list ── */}
      <ListDialog open={!!holdDrill} onClose={() => setHoldOpen(false)} title={<>Holding Deals <LivePill /></>} what="the holding deals"
        count={holdDrill && !holdDrill.loading && !holdDrill.error ? holdDrill.rows.length : undefined}
        note="Holding date = the day the deal went on hold. Holding finish = the deal's expiry date. Click a deal to see its details."
        loading={holdDrill?.loading} error={holdDrill?.error} onRetry={() => void loadHolding()}>
        {!!holdDrill?.rows.length && (
          <Stack direction="row" gap={1} flexWrap="wrap" mb={1.5} alignItems="center">
            <SearchField value={holdFilter.query} onChange={holdFilter.setQuery} width="min(340px, 100%)" placeholder="Search customer, agency, project or seller" />
            <Chip size="small" color={holdCount.overdue ? 'error' : 'default'} label={`${holdCount.overdue} overdue`} />
            <Chip size="small" color={holdCount.soon ? 'warning' : 'default'} label={`${holdCount.soon} finish within 3 days`} />
            <Chip size="small" variant="outlined" label={`${holdCount.none} with no finish date`} />
            {holdFilter.active && <Typography variant="body2" color="text.secondary" role="status">{holdShown.length} of {holdDrill.rows.length}</Typography>}
          </Stack>
        )}
        <Box sx={{ overflowX: 'auto' }}>
        <Table size="small" sx={(t) => ({ minWidth: 900, [t.breakpoints.down('sm')]: phoneCards(1, 8) })}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableCell>Customer</TableCell><TableCell>Agency</TableCell><TableCell>Holding date</TableCell><TableCell>Project</TableCell>
              <TableCell>Holding finish</TableCell><TableCell align="right">Value</TableCell><TableCell>Sales</TableCell><TableCell>Overdue</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {holdShown.map((r) => (
              <TableRow key={r.id} hover sx={{ cursor: 'pointer' }} onClick={() => setHoldInfoId(r.id)}>
                <TableCell sx={{ fontWeight: 600 }}>{r.customer}</TableCell>
                <TableCell>{r.agencyId && r.agency ? <Link component={RouterLink} to={`/agencies/${r.agencyId}`} underline="hover" onClick={(e) => e.stopPropagation()}>{r.agency}</Link> : (r.agency || '—')}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Typography variant="body2">{fmtDate(r.holdFrom)}</Typography>
                  <Typography variant="caption" color="text.secondary">{r.daysHeld === 0 ? 'since today' : `${r.daysHeld} day${r.daysHeld === 1 ? '' : 's'} on hold`}</Typography>
                </TableCell>
                <TableCell>{r.project || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {r.holdTo
                    ? <Typography variant="body2"><Box component="span" sx={{ display: { sm: 'none' }, color: 'text.secondary' }}>Finish </Box>{fmtDate(r.holdTo)}</Typography>
                    : <Button size="small" sx={{ ml: -0.75 }} onClick={(e) => { e.stopPropagation(); openFollowUp(r); }}>Set finish date</Button>}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMoney(r.value)}</TableCell>
                <TableCell>{r.sales || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {r.state === 'none'
                    ? <Typography variant="caption" color="text.secondary">No finish date</Typography>
                    : <Chip size="small" color={DEADLINE_COLOR[r.state]} variant={r.state === 'ok' ? 'outlined' : 'filled'} label={holdOverdueText(r)} sx={{ fontWeight: 700 }} />}
                </TableCell>
              </TableRow>
            ))}
            {!holdDrill?.loading && !holdDrill?.error && (holdDrill?.rows.length ?? 0) === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ color: 'text.secondary', py: 3 }}>No holding deals</TableCell></TableRow>}
            {!!holdDrill?.rows.length && !holdShown.length && <NoMatchRow query={holdFilter.query} cols={8} what="deal" onClear={() => holdFilter.setQuery('')} />}
          </TableBody>
        </Table>
        </Box>
      </ListDialog>

      {/* ── Holding inline info modal ── */}
      <Dialog open={!!holdInfoId} onClose={() => setHoldInfoId(null)} maxWidth="xs" fullWidth>
        <DialogTitle><Stack direction="row" justifyContent="space-between" alignItems="center"><Typography fontWeight={700}>Holding Deal</Typography><Tooltip title="Close"><IconButton onClick={() => setHoldInfoId(null)} aria-label="Close"><Close /></IconButton></Tooltip></Stack></DialogTitle>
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
                <Button variant="contained" size="small" onClick={() => { const r = holdInfo; setHoldInfoId(null); openFollowUp(r); }}>{holdInfo.holdTo ? 'Follow up' : 'Set finish date'}</Button>
                <Button component={RouterLink} to={`/deals?q=${encodeURIComponent(holdInfo.bookingNo)}`} variant="outlined" size="small">→ Open the deal</Button>
              </Stack>
            </Stack>
          )}
        </DialogContent>
      </Dialog>
      <HoldFollowUpDialog deal={holdFollow} onClose={() => setHoldFollow(null)} onChanged={() => void loadHolding()} />

      {/* ── Units sold / reservations: the Management Dashboard's records box (owner, 2026-12-28) ── */}
      <RecordsDialog drill={salesDrill} base={salesBase} search={salesQ} onSearch={setSalesQ} pages={salesPages} onPages={setSalesPages}
        narrowing={salesNarrowing} onClose={() => setSalesDrill(null)} onChanged={() => setSalesAgain((n) => n + 1)} />
    </Box>
  );
}
