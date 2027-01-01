import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Avatar, Box, Button, Chip, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import FlagRoundedIcon from '@mui/icons-material/FlagRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import CloseRoundedIcon from '@mui/icons-material/Close';
import { api, errMsg } from '../api/client';
import { confirmAction } from '../components/confirm';
import { toast } from '../components/toast';
import DrillDown from '../components/DrillDown';
import ActivityPlanTable, { type ActivityPlanRow } from '../components/ActivityPlanTable';
import ReportMark, { reportMarkText, type ReportState } from '../components/ReportMark';
import WrittenReport from '../components/WrittenReport';
import LoadError from '../components/LoadError';
import IncompleteNotice from '../components/IncompleteNotice';
import PersonChip from '../components/PersonChip';
import StaffName, { StaffNames, type StaffRef } from '../components/StaffName';
import LeadSourceIcon, { leadSourceLabel } from '../components/LeadSourceIcon';
import SellerTargetsDialog from '../components/SellerTargetsDialog';
import TargetHistoryDialog from '../components/manager/TargetHistory';
import OnlineLeads, { type LeadRow } from '../components/manager/OnlineLeads';
import RoomSales, { bookingRead, type RoomList, type RoomSalesData } from '../components/manager/RoomSales';
import SellerCallCard, {
  SELLER_CALLS_CATEGORIES, filterSellerCalls, type SellerCallsCategory, type SellerCallsList, type SellerCallsRow,
} from '../components/manager/SellerCalls';
import { SellersTable, TeamTargets, type SellerRow, type TeamTargetsData } from '../components/manager/SellerTargets';
import AgencyTeamReport from '../components/manager/AgencyTeamReport';
import { WorkListDialog, type WorkListOpen } from '../components/WorkList';
import { CardSkeleton } from '../components/Skeletons';
import { presetRange } from '../components/dateRangePresets';
import { BigTile, CellNumber, Empty, Fig, Grid, Paged, RowsTable, Section, num, usePaged } from '../components/reportBlocks';
import { PicVisitModal, type PicVisitRef } from './Crm360FlowPage';
import { AuthPhoto } from '../components/LeadPhotosTab';
import { businessToday } from '../utils/today';
import { usePageState } from '../hooks/usePageState';
import { useOnChange } from '../hooks/useOnChange';
import { formatDate, formatDateTime, formatMoney, formatMoneyShort } from '../utils/format';
import { statusLabel } from '../utils/status';
import { type SearchValue } from '../utils/textMatch';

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

type PlanRow = ActivityPlanRow & {
  employeeId: string; seller: string; done: boolean; recipient: string | null;
  /** Everybody whose visit it is: the seller, and the colleagues who went along. */
  people: string[];
  /** Whether it was made and reported (api/src/common/activity-progress.ts). */
  reportState: ReportState; followUpMissing?: boolean;
  /** What the seller wrote on it (api/src/common/written-report.ts). */
  written: string | null;
  /** The same people with their names, for their faces. */
  faces?: StaffRef[];
  /** What a call or a text was made on: "line", "mobile" ... null on a visit or when not recorded. */
  via?: string | null;
  /** Check-in photos taken on the visit. */
  photos?: number;
  /**
   * Where a row that is not a plan opens: an appointment that took place, or a V ticked on the Agency
   * Matrix (api/src/manager-report/manager-report.rules.ts `ledgerVisitRow`). A plan opens at /visits.
   */
  link?: string | null;
  /** A visit made on another day than it was planned for: the day it was planned for. `date` is the check-in's (2026-12-15, #4). */
  plannedFor?: string;
};
type CallRow = {
  id: string; at: string; employeeId: string | null; seller: string; contact: string; direction: string | null; status: string | null;
  durationSec: number | null; leadId: string | null; agencyId: string | null; campaign: boolean; written?: string | null;
  /** Where the customer or agency on the line came from (manager-report.rules.ts `contactSource`). */
  source?: string | null;
};
/** The list a figure of "We visited agencies" or "Calls" opens, below the figures. */
type VisitList = 'done' | 'reported' | 'missing' | 'planned' | 'agencies';
type CallList = 'done' | 'missing' | 'planned' | 'texts' | 'textsMissing';
type LogList = 'all' | 'outbound' | 'missed';
/** The list behind a number that is not a record of work: plans not made, the phone log, online leads. */
type SellerList =
  | { kind: 'plans'; title: string; figure: string; note: string; rows: PlanRow[]; /** more than one seller: say who */ bySeller?: boolean }
  | { kind: 'log' | 'leads'; title: string; figure: string; note: string; employeeId: string; total: number; /** which calls of the log */ log?: LogList }
  /** The "Calls" tile: the reported calls the phone log does not hold, then the whole phone log. */
  | { kind: 'calls'; title: string; figure: string; note: string; rows: PlanRow[]; employeeId: string; logged: number }
  /** The "On hold" tile: the deals on hold on the report's days. */
  | { kind: 'hold'; title: string; figure: string; note: string; rows: HoldRow[] };
type DealMove = 'reservation' | 'holding' | 'closed' | 'cancelled';
type DealRow = {
  bookingId: string; move: DealMove; at: string; reason: string | null; customer: string; project: string; room: string;
  units: number; value: number; rental: boolean; seller: string; agencyId: string | null; agency: string | null; leadId: string | null;
  /** User ids, for the faces; the closer only when the deal names one. */
  saleId?: string | null; closerId?: string | null; closer?: string | null;
};
type MoveTotal = { deals: number; units: number; value: number };
/** A deal on hold on the report's days (manager-report.service.ts `dealsOnHold`). */
type HoldRow = Omit<DealRow, 'move' | 'at' | 'reason'> & {
  side: 'holding' | 'unsorted'; since: string; /** null: still on hold */ until: string | null;
  /** how the hold's start is known: a stage-history row, or only the deal's last stage date */ how: 'history' | 'stage date'; expires: string | null;
};
/** The "Calls" tile (manager-report.service.ts `calls.every`). */
type EveryCall = { total: number; logged: number; reported: number; matched: number; ticks: number; rows: PlanRow[] };
type Report = {
  range: { from: string; to: string; today: string; period: string; monthStart: string; asOf: string };
  person: { employeeId: string; name: string; photoUrl: string | null } | null;
  incomplete: boolean; missing: string[];
  counting: Record<string, string>;
  headline: {
    visitors: number; agencyVisits: number; calls: number; callLog: number; onlineLeads: number;
    sold: number; soldValue: number; cancelled: number; cancelledValue: number;
    reserved: number; putOnHold: number; holdingNow: number; adSpend: number;
    /** The deals on hold on these days; absent from an older server. */
    onHold?: number;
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
  agencyVisits: { done: number; reported: number; missing: number; planned: number; agencies: number; bySeller: { employeeId: string; seller: string; count: number; missing: number; agencies: number }[]; rows: PlanRow[];
    /** Planned and not done; with `rows` they are the "Visits planned" figure. */
    notDoneRows: PlanRow[];
    /** The agency came to us. */
    visitUsRows: PlanRow[] };
  calls: {
    done: number; reported: number; missing: number; planned: number; textsDone: number; textsMissing: number; unmarked: number; rows: PlanRow[]; notDoneRows: PlanRow[]; textRows: PlanRow[];
    /** `rows` is the newest page of the whole log; GET /manager-report/call-log has the rest, and each figure's own. */
    log: { total: number; outbound: number; missed: number; rows: CallRow[] };
    /** Every call once, the "Calls" tile; absent from an older server. */
    every?: EveryCall;
    /** Each seller under their face (manager-report.rules.ts `callsBySeller`); absent from an older server. */
    bySeller?: SellerCallsRow[];
  };
  onlineLeads: { total: number; byChannel: { key: string; count: number }[]; rows: LeadRow[] };
  marketing: {
    hasData: boolean; lastDate: string | null; lastSyncedAt: string | null; spend: number; impressions: number; clicks: number; leads: number;
    days: { date: string; spend: number; impressions: number; clicks: number; leads: number }[];
    ads: { adId: string; ad: string; campaign: string; account: string; spend: number; impressions: number; clicks: number; leads: number; days: number; thumbnailUrl: string | null; title: string | null; status: string | null }[];
    freya: { label: string; url: string }[]; companyWide: boolean;
  };
  /** Rooms sold and cancelled from Mango, as CRM 360's Deals Closed; held, reserved and given up from Booking. */
  sales: RoomSalesData;
  deals: {
    reservation: MoveTotal; holding: MoveTotal; closed: MoveTotal; cancelled: MoveTotal; rows: DealRow[]; now: { holding: number; reservation: number; total: number; value: number } | null;
    /** The deals on hold at any time on these days, up to `upTo`; absent from an older server. */
    onHold?: MoveTotal & { upTo: string; rows: HoldRow[] };
  };
  tasks: { open: number; overdue: number; waiting: number; awaiting: number; done?: number; team: { employeeId: string; name: string; position: string; photoUrl: string | null; active: number; today: number; overdue: number; waiting: number; done?: number; workload: string }[] };
  meetings: {
    id: string; type: string; title: string; date: string; time: string | null; attendees: number; agendaItems: number; actionItems: number;
    // what was written: the topics with who added them, and the agenda and minutes text
    agenda?: string | null; minutes?: string | null; topics?: { text: string; topic: string; byId: string; byName: string }[];
  }[];
  photos: {
    visits: number; photos: number; rows: (PlanRow & { urls: string[] })[];
    customerReports: { total: number; customers: number; cards: { leadId: string; customer: string; by: string; byId?: string | null; date: string; at: string; recordIds: string[] }[] };
  };
  sellers: SellerRow[];
  targets: TeamTargetsData;
};

const PRESET_KEYS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This week' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
];
const TARGET_ROLES = ['super_admin', 'admin', 'manager', 'closer'];
/** The Agency sales team tab is management's (owner, 2026-12-09, B15); the API refuses anybody else. */
const AGENCY_TEAM_ROLES = ['super_admin', 'admin', 'manager'];
type View = 'day' | 'agency-team';
const MOVE_META: Record<DealMove, { label: string; color: 'primary' | 'warning' | 'success' | 'error' }> = {
  reservation: { label: 'Reservation', color: 'primary' },
  holding: { label: 'Holding', color: 'warning' },
  closed: { label: 'Closed', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'error' },
};
type Mode = 'marina_office' | 'online_meeting' | 'project_visit';
const MODE_LABEL: Record<Mode, string> = { marina_office: 'At Marina Office', online_meeting: 'Online meeting', project_visit: 'Went to see the project / land' };
const MODES = Object.keys(MODE_LABEL) as Mode[];
/** The last day of the month that starts on `start`. */
const monthEnd = (start: string) => new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10);
const durationText = (s: number | null) => (s == null ? '—' : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`);

// ── building blocks ───────────────────────────────────────────────────────────────────────────

/** The fields of a plan a search looks in: who, where, when and what the seller wrote. */
const planFields = (r: PlanRow): SearchValue[] => [r.agency, r.seller, ...(r.faces ?? []).map((f) => f.name), r.recipient, r.type, r.written, leadSourceLabel(r.via), formatDate(r.date), reportMarkText(r)];
const planSearch = { placeholder: 'Search customer, agency, salesperson or report', fields: planFields };
/** The seller of a plan, and whoever went along, each with their face. */
const planPeople = (r: PlanRow) => (r.faces?.length ? <StaffNames people={r.faces} size={24} /> : <StaffName name={r.seller} employeeId={r.employeeId} size={24} />);

/** The phone log behind a figure: all the calls, the outgoing ones, or the missed and rejected ones. */
/** The seller, the closer and the agency of a deal, each with their face and labelled. */
function DealPeople({ r }: { r: Pick<DealRow, 'seller' | 'saleId' | 'closer' | 'closerId' | 'agency'> }) {
  return (
    <Stack spacing={0.5}>
      {r.seller && r.seller !== '—' && <StaffName name={r.seller} userId={r.saleId} size={24} title="Seller" />}
      {r.closer && <StaffName name={r.closer} userId={r.closerId} size={24} sub="Closer" title="Closer" />}
      {r.agency && r.agency !== '—' && <Typography variant="body2" color="text.secondary">{r.agency}</Typography>}
      {(!r.seller || r.seller === '—') && !r.closer && (!r.agency || r.agency === '—') && '—'}
    </Stack>
  );
}

function CallLog({ kind, total, first, from, to, personId, onRow }: {
  kind: LogList; total: number; first: CallRow[] | null; from: string; to: string; personId: string; onRow: (c: CallRow) => void;
}) {
  const page = usePaged<CallRow>('/manager-report/call-log', { from, to, kind, ...(personId ? { employeeId: personId } : {}) }, kind === 'all' ? first : null, total);
  return (
    <Paged page={page} what="the calls">
      {(rows) => (
        <RowsTable rows={rows} empty="No call in the phone log for this period." max={Infinity} onRow={onRow}
          search={{ placeholder: rows.length < page.count ? 'Search the calls loaded' : 'Search customer, salesperson, source or note', fields: (c) => [c.contact, c.seller, c.written, leadSourceLabel(c.source), statusLabel(c.status ?? ''), formatDateTime(c.at)] }}
          cols={[
            { label: 'Time', render: (c) => formatDateTime(c.at), w: 150 },
            { label: 'Seller', render: (c) => <StaffName name={c.seller} employeeId={c.employeeId} size={24} /> },
            { label: 'Source', align: 'center', w: 70, render: (c) => <LeadSourceIcon source={c.source} title="Came from" /> },
            { label: 'Contact', render: (c) => c.contact },
            { label: 'Result', render: (c, query) => (
              <>
                {`${c.direction === 'inbound' ? 'In' : 'Out'} · ${statusLabel(c.status ?? '') || '—'} · ${durationText(c.durationSec)}`}
                {c.written && <WrittenReport text={c.written} query={query} lines={2} />}
              </>
            ) },
          ]} />
      )}
    </Paged>
  );
}

/** The people who looked after an agency's office visits, each once, with their faces. */
function MetBy({ visits }: { visits: PicVisitRef[] }) {
  const people = new Map<string, StaffRef>();
  for (const x of visits) {
    const names = x.pic && x.pic !== '—' ? x.pic.split(', ') : [];
    const ids = x.picIds?.length === names.length ? x.picIds : undefined;
    names.forEach((name, i) => people.set(ids?.[i] ?? name, { name, userId: ids?.[i] }));
  }
  return people.size ? <StaffNames people={[...people.values()]} size={22} /> : <Typography variant="body2" color="text.disabled">Not recorded</Typography>;
}

// ── the page ──────────────────────────────────────────────────────────────────────────────────

/** A meeting's topics, each with who added it, then the agenda and minutes text - all of it. */
function MeetingWords({ m }: { m: Report['meetings'][number] }) {
  const topics = m.topics ?? [];
  if (!topics.length && !m.agenda?.trim() && !m.minutes?.trim()) return <Typography variant="body2" color="text.disabled">Nothing written</Typography>;
  return (
    <Stack spacing={0.75} sx={{ minWidth: 260 }}>
      {topics.map((t, i) => (
        <Box key={i}>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            <Box component="span" sx={{ fontWeight: 700 }}>{t.topic}:</Box> {t.text}
          </Typography>
          <StaffName name={t.byName} userId={t.byId} size={20} variant="caption" />
        </Box>
      ))}
      {m.agenda?.trim() && (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          <Box component="span" sx={{ fontWeight: 700 }}>Agenda:</Box> {m.agenda}
        </Typography>
      )}
      {m.minutes?.trim() && (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          <Box component="span" sx={{ fontWeight: 700 }}>Minutes:</Box> {m.minutes}
        </Typography>
      )}
    </Stack>
  );
}

export default function ManagerReportPage({ role }: { role?: string }) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const today = businessToday();
  const from = sp.get('mrFrom') || today;
  const to = sp.get('mrTo') || from;
  const personId = sp.get('mrPerson') || '';
  const [custom, setCustom] = usePageState('managerReport.custom', false);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [people, setPeople] = useState<{ employeeId: string; name: string }[]>([]);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [targetHistory, setTargetHistory] = useState<{ employeeId: string; name: string } | null>(null); // 2026-12-15, #5
  const [removing, setRemoving] = useState(''); // the seller being taken off the target list from the sellers' table
  const [dealFilter, setDealFilter] = usePageState<DealMove | null>('managerReport.deals', null);
  const [roomList, setRoomList] = usePageState<RoomList | null>('managerReport.rooms', null);
  const [visitList, setVisitList] = usePageState<VisitList>('managerReport.visits', 'done');
  const [callList, setCallList] = usePageState<CallList>('managerReport.calls', 'done');
  const [logList, setLogList] = usePageState<LogList>('managerReport.log', 'all');
  const [channel, setChannel] = usePageState<string | null>('managerReport.channel', null);
  const [sellerList, setSellerList] = useState<SellerList | null>(null);
  // The records behind a work figure: a step of the history, so Back from a record opened in it comes back to it
  const [workList, setWorkList] = usePageState<WorkListOpen | null>('managerReport.work', null, { step: true });
  // the seller cards of the Calls section narrowed to one category, one seller, or both (2026-12-15, #9)
  const [callCategory, setCallCategory] = usePageState<SellerCallsCategory | ''>('managerReport.callCategory', '');
  const [callSeller, setCallSeller] = usePageState('managerReport.callSeller', '');
  const [visitModal, setVisitModal] = useState<{ pic: string; purpose: string; visits: PicVisitRef[] } | null>(null);
  const canSetTargets = !!role && TARGET_ROLES.includes(role);
  /**
   * Take a seller off the month's target list from the sellers' table (owner, 2026-12-27: "Add option to remove
   * sellers from target dashboard now we dont have option to remove sellers from dashboard report"). The same
   * rule and route as Remove in Set targets (api/src/manager-report/target-list.rules.ts): from that month on,
   * earlier months unchanged, nobody's targets deleted. The report is read again afterwards.
   */
  const removeFromTargets = async (s: { employeeId: string; name: string }, period: string) => {
    const month = /^\d{4}-\d{2}$/.test(period)
      ? new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
      : period;
    const ok = await confirmAction({
      title: `Take ${s.name} off the target list?`,
      message: `From ${month} on, ${s.name} is not in this report's targets, their totals or the sellers' table. Earlier months are not changed, the targets saved for ${s.name} are kept, and you can add them back in Set targets at any time.`,
      confirmLabel: 'Take off the list',
    });
    if (!ok) return;
    setRemoving(s.employeeId);
    try {
      await api.post(`/manager-report/target-list/${s.employeeId}`, { onList: false }, { params: { period } });
      toast.success(`${s.name} is off the target list from ${month}`);
      setReload((n) => n + 1);
    } catch (e) { toast.error(errMsg(e)); } finally { setRemoving(''); }
  };
  const canAgencyTeam = !!role && AGENCY_TEAM_ROLES.includes(role);
  const view: View = canAgencyTeam && sp.get('mrView') === 'agency-team' ? 'agency-team' : 'day';

  // URL-backed filters: replace, so a date change is not a history step (HubTabs pushes sections).
  const setParams = useCallback((patch: Record<string, string | null>) => {
    const n = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); }
    setSp(n, { replace: true });
  }, [sp, setSp]);
  const setRange = (f: string, t: string) => setParams({ mrFrom: f, mrTo: t });
  // a tab is a history step, so Back returns to the tab you were reading (history-push-vs-replace)
  const setView = (v: View) => {
    const n = new URLSearchParams(sp);
    if (v === 'day') n.delete('mrView'); else n.set('mrView', v);
    setSp(n);
  };

  useEffect(() => {
    if (view !== 'day') { setLoading(false); return; } // the Agency sales team tab reads its own report
    if (from > to) return; // the To picker cannot go before From; a typed URL can - wait for a real range
    let alive = true;
    setLoading(true); setError('');
    api.get<Report>('/manager-report', { params: { from, to, ...(personId ? { employeeId: personId } : {}) } })
      .then((r) => { if (alive) { setData(r.data); setLoadedAt(new Date()); } })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to, personId, reload, view]);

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
  // an appointment or a Matrix tick among the agency visits opens itself; everything else is a plan
  const openPlan = (r: { id: string; link?: string | null }) => (r.link ? nav(r.link) : nav(`/visits/${r.id}`));
  const visitsDoneBy = (employeeId: string) => (data?.agencyVisits.rows ?? []).filter((v) => v.people.includes(employeeId)).sort(byNewest);
  const openCall = (c: CallRow) => nav(c.leadId ? `/customers/${c.leadId}` : c.agencyId ? `/agencies/${c.agencyId}` : '/calls');
  // a figure shows its own list below the figures and goes to it (2026-12-08: "when we click on the
  // number it need to take us there"); each row then opens the record
  const showVisits = (l: VisitList) => () => { setVisitList(l); scrollTo('agency-visit-rows'); };
  const showCalls = (l: CallList) => () => { setCallList(l); scrollTo('call-plans'); };
  const showLog = (l: LogList) => () => { setLogList(l); scrollTo('call-log'); };
  // a channel of another range or person may not exist in this one — not when the page comes Back
  // with the one it had (useOnChange)
  useOnChange(() => { setChannel(null); }, [from, to, personId]);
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
  const saleSource = data?.sales.source === 'mango' ? ' · Mango' : ' · deal board';
  // the Calls and On hold tiles (2026-12-15, #4): each opens exactly what it counts
  const every = data?.calls.every;
  const onHold = data?.deals.onHold;
  const openEveryCall = () => {
    if (!data || !every) return;
    setSellerList({ kind: 'calls', title: 'Calls', figure: num(every.total), note: `${rangeText} · ${data.counting.everyCall ?? ''}`, rows: every.rows, employeeId: data.person?.employeeId ?? '', logged: every.logged });
  };
  const openOnHold = () => {
    if (!data || !onHold) return;
    const upTo = onHold.upTo < `${data.range.to}T17:00:00.000Z` ? ` (up to ${formatDateTime(onHold.upTo)})` : '';
    setSellerList({ kind: 'hold', title: 'On hold', figure: num(onHold.deals), note: `${rangeText}${upTo} · ${data.counting.onHold ?? ''}`, rows: onHold.rows });
  };
  const booking = data && bookingRead(data.sales) ? data.sales : null;
  const showRooms = (l: RoomList) => () => { setRoomList(l); scrollTo('sales'); };
  // a target is for the whole month, whatever days the report shows
  const month = data ? { from: data.range.monthStart, to: monthEnd(data.range.monthStart) } : { from, to };
  const byNewest = (a: PlanRow, b: PlanRow) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`);
  const visitRows = !data ? [] : visitList === 'planned' ? [...data.agencyVisits.rows, ...(data.agencyVisits.notDoneRows ?? [])].sort(byNewest)
    : visitList === 'reported' ? data.agencyVisits.rows.filter((r) => r.reportComplete) : visitList === 'missing' ? data.agencyVisits.rows.filter((r) => !r.reportComplete) : data.agencyVisits.rows;
  const visitedAgencies = useMemo(() => {
    const by = new Map<string, { agencyId: string; agency: string; visits: number; reported: number; photos: number; people: Map<string, StaffRef>; last: string }>();
    for (const r of data?.agencyVisits.rows ?? []) {
      if (!r.agencyId) continue;
      const a = by.get(r.agencyId) ?? { agencyId: r.agencyId, agency: r.agency, visits: 0, reported: 0, photos: 0, people: new Map<string, StaffRef>(), last: r.date };
      a.visits++;
      if (r.reportComplete) a.reported++;
      a.photos += r.photos ?? 0;
      for (const f of r.faces?.length ? r.faces : [{ name: r.seller, employeeId: r.employeeId }]) a.people.set(f.employeeId ?? f.name, f);
      if (r.date > a.last) a.last = r.date;
      by.set(r.agencyId, a);
    }
    return [...by.values()].sort((a, b) => b.visits - a.visits || a.agency.localeCompare(b.agency))
      .map((a) => ({ ...a, sellers: [...a.people.values()] }));
  }, [data]);
  const visitsTo = (agencyId: string) => (data?.agencyVisits.rows ?? []).filter((r) => r.agencyId === agencyId).sort(byNewest);
  // a seller's own calls and texts, behind the numbers under their face in the Calls section
  const openSellerCalls = (r: SellerCallsRow, list: SellerCallsList) => {
    if (!data) return;
    const mine = (rows: PlanRow[] | undefined) => (rows ?? []).filter((x) => x.people.includes(r.employeeId)).sort(byNewest);
    const log = { log: 'all', outbound: 'outbound', missed: 'missed' } as const;
    // the period's other work (2026-12-15, #9): the work ledger's own records, as the sellers' table opens them
    const work = {
      visits: { title: 'We visited agency', kind: 'visit_agency', hint: "visits made to an agency's office" },
      agencyBrought: { title: 'Agency brought customer', kind: 'have_customer', hint: 'customers with an agency on the record' },
      sold: { title: 'Sold', kind: 'sold', hint: 'rooms sold in Mango' },
      holding: { title: 'Holding', kind: 'holding', hint: 'rooms put on hold or reserved' },
    } as const;
    if (list === 'visits' || list === 'agencyBrought' || list === 'sold' || list === 'holding') {
      const w = work[list];
      setWorkList({
        title: `${r.name} · ${w.title}`, hint: w.hint,
        filter: { from: data.range.from, to: data.range.to, kind: w.kind, employeeId: r.employeeId, ...(list === 'agencyBrought' ? { agenciesOnly: 'true' as const } : {}) },
      });
      return;
    }
    if (list === 'log' || list === 'outbound' || list === 'missed') {
      const total = list === 'log' ? r.log : r[list];
      const title = { log: 'Phone log', outbound: 'Outgoing calls', missed: 'Missed / rejected calls' }[list];
      setSellerList({ kind: 'log', title: `${r.name} · ${title}`, figure: num(total), note: rangeText, employeeId: r.employeeId, total, log: log[list] });
      return;
    }
    const lists = {
      calls: { title: 'Calls made', rows: mine(data.calls.rows) },
      callsMissing: { title: 'Calls without a report', rows: mine(data.calls.rows).filter((x) => !x.reportComplete) },
      texts: { title: 'Texts sent', rows: mine(data.calls.textRows) },
      textsMissing: { title: 'Texts without a report', rows: mine(data.calls.textRows).filter((x) => !x.reportComplete) },
      planned: { title: 'Calls planned, made or not', rows: mine([...data.calls.rows, ...(data.calls.notDoneRows ?? [])]) },
    }[list];
    setSellerList({ kind: 'plans', title: `${r.name} · ${lists.title}`, figure: num(lists.rows.length), note: rangeText, rows: lists.rows });
  };
  const callRows = !data ? [] : callList === 'texts' ? data.calls.textRows ?? []
    : callList === 'textsMissing' ? (data.calls.textRows ?? []).filter((r) => !r.reportComplete)
    : callList === 'missing' ? data.calls.rows.filter((r) => !r.reportComplete)
    : callList === 'planned' ? [...data.calls.rows, ...(data.calls.notDoneRows ?? [])].sort(byNewest) : data.calls.rows;
  const texting = callList === 'texts' || callList === 'textsMissing';
  // a seller picked for the cards who is not in this period's report any more is no longer picked
  const callSellerShown = data?.calls.bySeller?.some((r) => r.employeeId === callSeller) ? callSeller : '';
  const maxSpend = Math.max(1, ...(data?.marketing.days ?? []).map((d) => d.spend));

  return (
    <Box>
      {/* ── title, range, person, targets ── */}
      <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, mb: 2.5, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={1.5}>
          <Box>
            <Typography component="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 800, lineHeight: 1.15 }}>
              {view === 'agency-team' ? 'Manager Report · Agency sales team' : 'Manager Report'}
            </Typography>
            <Typography sx={{ fontSize: 17, color: 'text.secondary', mt: 0.5 }}>
              {rangeText}{personId ? ` · ${people.find((p) => p.employeeId === personId)?.name ?? data?.person?.name ?? 'One person'}` : ' · Everyone'}
              {view === 'day' && loadedAt && <> · live, loaded {loadedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</>}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="flex-start" flexWrap="wrap" useFlexGap>
            {canSetTargets && (
              <Button variant="contained" startIcon={<FlagRoundedIcon />} onClick={() => setTargetsOpen(true)} sx={{ fontWeight: 700, minHeight: 44 }}>
                Set targets
              </Button>
            )}
            <Button variant="outlined" startIcon={<RefreshRoundedIcon />} onClick={() => setReload((n) => n + 1)} disabled={view === 'day' && loading} sx={{ minHeight: 44 }}>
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
        {canAgencyTeam && (
          <Tabs value={view} onChange={(_, v: View) => setView(v)} sx={{ mt: 1.5, borderBottom: 1, borderColor: 'divider' }} aria-label="Which report">
            <Tab value="day" label="Day report" sx={{ fontWeight: 700, fontSize: 15 }} />
            <Tab value="agency-team" label="Agency sales team" sx={{ fontWeight: 700, fontSize: 15 }} />
          </Tabs>
        )}
      </Paper>

      {view === 'agency-team' && (
        <AgencyTeamReport from={from} to={to} employeeId={personId} reload={reload} onPerson={(id) => setParams({ mrPerson: id })} />
      )}
      {view === 'day' && loading && <LinearProgress sx={{ mb: 2 }} />}
      {view === 'day' && error && <LoadError what="the Manager Report" error={error} onRetry={() => setReload((n) => n + 1)} />}
      {view === 'day' && !data && loading && <CardSkeleton />}
      {view === 'day' && data?.incomplete && <IncompleteNotice missing={data.missing} onReload={() => setReload((n) => n + 1)} />}

      {view === 'day' && data && h && (
        <>
          {/* ── the day at a glance ── */}
          <Box sx={{ display: 'grid', gap: 1.5, mb: 2.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', lg: 'repeat(5, 1fr)' } }}>
            <BigTile label="Visitors at the office" value={num(h.visitors)} color="#2563eb" onClick={() => scrollTo('visitors')}
              sub={v ? `${num(v.withAgency)} with agency · ${num(v.direct)} direct` : undefined} />
            {/* the four tiles of the day as the owner defined them (2026-12-15, #4); each opens exactly what it counts */}
            <BigTile label="We visited agencies" value={num(h.agencyVisits)} color="#7c3aed" onClick={showVisits('done')}
              sub={<>{num(data.agencyVisits.agencies)} agencies{data.agencyVisits.missing > 0 && <Box component="span" sx={{ color: 'error.main', fontWeight: 700 }}> · {num(data.agencyVisits.missing)} without a report</Box>}</>} />
            {every ? (
              <BigTile label="Calls" value={num(every.total)} color="#0891b2" onClick={openEveryCall}
                sub={`${num(every.logged)} in the phone log + ${num(every.reported)} reported · texts apart`} />
            ) : (
              <BigTile label="Calls made" value={num(h.calls)} color="#0891b2" onClick={() => scrollTo('calls')}
                sub={`${num(h.callLog)} in the phone log`} />
            )}
            <BigTile label="Online leads" value={num(h.onlineLeads)} color="#db2777" onClick={() => scrollTo('online-leads')}
              sub={data.onlineLeads.byChannel.slice(0, 2).map((c) => `${c.key} ${c.count}`).join(' · ') || undefined} />
            <BigTile label="Ad spend" value={formatMoneyShort(h.adSpend)} color="#ea580c" onClick={() => scrollTo('marketing')}
              sub={data.marketing.hasData ? `${num(data.marketing.impressions)} impressions` : 'No ad figures for these days'} />
            <BigTile label="Units sold" value={num(h.sold)} color="#16a34a" onClick={showRooms('sold')}
              sub={`${formatMoneyShort(h.soldValue)}${saleSource}`} />
            {/* Booking records every hold and reservation; our own board only those somebody moved */}
            <BigTile label="New reservations" value={num(booking ? booking.reserved.units : h.reserved)} color="#059669"
              onClick={booking ? showRooms('reserved') : () => { setDealFilter('reservation'); scrollTo('deals'); }}
              sub={booking ? `${num(booking.putOnHold.units)} put on hold · Booking` : `${num(h.putOnHold)} put on hold · deal board`} />
            {onHold ? (
              <BigTile label="On hold" value={num(onHold.deals)} color="#ca8a04" onClick={openOnHold}
                sub={`${num(onHold.units)} units · ${formatMoneyShort(onHold.value)} · deal board`} />
            ) : (
              <BigTile label="On hold now" value={num(booking ? booking.now.onHold.units : h.holdingNow)} color="#ca8a04" {...(booking ? { onClick: showRooms('now_hold') } : { to: '/bookings/holding' })}
                sub={booking ? `${num(booking.now.reserved.units)} reserved · Booking, today` : data.deals.now ? `${num(data.deals.now.reservation)} reserved · on the board today` : 'On the board today'} />
            )}
            <BigTile label="Units cancelled" value={num(h.cancelled)} color="#dc2626" onClick={showRooms('cancelled')}
              sub={`${formatMoneyShort(h.cancelledValue)}${saleSource}`} />
            <BigTile label="Overdue tasks" value={num(data.tasks.overdue)} color="#b91c1c" onClick={() => scrollTo('tasks')}
              sub={`${num(data.tasks.open)} open · ${num(data.tasks.awaiting)} awaiting approval`} />
          </Box>

          {/* ── targets, month to date ── */}
          <TeamTargets targets={data.targets} monthStart={month.from} monthEnd={month.to} asOf={data.range.asOf} person={data.person} hint={data.counting.targets}
            onSet={canSetTargets ? () => setTargetsOpen(true) : undefined} onOpen={setWorkList} />

          {/* ── visitors ── */}
          <Section id="mr-visitors" title="Visitors at the office" hint={data.counting.visitors}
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
                <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
                  <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Agencies that visited us</Typography>
                    <RowsTable rows={v.agencies} empty="No agency visited the office in this period." max={12}
                      onRow={(a) => openVisits([`agencyName:${a.name}`], a.name, 'All visits')?.()}
                      cols={[
                        { label: 'Agency', render: (a) => <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{a.name}</Typography> },
                        { label: 'With customer', align: 'right', render: (a) => (
                          <CellNumber n={a.withCustomer} label={`visits of ${a.name} with a customer`} onClick={() => openVisits([`agencyName:${a.name}:with`], a.name, 'With customer')?.()} />
                        ) },
                        { label: 'Alone', align: 'right', render: (a) => (
                          <CellNumber n={a.withoutCustomer} label={`visits of ${a.name} alone`} onClick={() => openVisits([`agencyName:${a.name}:without`], a.name, 'Alone')?.()} />
                        ) },
                        // who looked after them: the PIC of each visit, as CRM 360 names them
                        { label: 'Met by', render: (a) => <MetBy visits={visitsOf([`agencyName:${a.name}`])} /> },
                      ]} />
                  </Box>
                  {/*
                    The other way round, in the same box (2026-12-10, on "Agencies that visited us": "copy
                    this box and add another report ... data information keying"): the agencies our sellers
                    went to, how many of those visits have their report keyed in, the photos taken, and
                    who keyed them. Counted from the same visits as "We visited agencies" below.
                  */}
                  <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Agencies we visited</Typography>
                    <RowsTable rows={visitedAgencies} empty="Nobody visited an agency in this period." max={12}
                      onRow={(a) => setSellerList({ kind: 'plans', title: `${a.agency} · Visits made`, figure: num(a.visits), note: rangeText, bySeller: true, rows: visitsTo(a.agencyId) })}
                      search={{ placeholder: 'Search agency or salesperson', fields: (a) => [a.agency, ...a.sellers.map((x) => x.name)] }}
                      cols={[
                        { label: 'Agency', render: (a) => <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{a.agency}</Typography> },
                        { label: 'Visits', align: 'right', render: (a) => (
                          <CellNumber n={a.visits} label={`visits to ${a.agency}`}
                            onClick={() => setSellerList({ kind: 'plans', title: `${a.agency} · Visits made`, figure: num(a.visits), note: rangeText, bySeller: true, rows: visitsTo(a.agencyId) })} />
                        ) },
                        { label: 'Report keyed', align: 'right', render: (a) => (
                          <>
                            <CellNumber n={a.reported} label={`visits to ${a.agency} with a report`}
                              onClick={() => setSellerList({ kind: 'plans', title: `${a.agency} · With a report`, figure: num(a.reported), note: rangeText, bySeller: true, rows: visitsTo(a.agencyId).filter((x) => x.reportComplete) })} />
                            {a.visits > a.reported && (
                              <CellNumber n={a.visits - a.reported} label={`visits to ${a.agency} without a report`}
                                onClick={() => setSellerList({ kind: 'plans', title: `${a.agency} · Report missing`, figure: num(a.visits - a.reported), note: rangeText, bySeller: true, rows: visitsTo(a.agencyId).filter((x) => !x.reportComplete) })}>
                                <Box component="span" sx={{ color: 'error.main', fontSize: 13, display: 'block' }}>{num(a.visits - a.reported)} missing</Box>
                              </CellNumber>
                            )}
                          </>
                        ) },
                        { label: 'Photos', align: 'right', render: (a) => num(a.photos) },
                        { label: 'Keyed by', render: (a) => <StaffNames people={a.sellers} size={22} /> },
                        { label: 'Last visit', render: (a) => formatDate(a.last) },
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
                              <Stack direction="row" justifyContent="space-between"><Typography sx={{ fontSize: 15 }}>{p.name}</Typography><CellNumber n={p.total} label={`visits about ${p.name}`} onClick={() => openVisits([`project:${p.name}`], p.name, 'Project shown')?.()} /></Stack>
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
          <Section id="mr-agency-visits" title="We visited agencies" hint={data.counting.agencyVisits}>
            <Grid>
              <Fig label="Visits made" value={data.agencyVisits.done} tone="#7c3aed" active={visitList === 'done'} onClick={showVisits('done')} />
              <Fig label="With a report" value={data.agencyVisits.reported} active={visitList === 'reported'} onClick={showVisits('reported')} />
              <Fig label="Report missing" value={data.agencyVisits.missing} tone={data.agencyVisits.missing ? '#dc2626' : undefined} active={visitList === 'missing'} onClick={showVisits('missing')} />
              <Fig label="Visits planned" value={data.agencyVisits.planned} active={visitList === 'planned'} onClick={showVisits('planned')} />
              <Fig label="Agencies visited" value={data.agencyVisits.agencies} active={visitList === 'agencies'} onClick={showVisits('agencies')} />
            </Grid>
            <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: '400px minmax(0, 1fr)' } }}>
              {/* below the list where the two do not fit side by side: the figures above open the list */}
              <Box sx={{ order: { xs: 1, xl: 0 } }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>By seller</Typography>
                <RowsTable rows={data.agencyVisits.bySeller} empty="Nobody visited an agency in this period." max={15}
                  onRow={(r) => setParams({ mrPerson: r.employeeId })}
                  cols={[
                    { label: 'Seller', render: (r) => <StaffName name={r.seller} employeeId={r.employeeId} size={28} bold /> },
                    { label: 'Visits', align: 'right', render: (r) => (
                      <CellNumber n={r.count} label={`agency visits made by ${r.seller}`}
                        onClick={() => setSellerList({ kind: 'plans', title: `${r.seller} · Visits made`, figure: num(r.count), note: rangeText, rows: visitsDoneBy(r.employeeId) })} />
                    ) },
                    { label: 'No report', align: 'right', render: (r) => (
                      <CellNumber n={r.missing} label={`visits of ${r.seller} without a report`}
                        onClick={() => setSellerList({ kind: 'plans', title: `${r.seller} · Report missing`, figure: num(r.missing), note: rangeText, rows: visitsDoneBy(r.employeeId).filter((x) => !x.reportComplete) })}>
                        <Box component="span" sx={{ color: r.missing ? 'error.main' : undefined }}>{num(r.missing)}</Box>
                      </CellNumber>
                    ) },
                    { label: 'Agencies', align: 'right', render: (r) => (
                      <CellNumber n={r.agencies} label={`agencies visited by ${r.seller}`}
                        onClick={() => setSellerList({ kind: 'plans', title: `${r.seller} · Agencies visited`, figure: num(r.agencies), note: `${rangeText} · the newest visit to each agency`,
                          rows: visitsDoneBy(r.employeeId).filter((v, i, all) => v.agencyId && all.findIndex((x) => x.agencyId === v.agencyId) === i) })} />
                    ) },
                  ]} />
              </Box>
              <Box id="mr-agency-visit-rows" sx={{ scrollMarginTop: 80, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>
                  {visitList === 'agencies' ? `Agencies visited (${num(visitedAgencies.length)})`
                    : `${{ planned: 'Visits planned, made or not', reported: 'Visits with a report', missing: 'Visits without a report', done: 'Visits made: which agency, by whom, when' }[visitList]} (${num(visitRows.length)})`}
                </Typography>
                {visitList === 'agencies' ? (
                  <RowsTable key="agencies" rows={visitedAgencies} empty="No agency was visited in this period." onRow={(a) => nav(`/agencies/${a.agencyId}`)}
                    cols={[
                      { label: 'Agency', render: (a) => a.agency },
                      { label: 'Visits', align: 'right', render: (a) => (
                        <CellNumber n={a.visits} label={`visits to ${a.agency}`}
                          onClick={() => setSellerList({ kind: 'plans', title: `${a.agency} · Visits made`, figure: num(a.visits), note: rangeText, bySeller: true, rows: data.agencyVisits.rows.filter((r) => r.agencyId === a.agencyId).sort(byNewest) })} />
                      ) },
                      { label: 'Seller', render: (a) => <StaffNames people={a.sellers} size={22} /> },
                      { label: 'Last visit', render: (a) => formatDate(a.last) },
                    ]} />
                ) : (
                  <RowsTable key={visitList} rows={visitRows} search={planSearch} cards={[3, 5]} max={25} empty={visitList === 'planned' ? 'No agency visit was planned in this period.' : 'No agency visit was made in this period.'} onRow={openPlan}
                    cols={[
                      { label: 'Date', w: 130, render: (r) => (
                        <>
                          {`${formatDate(r.date)}${r.time ? ` ${r.time}` : ''}`}
                          {r.plannedFor && r.plannedFor !== r.date && <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>Planned for {formatDate(r.plannedFor)}</Typography>}
                        </>
                      ) },
                      { label: 'Seller', render: planPeople },
                      { label: 'Agency', render: (r) => r.agencyId ? <Link component="button" sx={{ textAlign: 'left' }} onClick={(e) => { e.stopPropagation(); nav(`/agencies/${r.agencyId}`); }}>{r.agency}</Link> : r.agency },
                      { label: 'Report', render: (r) => <ReportMark {...r} /> },
                      { label: 'What the seller wrote', w: '40%', render: (r, query) => (
                        <>
                          {r.recipient && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>Met {r.recipient}</Typography>}
                          <WrittenReport text={r.written} query={query} fontSize={14} />
                        </>
                      ) },
                    ]} />
                )}
              </Box>
            </Box>
          </Section>

          {/* ── calls ── */}
          <Section id="mr-calls" title="Calls" hint={data.counting.calls}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/calls')}>Calls page</Button>}>
            {/* from a date to a date, here too (2026-12-10): the dates of the whole report, so every figure agrees */}
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              <TextField size="small" type="date" label="From" value={from} InputLabelProps={{ shrink: true }} inputProps={{ max: to }}
                onChange={(e) => { if (e.target.value) { setCustom(true); setRange(e.target.value, e.target.value > to ? e.target.value : to); } }} />
              <TextField size="small" type="date" label="To" value={to} InputLabelProps={{ shrink: true }} inputProps={{ min: from }}
                onChange={(e) => { if (e.target.value) { setCustom(true); setRange(from, e.target.value); } }} />
              <Typography variant="body2" color="text.secondary">The dates of the whole report</Typography>
            </Stack>
            {(data.calls.bySeller?.length ?? 0) > 0 && (
              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                {/* which sellers' cards are shown below; the figures stay the whole section's */}
                <TextField select size="small" label="Seller cards by" value={callCategory} sx={{ minWidth: 220 }}
                  onChange={(e) => setCallCategory(e.target.value as SellerCallsCategory | '')}>
                  <MenuItem value="">Everything</MenuItem>
                  {SELLER_CALLS_CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Seller" value={callSellerShown} sx={{ minWidth: 200 }}
                  onChange={(e) => setCallSeller(e.target.value)}>
                  <MenuItem value="">All sellers</MenuItem>
                  {[...(data.calls.bySeller ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
                    <MenuItem key={r.employeeId} value={r.employeeId}>{r.name}</MenuItem>
                  ))}
                </TextField>
                {(callCategory || callSellerShown) && (
                  <Button size="small" onClick={() => { setCallCategory(''); setCallSeller(''); }}>Show all</Button>
                )}
              </Stack>
            )}
            <Grid>
              <Fig label="Calls made" value={data.calls.done} tone="#0891b2" active={callList === 'done'} onClick={showCalls('done')} />
              <Fig label="Calls without a report" value={data.calls.missing} tone={data.calls.missing ? '#dc2626' : undefined} active={callList === 'missing'} onClick={showCalls('missing')} />
              <Fig label="Calls planned" value={data.calls.planned} active={callList === 'planned'} onClick={showCalls('planned')} />
              <Fig label="Texts sent" value={data.calls.textsDone} active={callList === 'texts'} onClick={showCalls('texts')} />
              <Fig label="Texts without a report" value={data.calls.textsMissing} tone={data.calls.textsMissing ? '#dc2626' : undefined} active={callList === 'textsMissing'} onClick={showCalls('textsMissing')} />
              {data.calls.unmarked > 0 && (
                <Fig label="Call or text, not chosen" value={data.calls.unmarked}
                  onClick={() => setWorkList({ title: 'Call or text, not chosen', hint: 'the seller has not said which', filter: { from: data.range.from, to: data.range.to, kind: 'call_or_text', ...(data.person ? { employeeId: data.person.employeeId } : {}) } })} />
              )}
              <Fig label="Calls in the phone log" value={data.calls.log.total} active={logList === 'all'} onClick={showLog('all')} />
              <Fig label="Outgoing" value={data.calls.log.outbound} active={logList === 'outbound'} onClick={showLog('outbound')} />
              <Fig label="Missed / rejected" value={data.calls.log.missed} tone="#dc2626" active={logList === 'missed'} onClick={showLog('missed')} />
              {/* each seller under their face, filling the room beside the figures (2026-12-10) */}
              {filterSellerCalls(data.calls.bySeller ?? [], callCategory, callSellerShown).map((r) => (
                <SellerCallCard key={r.employeeId} row={r} only={callCategory} onOpen={(l) => openSellerCalls(r, l)} onPerson={() => setParams({ mrPerson: r.employeeId })} />
              ))}
            </Grid>
            <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
              <Box id="mr-call-plans" sx={{ scrollMarginTop: 80, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>
                  {{ done: 'Whom we called', missing: 'Calls without a report', planned: 'Calls planned, made or not', texts: 'Whom we texted', textsMissing: 'Texts without a report' }[callList]} ({num(callRows.length)})
                </Typography>
                <RowsTable key={callList} rows={callRows} onRow={openPlan} max={25} search={planSearch} cards={[3, 6]}
                  empty={texting ? 'No text to show in this period.' : callList === 'planned' ? 'No call was planned in this period.' : 'No call to show in this period.'}
                  cols={[
                    { label: 'Date', render: (r) => formatDate(r.date), w: 110 },
                    { label: 'Seller', render: planPeople },
                    { label: texting ? 'Texted' : callList === 'planned' ? 'Whom' : 'Called', render: (r) => r.recipient || r.agency },
                    // what it was made on, as the seller recorded it (LINE, WhatsApp, Mobile ...)
                    { label: 'Via', align: 'center', w: 60, render: (r) => <LeadSourceIcon source={r.via} title={texting ? 'Texted on' : 'Called on'} /> },
                    { label: 'Report', render: (r) => <ReportMark {...r} /> },
                    { label: 'What the seller wrote', w: '40%', render: (r, query) => <WrittenReport text={r.written} query={query} fontSize={14} /> },
                  ]} />
              </Box>
              <Box id="mr-call-log" sx={{ scrollMarginTop: 80, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>
                  Phone log{logList === 'outbound' ? ': outgoing' : logList === 'missed' ? ': missed / rejected' : ''} ({num(logList === 'all' ? data.calls.log.total : data.calls.log[logList])})
                </Typography>
                {/* keyed on the loaded report too: a new range or a refresh starts its list again */}
                <CallLog key={`${logList}:${data.range.from}:${data.range.to}:${data.person?.employeeId ?? ''}:${loadedAt?.getTime() ?? 0}`}
                  kind={logList} total={logList === 'all' ? data.calls.log.total : data.calls.log[logList]} first={data.calls.log.rows}
                  from={data.range.from} to={data.range.to} personId={data.person?.employeeId ?? ''}
                  onRow={openCall} />
              </Box>
            </Box>
          </Section>

          {/* ── online leads ── */}
          <Section id="mr-online-leads" title="Online leads" hint={data.counting.onlineLeads}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/leads-registration')}>Leads report</Button>}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
              <Chip color="secondary" label={`${num(data.onlineLeads.total)} leads`} variant={channel ? 'outlined' : 'filled'} aria-pressed={!channel}
                onClick={() => setChannel(null)} sx={{ fontWeight: 800, fontSize: 16, height: 36 }} />
              {data.onlineLeads.byChannel.map((c) => (
                <Chip key={c.key} label={`${c.key}: ${num(c.count)}`} color={channel === c.key ? 'secondary' : 'default'} variant={channel === c.key ? 'filled' : 'outlined'}
                  aria-pressed={channel === c.key} onClick={() => setChannel(channel === c.key ? null : c.key)} sx={{ fontSize: 15, height: 36 }} />
              ))}
            </Stack>
            <OnlineLeads key={`${channel ?? ''}:${data.range.from}:${data.range.to}:${data.person?.employeeId ?? ''}:${loadedAt?.getTime() ?? 0}`}
              channel={channel} total={channel ? data.onlineLeads.byChannel.find((c) => c.key === channel)?.count ?? 0 : data.onlineLeads.total} first={data.onlineLeads.rows}
              from={data.range.from} to={data.range.to} personId={data.person?.employeeId ?? ''} onRow={(l) => nav(`/customers/${l.id}`)} />
          </Section>

          {/* ── marketing ── */}
          <Section id="mr-marketing" title="Marketing" hint={`${data.counting.marketing ?? ''} Company-wide: ads are not split by seller.`}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/reports?section=marketing')}>Marketing Report</Button>}>
            {!data.marketing.hasData && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                No ad figures for these days.{data.marketing.lastDate ? ` The latest synced day is ${formatDate(data.marketing.lastDate)}.` : ''}
              </Alert>
            )}
            <Grid>
              <Fig label="Spend" value={formatMoney(data.marketing.spend)} tone="#ea580c" onClick={data.marketing.ads.length ? () => scrollTo('ads') : undefined} />
              <Fig label="Impressions" value={data.marketing.impressions} onClick={data.marketing.ads.length ? () => scrollTo('ads') : undefined} />
              <Fig label="Clicks" value={data.marketing.clicks} onClick={data.marketing.ads.length ? () => scrollTo('ads') : undefined} />
              <Fig label="Leads from ads" value={data.marketing.leads} onClick={data.marketing.ads.length ? () => scrollTo('ads') : undefined} />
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
              <Box id="mr-ads" sx={{ mt: 2, scrollMarginTop: 80 }}>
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

          {/* ── the rooms ── */}
          <RoomSales sales={data.sales} hint={data.sales.source === 'mango' ? data.counting.sales : data.counting.salesFallback} rangeText={rangeText} list={roomList} onList={setRoomList} />

          {/* ── deals ── */}
          <Section id="mr-deals" title="Deals that moved on the board" hint={data.counting.deals}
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
              search={{ placeholder: 'Search customer, project, room, seller or agency', fields: (r) => [r.customer, r.project, r.room, r.seller, r.closer, r.agency, MOVE_META[r.move].label, r.reason, formatDateTime(r.at)] }}
              cols={[
                { label: 'When', render: (r) => formatDateTime(r.at), w: 150 },
                { label: 'Move', render: (r) => <Chip size="small" color={MOVE_META[r.move].color} label={MOVE_META[r.move].label} /> },
                { label: 'Customer', render: (r) => r.customer },
                { label: 'Project · room', render: (r) => `${r.project} · ${r.room}${r.units > 1 ? ` (${r.units} units)` : ''}` },
                { label: 'Value', align: 'right', render: (r) => `${formatMoneyShort(r.value)}${r.rental ? ' (lease)' : ''}` },
                { label: 'Seller · closer · agency', render: (r) => <DealPeople r={r} /> },
              ]} />
          </Section>

          {/* ── tasks ── */}
          <Section id="mr-tasks" title="Pending tasks" hint={data.counting.tasks}
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/management')}>Management board</Button>}>
            {(() => {
              const who = data.person ? personParam(data.person.employeeId, data.person.name) : '';
              return (
                <Grid>
                  <Fig label="Open" value={data.tasks.open} to={`/management/tasks?filter=open${who}`} />
                  <Fig label="Overdue" value={data.tasks.overdue} tone="#dc2626" to={`/management/tasks?filter=overdue${who}`} />
                  <Fig label="Waiting for information" value={data.tasks.waiting} to={`/management/tasks?filter=waiting${who}`} />
                  <Fig label="Waiting for approval" value={data.tasks.awaiting} to={`/management/tasks?filter=awaiting${who}`} />
                  {/* finished on the asked days (owner, 2026-12-10: "another report, DONE TASK") */}
                  <Fig label="Done in the period" value={data.tasks.done ?? 0} tone="#16a34a" to={`/management/tasks?filter=done${who}`} />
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
                    // each number opens the board on its own filter; the row opens everything open
                    { label: 'Open', align: 'right', render: (t) => <CellNumber n={t.active} label={`open tasks of ${t.name}`} onClick={() => nav(`/management/tasks?filter=open${personParam(t.employeeId, t.name)}`)} /> },
                    { label: 'Due today', align: 'right', render: (t) => <CellNumber n={t.today} label={`tasks of ${t.name} due today`} onClick={() => nav(`/management/tasks?filter=today${personParam(t.employeeId, t.name)}`)} /> },
                    { label: 'Overdue', align: 'right', render: (t) => (
                      <CellNumber n={t.overdue} label={`overdue tasks of ${t.name}`} onClick={() => nav(`/management/tasks?filter=overdue${personParam(t.employeeId, t.name)}`)}>
                        <Box component="span" sx={{ color: t.overdue ? 'error.main' : undefined }}>{num(t.overdue)}</Box>
                      </CellNumber>
                    ) },
                    { label: 'Waiting', align: 'right', render: (t) => <CellNumber n={t.waiting} label={`waiting tasks of ${t.name}`} onClick={() => nav(`/management/tasks?filter=waiting${personParam(t.employeeId, t.name)}`)} /> },
                    { label: 'Done', align: 'right', render: (t) => (
                      <CellNumber n={t.done ?? 0} label={`tasks ${t.name} finished in the period`} onClick={() => nav(`/management/tasks?filter=done${personParam(t.employeeId, t.name)}`)}>
                        <Box component="span" sx={{ color: t.done ? 'success.main' : undefined }}>{num(t.done ?? 0)}</Box>
                      </CellNumber>
                    ) },
                  ]} />
              </Box>
            )}
          </Section>

          {/* ── meetings ── */}
          <Section id="mr-meetings" title="Meetings" hint="Management meetings in the period, with their agenda and action items."
            right={<Button size="small" endIcon={<OpenInNewRoundedIcon />} onClick={() => nav('/management/meetings')}>All meetings</Button>}>
            <RowsTable rows={data.meetings} empty="No meeting in this period." onRow={(m) => nav(`/management/meetings/${m.id}`)}
              search={{ placeholder: 'Search meeting, type, topic or notes', fields: (m) => [m.title, statusLabel(m.type), formatDate(m.date), m.agenda ?? '', m.minutes ?? '', ...(m.topics ?? []).flatMap((t) => [t.text, t.topic, t.byName])] }}
              cols={[
                { label: 'Date', render: (m) => `${formatDate(m.date)}${m.time ? ` ${m.time}` : ''}`, w: 140 },
                { label: 'Meeting', render: (m) => m.title },
                { label: 'Type', render: (m) => statusLabel(m.type) },
                { label: 'People', align: 'right', render: (m) => num(m.attendees) },
                { label: 'Agenda', align: 'right', render: (m) => num(m.agendaItems) },
                // What was written in the meeting, in full (owner, 2026-12-10).
                { label: 'Topics & notes', render: (m) => <MeetingWords m={m} /> },
                { label: 'Actions', align: 'right', render: (m) => num(m.actionItems) },
              ]} />
          </Section>

          {/* ── photo reports ── */}
          <Section id="mr-photos" title="Photo reports" hint={data.counting.photos}>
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
                    <Typography component="div" sx={{ fontSize: 13, color: 'text.secondary' }}>
                      {formatDate(c.date)} · <StaffName name={c.by} userId={c.byId} size={20} inline variant="inherit" /> · {c.recordIds.length} photo{c.recordIds.length === 1 ? '' : 's'}
                    </Typography>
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
                    <Typography component="div" sx={{ fontSize: 13, color: 'text.secondary' }}>
                      {formatDate(p.date)} · {(p.faces?.length ? p.faces : [{ name: p.seller, employeeId: p.employeeId }]).map((f, i) => (
                        <Box component="span" key={`${f.employeeId ?? f.name}-${i}`} sx={{ mr: 0.75 }}><StaffName name={f.name} employeeId={f.employeeId} size={20} inline variant="inherit" /></Box>
                      ))}
                    </Typography>
                    {p.written && <Box sx={{ mt: 0.5 }}><WrittenReport text={p.written} /></Box>}
                  </Paper>
                ))}
              </Box>
            )}
          </Section>

          {/* ── sellers ── */}
          <SellersTable sellers={data.sellers} period={data.targets.period} range={{ from: data.range.from, to: data.range.to }} month={month} asOf={data.range.asOf} today={today}
            hasTeams={data.targets.teams.length > 0}
            onRange={(f, t) => { setCustom(true); setRange(f, t); }} onSet={canSetTargets ? () => setTargetsOpen(true) : undefined} onOpen={setWorkList}
            onNotMade={(s, bucket, label, n) => setSellerList({
              kind: 'plans', title: `${s.name} · ${label}`, figure: num(n), note: `${rangeText} · planned and not made`,
              rows: (bucket === 'call' ? data.calls.notDoneRows : data.agencyVisits.notDoneRows).filter((r) => r.people.includes(s.employeeId)).sort(byNewest),
            })}
            onPerson={(id) => setParams({ mrPerson: id })}
            onLog={(s) => setSellerList({ kind: 'log', title: `${s.name} · Phone log`, figure: num(s.callLog), note: rangeText, employeeId: s.employeeId, total: s.callLog })}
            onLeads={(s) => setSellerList({ kind: 'leads', title: `${s.name} · Online leads`, figure: num(s.onlineLeads), note: rangeText, employeeId: s.employeeId, total: s.onlineLeads })}
            onTasks={(s, filter) => nav(`/management/tasks?filter=${filter}${personParam(s.employeeId, s.name)}`)}
            onHistory={(s) => setTargetHistory({ employeeId: s.employeeId, name: s.name })}
            onRemove={canSetTargets ? (s) => void removeFromTargets(s, data.targets.period) : undefined} removing={removing} />
        </>
      )}

      {sellerList && data && (
        <Dialog open onClose={() => setSellerList(null)} maxWidth="lg" fullWidth>
          <DialogTitle component="div" sx={{ pr: 7 }}>
            <Typography component="h2" sx={{ fontWeight: 800, fontSize: 20 }}>
              {sellerList.title}<Box component="span" sx={{ color: 'primary.main', ml: 1 }}>{sellerList.figure}</Box>
            </Typography>
            <Typography variant="body2" color="text.secondary">{sellerList.note}</Typography>
            <Tooltip title="Close"><IconButton onClick={() => setSellerList(null)} aria-label="Close" sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton></Tooltip>
          </DialogTitle>
          <DialogContent dividers>
            {sellerList.kind === 'plans' && <ActivityPlanTable rows={sellerList.rows} showSeller={sellerList.bySeller} onOpen={openPlan} />}
            {sellerList.kind === 'log' && (
              <CallLog kind={sellerList.log ?? 'all'} total={sellerList.total} first={null} from={data.range.from} to={data.range.to} personId={sellerList.employeeId} onRow={openCall} />
            )}
            {sellerList.kind === 'calls' && (
              <Stack spacing={2.5}>
                <Box>
                  <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>Reported by a seller, not in the phone log ({num(sellerList.rows.length)})</Typography>
                  <ActivityPlanTable rows={sellerList.rows} showSeller onOpen={openPlan} />
                </Box>
                <Box>
                  <Typography sx={{ fontWeight: 800, fontSize: 17, mb: 1 }}>The phone log ({num(sellerList.logged)})</Typography>
                  <CallLog kind="all" total={sellerList.logged} first={null} from={data.range.from} to={data.range.to} personId={sellerList.employeeId} onRow={openCall} />
                </Box>
              </Stack>
            )}
            {sellerList.kind === 'hold' && (
              <RowsTable rows={sellerList.rows} empty="No deal was on hold on these days." max={Infinity} onRow={(r) => nav(`/deals?open=${r.bookingId}`)}
                search={{ placeholder: 'Search customer, project, room, seller or agency', fields: (r) => [r.customer, r.project, r.room, r.seller, r.closer, r.agency] }}
                cols={[
                  { label: 'On hold', w: 190, render: (r) => (
                    <>
                      {`${formatDateTime(r.since)} – ${r.until ? formatDateTime(r.until) : 'still'}`}
                      <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                        {r.side === 'unsorted' ? 'Holding / Reservation, side not chosen' : 'Holding'}{r.how === 'stage date' ? ' · from the stage date' : ''}{r.expires ? ` · expires ${formatDate(r.expires)}` : ''}
                      </Typography>
                    </>
                  ) },
                  { label: 'Customer', render: (r) => r.customer },
                  { label: 'Project · room', render: (r) => `${r.project} · ${r.room}${r.units > 1 ? ` (${r.units} units)` : ''}` },
                  { label: 'Value', align: 'right', render: (r) => `${formatMoneyShort(r.value)}${r.rental ? ' (lease)' : ''}` },
                  { label: 'Seller · closer · agency', render: (r) => <DealPeople r={r} /> },
                ]} />
            )}
            {sellerList.kind === 'leads' && (
              <OnlineLeads channel={null} total={sellerList.total} first={null} from={data.range.from} to={data.range.to} personId={sellerList.employeeId} onRow={(l) => nav(`/customers/${l.id}`)} />
            )}
          </DialogContent>
        </Dialog>
      )}
      {workList && <WorkListDialog open={workList} path="/manager-report/work" onClose={() => setWorkList(null)} />}
      {visitModal && (
        <PicVisitModal pic={visitModal.pic} purpose={visitModal.purpose} period={from === to ? from : `${from} – ${to}`}
          visits={visitModal.visits} onClose={() => setVisitModal(null)} />
      )}
      {canSetTargets && (
        <SellerTargetsDialog open={targetsOpen} period={data?.targets.period ?? to.slice(0, 7)} onClose={() => setTargetsOpen(false)}
          onSaved={() => setReload((n) => n + 1)} />
      )}
      {targetHistory && (
        <TargetHistoryDialog employeeId={targetHistory.employeeId} name={targetHistory.name} until={data?.targets.period}
          onClose={() => setTargetHistory(null)} />
      )}
    </Box>
  );
}
