import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePageState } from '../../hooks/usePageState';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, Link, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import TipsAndUpdatesRoundedIcon from '@mui/icons-material/TipsAndUpdatesRounded';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as RTooltip, XAxis, YAxis } from 'recharts';
import { api, errMsg } from '../../api/client';
import LoadError from '../LoadError';
import IncompleteNotice from '../IncompleteNotice';
import StaffName, { StaffNames, type StaffRef } from '../StaffName';
import { WorkListDialog, type WorkFilter, type WorkListOpen } from '../WorkList';
import { CardSkeleton } from '../Skeletons';
import { BigTile, CellNumber, Empty, Fig, Grid, RowsTable, Section, num } from '../reportBlocks';
import { motionProps } from '../ui/chartMotion';
import { formatDate, formatMoney, formatMoneyShort } from '../../utils/format';
import NameTick from '../NameTick';

/**
 * The Manager Report's "Agency sales team" tab (owner, 2026-12-09, B15): every seller of the agency
 * team - agencies, visits, calls, customers brought with and without an appointment, customers who came
 * more than once, appointments, rooms sold and the deals that did not close and why - in total, per
 * seller, per agency and by day, week or month, with graphs. The Summary report of the Online Pipeline,
 * made for this team. Every figure is counted by a rule the app already has
 * (api/src/manager-report/agency-team.rules.ts); the words under each section say which.
 *
 * A number of the work opens the Manager Report's own list of work (the records it counted); a number
 * of customers, appointments or deals opens the records the report carried.
 */

type Group = 'day' | 'week' | 'month';
type ApptKind = 'viewing' | 'sales' | 'other';
type ApptState = 'held' | 'open' | 'no_show' | 'cancelled';
type Face = { employeeId: string; name: string };
type Work = {
  visitAgency: number; agencyVisitsUs: number; calls: number; texts: number; callOrText: number; sold: number; soldValue: number;
  reportable: number; reportsMissing: number; agencies: number;
};
type Customers = { visits: number; customers: number; viewings: number; repeat: number; brought: { customers: number; withAppointment: number; withoutAppointment: number } };
type Appts = { booked: number; held: number; noShow: number; cancelled: number; viewings: number };
type ApptFigures = { booked: number; held: number; open: number; noShow: number; cancelled: number };
type Seller = {
  employeeId: string; name: string; code: string | null; position: string | null; team: string | null; photoUrl: string | null;
  agenciesAssigned: number; work: Work; registered: number; customers: Customers; appointments: Appts; notClosed: number;
};
type Arrival = {
  id: string; source: 'office_visit' | 'appointment'; recordId: string; day: string; customer: string; name: string | null; leadId: string | null;
  agencyId: string | null; agency: string | null; people: string[]; faces: Face[]; brought: boolean; withAppointment: boolean; viewing: boolean; repeat: boolean;
};
type ApptRow = {
  id: string; apptNo: string | null; day: string; customer: string | null; leadId: string | null; kind: ApptKind; state: ApptState; reason: string | null;
  agencyId: string | null; agency: string | null; people: string[]; faces: Face[];
};
type DealRow = {
  id: string; bookingNo: string | null; day: string; stage: 'missed' | 'cancelled'; customer: string; leadId: string | null; project: string; unit: string | null;
  agencyId: string | null; agency: string | null; people: string[]; faces: Face[]; reason: string; given: boolean; objection: string | null;
};
type Registered = { id: string; name: string; at: string; agencyId: string | null; agency: string | null; people: string[]; faces: Face[] };
type AgencyRow = {
  agencyId: string; code: string | null; name: string; registered: number; brought: number; withAppointment: number; withoutAppointment: number; repeat: number;
  visitAgency: number; agencyVisitsUs: number; calls: number; texts: number; sold: number; soldValue: number; notClosed: number; people: string[]; faces: Face[];
};
type RepeatRow = {
  customer: string; name: string | null; leadId: string | null; inPeriod: number; before: number; viewings: number; first: string; last: string;
  agencies: string[]; faces: Face[]; arrivals: string[];
};
type Count = { name: string; count: number };

export type AgencyTeam = {
  from: string; to: string; days: number; group: Group; buckets: string[]; today: string;
  person: { employeeId: string; name: string } | null;
  incomplete: boolean; missing: string[];
  basis: Record<'team' | 'work' | 'customers' | 'brought' | 'repeat' | 'agencies' | 'appointments' | 'notClosed' | 'sold', string>;
  sources: { mango: { connected: boolean; syncedAt: string | null } };
  sellers: Seller[];
  totals: { sellers: number; agenciesAssigned: number; work: Work; registered: number; customers: Customers; appointments: Appts; notClosed: number };
  rest: { work: Work; customers: Customers } | null;
  byBucket: {
    bucket: string; visitAgency: number; agencyVisitsUs: number; calls: number; texts: number; customers: number;
    broughtWithAppointment: number; broughtWithoutAppointment: number; sold: number; soldValue: number;
  }[];
  appointments: Record<ApptKind, ApptFigures> & { due: number; noShow: number; byBucket: { bucket: string; viewing: number; sales: number; other: number; held: number }[] };
  agencies: AgencyRow[];
  agencyCount: number;
  repeat: { customers: number; repeat: number; viewings: number; rows: RepeatRow[] };
  notClosed: { deals: number; missed: number; cancelled: number; noReason: number; reasons: Count[]; objections: Count[] };
  projects: { sold: Count[]; interest: Count[] };
  suggestions: { key: string; text: string; figure: string }[];
  lists: { cap: number; arrivals: Arrival[]; appointments: ApptRow[]; notClosed: DealRow[]; registered: Registered[] };
};

/** The records a number of customers, appointments or deals opens: one of the report's lists, narrowed. */
type Ask =
  | { kind: 'arrivals'; title: string; keep: (r: Arrival) => boolean }
  | { kind: 'appointments'; title: string; keep: (r: ApptRow) => boolean }
  | { kind: 'deals'; title: string; keep: (r: DealRow) => boolean }
  | { kind: 'registered'; title: string; keep: (r: Registered) => boolean };

const COLOUR = {
  visit: '#7c3aed', visitedUs: '#2563eb', call: '#0891b2', text: '#94a3b8', customers: '#0f766e', withAppt: '#16a34a', withoutAppt: '#f59e0b',
  sold: '#15803d', notClosed: '#dc2626', viewing: '#7c3aed', sales: '#2563eb', other: '#94a3b8',
};
const KIND_LABEL: Record<ApptKind, string> = { viewing: 'Viewing', sales: 'Sales appointment', other: 'Other appointment' };
const STATE_LABEL: Record<ApptState, string> = { held: 'Held', open: 'Booked', no_show: 'No-show', cancelled: 'Cancelled' };
const STAGE_LABEL = { missed: 'Missed', cancelled: 'Cancelled' } as const;

const day = (d: string) => formatDate(`${d}T00:00:00Z`, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** A bar's name: "10 Dec", "Week of 7 Dec", "Dec 2026". */
function bucketLabel(b: string, group: Group): string {
  if (group === 'month') return formatDate(`${b}-01T00:00:00Z`, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const d = formatDate(`${b}T00:00:00Z`, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return group === 'week' ? `Week of ${d}` : d;
}
const has = (people: readonly string[], id: string | null) => !id || people.includes(id);

function HBars({ rows, colour, unit, shorten = false }: { rows: Count[]; colour: string; unit: string; /** a list of agencies */ shorten?: boolean }) {
  if (!rows.length) return <Empty>Nothing recorded in this period.</Empty>;
  const top = rows.slice(0, 10);
  return (
    <Box sx={{ height: Math.max(120, top.length * 30 + 20) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={top} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }}>
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
          {/* every name keeps to its own row or column: lines that fit, the rest cut with "…", the full name on hover (owner, 2026-12-30) */}
          <YAxis type="category" dataKey="name" width={170} interval={0} tick={(t) => <NameTick {...t} fontSize={11} shorten={shorten} />} />
          <RTooltip formatter={(v) => [`${num(Number(v))} ${unit}`, '']} />
          <Bar {...motionProps(0)} dataKey="count" fill={colour} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </Box>
  );
}

function Basis({ children }: { children: ReactNode }) {
  return <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, fontSize: 13 }}>{children}</Typography>;
}

function RecordList({ ask, lists, onClose }: { ask: Ask; lists: AgencyTeam['lists']; onClose: () => void }) {
  const open = (to: string, label: ReactNode) => <Link component={RouterLink} to={to} target="_blank" underline="hover">{label}</Link>;
  const customer = (leadId: string | null, name: string | null) => (leadId ? open(`/customers/${leadId}`, name || 'Customer') : name || '—');
  const agency = (id: string | null, name: string | null) => (id ? open(`/agencies/${id}`, name || 'Agency') : name || '—');
  const faces = (f: Face[]) => <StaffNames people={f} size={22} />;
  let head: string[] = [];
  let rows: ReactNode[][] = [];
  let all = 0;
  if (ask.kind === 'arrivals') {
    const r = lists.arrivals.filter(ask.keep);
    all = lists.arrivals.length;
    head = ['Date', 'Record', 'Customer', 'Agency', 'How they came', 'Came more than once', 'Seller'];
    rows = r.map((a) => [
      day(a.day),
      a.source === 'office_visit' ? open(`/office-visits?open=${a.recordId}`, 'Office visit') : open(`/appointments?appointment=${a.recordId}`, 'Appointment'),
      customer(a.leadId, a.name), agency(a.agencyId, a.agency),
      `${a.brought ? 'Brought by the agency' : 'Not brought by an agency'} · ${a.withAppointment ? 'with an appointment' : 'without an appointment'}${a.viewing ? ' · viewing' : ''}`,
      a.repeat ? 'Yes' : '', faces(a.faces),
    ]);
  } else if (ask.kind === 'appointments') {
    const r = lists.appointments.filter(ask.keep);
    all = lists.appointments.length;
    head = ['Date', 'Appointment', 'Customer', 'Agency', 'Kind', 'Status', 'Seller', 'Cancel reason'];
    rows = r.map((a) => [
      day(a.day), open(`/appointments?appointment=${a.id}`, a.apptNo || 'Appointment'), customer(a.leadId, a.customer), agency(a.agencyId, a.agency),
      KIND_LABEL[a.kind], STATE_LABEL[a.state], faces(a.faces), a.reason ?? '',
    ]);
  } else if (ask.kind === 'deals') {
    const r = lists.notClosed.filter(ask.keep);
    all = lists.notClosed.length;
    head = ['Moved on', 'Deal', 'Customer', 'Project', 'Agency', 'Now', 'Seller', 'Why'];
    rows = r.map((d) => [
      day(d.day), open(`/deals?open=${d.id}`, d.bookingNo || 'Deal'), customer(d.leadId, d.customer), d.unit ? `${d.project} · ${d.unit}` : d.project,
      agency(d.agencyId, d.agency), STAGE_LABEL[d.stage], faces(d.faces), d.given ? d.reason : <Typography component="span" color="error.main" variant="body2">{d.reason}</Typography>,
    ]);
  } else {
    const r = lists.registered.filter(ask.keep);
    all = lists.registered.length;
    head = ['Registered', 'Customer', 'Agency', 'Seller'];
    rows = r.map((l) => [formatDate(l.at), open(`/customers/${l.id}`, l.name), agency(l.agencyId, l.agency), faces(l.faces)]);
  }
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ pr: 6 }}>
        {ask.title} <Typography component="span" color="text.secondary">({num(rows.length)})</Typography>
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {all >= lists.cap && <Alert severity="info" sx={{ mb: 1 }}>The report carries the newest {num(lists.cap)} records of this kind. Choose a shorter period or one seller to see them all.</Alert>}
        {!rows.length ? <Typography color="text.secondary">Nothing here.</Typography> : (
          <Table size="small" stickyHeader>
            <TableHead><TableRow>{head.map((h) => <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.map((r, i) => <TableRow key={i} hover>{r.map((c, j) => <TableCell key={j} sx={{ verticalAlign: 'top' }}>{c}</TableCell>)}</TableRow>)}</TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}

type SellerLine = Seller & { line: 'seller' | 'total' | 'rest' };

export default function AgencyTeamReport({ from, to, employeeId, reload, onPerson }: {
  from: string; to: string; employeeId: string; reload: number; onPerson?: (employeeId: string) => void;
}) {
  const nav = useNavigate();
  const [group, setGroup] = useState<Group | ''>('');
  const [data, setData] = useState<AgencyTeam | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  // the list behind a number is a step of the history (owner, 2026-12-26): Back closes it, Back from a record opened out of it reopens it
  const [workList, setWorkList] = usePageState<WorkListOpen | null>('teamReport.list', null, { step: true });
  const [ask, setAsk] = useState<Ask | null>(null);

  useEffect(() => {
    if (from > to) return; // a typed URL can put To before From: wait for a real range
    let alive = true;
    setLoading(true); setError('');
    api.get<AgencyTeam>('/manager-report/agency-team', { params: { from, to, ...(group ? { group } : {}), ...(employeeId ? { employeeId } : {}) } })
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(errMsg(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to, group, employeeId, reload, again]);

  /** The records behind a number of the work: the Manager Report's list of work, narrowed as the number was. */
  const work = (title: string, kind: string, over: Partial<WorkFilter> = {}, hint?: string) => () => {
    if (!data) return;
    setWorkList({ title, hint, filter: { from: data.from, to: data.to, kind, ...(over.employeeId ? {} : { team: 'agency' }), ...over } });
  };
  const show = (a: Ask) => () => setAsk(a);

  const lines = useMemo<SellerLine[]>(() => {
    if (!data) return [];
    const blank = { code: null, position: null, team: null, photoUrl: null };
    const out: SellerLine[] = data.sellers.map((s) => ({ ...s, line: 'seller' as const }));
    if (!data.person && data.sellers.length > 1) {
      out.push({ ...blank, employeeId: '', name: 'Team total', line: 'total', ...data.totals, agenciesAssigned: data.totals.agenciesAssigned });
    }
    const r = data.rest;
    if (r && (r.work.visitAgency + r.work.agencyVisitsUs + r.work.calls + r.work.texts + r.work.callOrText + r.work.sold + r.customers.visits) > 0) {
      out.push({
        ...blank, employeeId: '', name: 'Not on the team', line: 'rest', agenciesAssigned: 0, work: r.work, registered: 0, customers: r.customers,
        appointments: { booked: 0, held: 0, noShow: 0, cancelled: 0, viewings: 0 }, notClosed: 0,
      });
    }
    return out;
  }, [data]);

  if (error) return <LoadError what="the Agency sales team report" error={error} onRetry={() => setAgain((n) => n + 1)} />;
  if (!data) return loading ? <CardSkeleton /> : null;

  const t = data.totals;
  const g = data.group;
  const label = (b: string) => bucketLabel(b, g);
  const range = data.from === data.to ? day(data.from) : `${day(data.from)} – ${day(data.to)}`;
  const who = data.person ? ` · ${data.person.name}` : '';
  const sold = data.sources.mango.connected ? 'Mango' : 'the deal board';
  const sellerChart = data.sellers.map((s) => ({
    name: s.name, visits: s.work.visitAgency, visitedUs: s.work.agencyVisitsUs, calls: s.work.calls, brought: s.customers.brought.customers, sold: s.work.sold,
  }));
  const apptTotal = (k: keyof ApptFigures) => data.appointments.viewing[k] + data.appointments.sales[k] + data.appointments.other[k];

  // a seller's row opens that seller's records; the team total, the team's; the rest has no list of its own
  const lineCell = (r: SellerLine, n: number, what: string, open: () => void) => (r.line === 'rest' ? num(n) : <CellNumber n={n} label={`${r.name}: ${what}`} onClick={open} />);
  const lineWork = (r: SellerLine, kind: string, what: string) => work(`${what} · ${r.line === 'total' ? 'Agency sales team' : r.name}`, kind, r.line === 'seller' ? { employeeId: r.employeeId } : {});
  const lineAsk = (r: SellerLine) => (r.line === 'seller' ? r.employeeId : null);
  const sellerCols: { label: string; render: (r: SellerLine) => ReactNode; align?: 'left' | 'right' | 'center'; w?: number | string }[] = [
    {
      label: 'Seller',
      render: (r) => (r.line === 'seller' ? (
        <Box onClick={onPerson ? (e) => { e.stopPropagation(); onPerson(r.employeeId); } : undefined} sx={onPerson ? { cursor: 'pointer' } : undefined}>
          <StaffName name={r.name} employeeId={r.employeeId} photoUrl={r.photoUrl} sub={r.team} size={28} bold />
        </Box>
      ) : <Typography sx={{ fontWeight: 800 }}>{r.name}</Typography>),
    },
    { label: 'Agencies assigned · worked with', align: 'right', render: (r) => (r.line === 'rest' ? `— · ${num(r.work.agencies)}` : `${num(r.agenciesAssigned)} · ${num(r.work.agencies)}`) },
    { label: 'We visited', align: 'right', render: (r) => lineCell(r, r.work.visitAgency, 'agency visits', lineWork(r, 'visit_agency', 'We visited agencies')) },
    { label: 'Visited us', align: 'right', render: (r) => lineCell(r, r.work.agencyVisitsUs, 'agencies that visited us', lineWork(r, 'agency_visits_us', 'Agencies visited us')) },
    { label: 'Calls', align: 'right', render: (r) => lineCell(r, r.work.calls, 'calls to agencies', lineWork(r, 'call_agency', 'Calls to agencies')) },
    { label: 'Texts', align: 'right', render: (r) => lineCell(r, r.work.texts + r.work.callOrText, 'texts to agencies', lineWork(r, 'text_agency,call_or_text', 'Texts to agencies')) },
    {
      label: 'Reports missing', align: 'right',
      render: (r) => (r.line === 'rest' || !r.work.reportsMissing ? num(r.work.reportsMissing) : (
        <CellNumber n={r.work.reportsMissing} label={`${r.name}: reports missing`}
          onClick={() => setWorkList({ title: `Without a report · ${r.line === 'total' ? 'Agency sales team' : r.name}`, filter: { from: data.from, to: data.to, report: 'missing', ...(r.line === 'seller' ? { employeeId: r.employeeId } : { team: 'agency' }) } })}>
          <Box component="span" sx={{ color: 'error.main' }}>{num(r.work.reportsMissing)}</Box>
        </CellNumber>
      )),
    },
    { label: 'Customers came', align: 'right', render: (r) => lineCell(r, r.customers.customers, 'customers who came', show({ kind: 'arrivals', title: `Customers who came · ${r.name}`, keep: (a) => has(a.people, lineAsk(r)) })) },
    {
      label: 'Brought with an appointment', align: 'right',
      render: (r) => lineCell(r, r.customers.brought.withAppointment, 'customers brought with an appointment',
        show({ kind: 'arrivals', title: `Brought by an agency, with an appointment · ${r.name}`, keep: (a) => a.brought && a.withAppointment && has(a.people, lineAsk(r)) })),
    },
    {
      label: 'Brought without an appointment', align: 'right',
      render: (r) => lineCell(r, r.customers.brought.withoutAppointment, 'customers brought without an appointment',
        show({ kind: 'arrivals', title: `Brought by an agency, without an appointment · ${r.name}`, keep: (a) => a.brought && !a.withAppointment && has(a.people, lineAsk(r)) })),
    },
    { label: 'Came more than once', align: 'right', render: (r) => lineCell(r, r.customers.repeat, 'customers who came more than once', show({ kind: 'arrivals', title: `Came more than once · ${r.name}`, keep: (a) => a.repeat && has(a.people, lineAsk(r)) })) },
    {
      label: 'Appointments held · booked', align: 'right',
      render: (r) => (r.line === 'rest' ? '—' : (
        <CellNumber n={r.appointments.booked + r.appointments.cancelled} label={`${r.name}: appointments`}
          onClick={show({ kind: 'appointments', title: `Appointments · ${r.name}`, keep: (a) => has(a.people, lineAsk(r)) })}>
          {`${num(r.appointments.held)} · ${num(r.appointments.booked)}`}
        </CellNumber>
      )),
    },
    {
      label: 'Sold', align: 'right',
      render: (r) => (
        <Box>
          {lineCell(r, r.work.sold, 'rooms sold', lineWork(r, 'sold', 'Rooms sold'))}
          {r.work.soldValue > 0 && <Typography variant="caption" color="text.secondary" component="div">{formatMoneyShort(r.work.soldValue)}</Typography>}
        </Box>
      ),
    },
    { label: 'Not closed', align: 'right', render: (r) => (r.line === 'rest' ? '—' : lineCell(r, r.notClosed, 'deals not closed', show({ kind: 'deals', title: `Deals not closed · ${r.name}`, keep: (d) => has(d.people, lineAsk(r)) }))) },
  ];

  const agencyCols: { label: string; render: (a: AgencyRow) => ReactNode; align?: 'left' | 'right' | 'center' }[] = [
    {
      label: 'Agency',
      render: (a) => (
        <Link component={RouterLink} to={`/agencies/${a.agencyId}`} underline="hover" onClick={(e) => e.stopPropagation()} sx={{ fontWeight: 700 }}>
          {a.name}{a.code ? ` (${a.code})` : ''}
        </Link>
      ),
    },
    { label: 'New customers registered', align: 'right', render: (a) => <CellNumber n={a.registered} label={`${a.name}: customers registered`} onClick={show({ kind: 'registered', title: `Customers registered · ${a.name}`, keep: (l) => l.agencyId === a.agencyId })} /> },
    { label: 'Customers brought', align: 'right', render: (a) => <CellNumber n={a.brought} label={`${a.name}: customers brought`} onClick={show({ kind: 'arrivals', title: `Customers brought · ${a.name}`, keep: (r) => r.brought && r.agencyId === a.agencyId })} /> },
    { label: 'With an appointment', align: 'right', render: (a) => <CellNumber n={a.withAppointment} label={`${a.name}: with an appointment`} onClick={show({ kind: 'arrivals', title: `Brought with an appointment · ${a.name}`, keep: (r) => r.brought && r.withAppointment && r.agencyId === a.agencyId })} /> },
    { label: 'Without an appointment', align: 'right', render: (a) => <CellNumber n={a.withoutAppointment} label={`${a.name}: without an appointment`} onClick={show({ kind: 'arrivals', title: `Brought without an appointment · ${a.name}`, keep: (r) => r.brought && !r.withAppointment && r.agencyId === a.agencyId })} /> },
    { label: 'Came more than once', align: 'right', render: (a) => <CellNumber n={a.repeat} label={`${a.name}: came more than once`} onClick={show({ kind: 'arrivals', title: `Came more than once · ${a.name}`, keep: (r) => r.brought && r.repeat && r.agencyId === a.agencyId })} /> },
    { label: 'We visited', align: 'right', render: (a) => <CellNumber n={a.visitAgency} label={`${a.name}: our visits`} onClick={work(`We visited · ${a.name}`, 'visit_agency', { agencyId: a.agencyId })} /> },
    { label: 'Visited us', align: 'right', render: (a) => <CellNumber n={a.agencyVisitsUs} label={`${a.name}: visited us`} onClick={work(`Visited us · ${a.name}`, 'agency_visits_us', { agencyId: a.agencyId })} /> },
    { label: 'Calls', align: 'right', render: (a) => <CellNumber n={a.calls} label={`${a.name}: calls`} onClick={work(`Calls · ${a.name}`, 'call_agency', { agencyId: a.agencyId })} /> },
    { label: 'Texts', align: 'right', render: (a) => <CellNumber n={a.texts} label={`${a.name}: texts`} onClick={work(`Texts · ${a.name}`, 'text_agency,call_or_text', { agencyId: a.agencyId })} /> },
    { label: 'Sold', align: 'right', render: (a) => <CellNumber n={a.sold} label={`${a.name}: rooms sold`} onClick={work(`Rooms sold · ${a.name}`, 'sold', { agencyId: a.agencyId })} /> },
    { label: 'Not closed', align: 'right', render: (a) => <CellNumber n={a.notClosed} label={`${a.name}: deals not closed`} onClick={show({ kind: 'deals', title: `Deals not closed · ${a.name}`, keep: (d) => d.agencyId === a.agencyId })} /> },
    { label: 'Sellers', render: (a) => <StaffNames people={a.faces as StaffRef[]} size={22} dense /> },
  ];

  return (
    <Box>
      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {data.incomplete && <IncompleteNotice missing={data.missing} onReload={() => setAgain((n) => n + 1)} />}

      {/* ── the team at a glance ── */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 2.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(3, 1fr)', lg: 'repeat(4, 1fr)' } }}>
        <BigTile label="Agencies worked with" value={num(t.work.agencies)} color="#4f46e5" onClick={() => document.getElementById('mr-at-agencies')?.scrollIntoView({ behavior: 'smooth' })}
          sub={`${num(t.agenciesAssigned)} assigned to ${data.person ? data.person.name : `${num(t.sellers)} sellers`}`} />
        <BigTile label="We visited agencies" value={num(t.work.visitAgency)} color={COLOUR.visit} onClick={work('We visited agencies', 'visit_agency')}
          sub={`${num(t.work.agencyVisitsUs)} times an agency visited us`} />
        <BigTile label="Calls to agencies" value={num(t.work.calls)} color={COLOUR.call} onClick={work('Calls to agencies', 'call_agency')}
          sub={`${num(t.work.texts + t.work.callOrText)} texts`} />
        <BigTile label="Customers who came" value={num(t.customers.customers)} color={COLOUR.customers}
          onClick={show({ kind: 'arrivals', title: 'Customers who came', keep: () => true })}
          sub={`${num(t.customers.visits)} visits · ${num(t.customers.repeat)} came more than once`} />
        <BigTile label="Brought by agencies" value={num(t.customers.brought.customers)} color={COLOUR.withAppt}
          onClick={show({ kind: 'arrivals', title: 'Customers brought by an agency', keep: (a) => a.brought })}
          sub={`${num(t.customers.brought.withAppointment)} with an appointment · ${num(t.customers.brought.withoutAppointment)} without`} />
        <BigTile label="Appointments held" value={num(apptTotal('held'))} color={COLOUR.sales}
          onClick={show({ kind: 'appointments', title: 'Appointments', keep: () => true })}
          sub={`${num(apptTotal('booked'))} booked · ${num(data.appointments.noShow)} no-shows`} />
        <BigTile label="Units sold" value={num(t.work.sold)} color={COLOUR.sold} onClick={work('Rooms sold', 'sold')}
          sub={`${formatMoneyShort(t.work.soldValue)} · ${sold}`} />
        <BigTile label="Deals not closed" value={num(data.notClosed.deals)} color={COLOUR.notClosed}
          onClick={show({ kind: 'deals', title: 'Deals not closed', keep: () => true })}
          sub={`${num(data.notClosed.missed)} missed · ${num(data.notClosed.cancelled)} cancelled`} />
      </Box>

      {/* ── over time ── */}
      <Section id="mr-at-time" title="Activity over time" hint={`${range}${who} · a bar a ${g}`}
        right={(
          <ToggleButtonGroup size="small" exclusive value={g} onChange={(_, v: Group | null) => v && setGroup(v)} aria-label="One bar for each">
            <ToggleButton value="day">Day</ToggleButton>
            <ToggleButton value="week">Week</ToggleButton>
            <ToggleButton value="month">Month</ToggleButton>
          </ToggleButtonGroup>
        )}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Visits, calls and texts</Typography>
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                  <RTooltip labelFormatter={(b) => label(String(b))} />
                  <Legend />
                  <Bar {...motionProps(0)} dataKey="visitAgency" name="We visited" stackId="w" fill={COLOUR.visit} />
                  <Bar {...motionProps(1)} dataKey="agencyVisitsUs" name="Visited us" stackId="w" fill={COLOUR.visitedUs} />
                  <Bar {...motionProps(2)} dataKey="calls" name="Calls" stackId="w" fill={COLOUR.call} />
                  <Bar {...motionProps(3)} dataKey="texts" name="Texts" stackId="w" fill={COLOUR.text} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Customers and rooms sold</Typography>
            <Box sx={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                  <RTooltip labelFormatter={(b) => label(String(b))} />
                  <Legend />
                  <Bar {...motionProps(0)} dataKey="customers" name="Customers who came" fill={COLOUR.customers} />
                  <Bar {...motionProps(1)} dataKey="broughtWithAppointment" name="Brought, with an appointment" stackId="b" fill={COLOUR.withAppt} />
                  <Bar {...motionProps(2)} dataKey="broughtWithoutAppointment" name="Brought, without an appointment" stackId="b" fill={COLOUR.withoutAppt} />
                  <Bar {...motionProps(3)} dataKey="sold" name="Units sold" fill={COLOUR.sold} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          </Box>
        </Box>
        <Basis>{data.basis.work} {data.basis.sold}</Basis>
      </Section>

      {/* ── each seller ── */}
      <Section id="mr-at-sellers" title="Each seller" hint={`${range} · ${num(t.sellers)} ${t.sellers === 1 ? 'seller' : 'sellers'}. A number opens what it counts.`}>
        {!data.sellers.length ? <Empty>Nobody is on the agency sales team this month. Put the sellers on the list with Set targets.</Empty> : (
          <>
            {data.sellers.length > 1 && (
              <Box sx={{ height: Math.max(220, data.sellers.length * 26 + 80), mb: 2 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={sellerChart} layout="vertical" margin={{ top: 4, right: 24, bottom: 4, left: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" width={130} interval={0} tick={(t) => <NameTick {...t} fontSize={12} />} />
                    <RTooltip />
                    <Legend />
                    <Bar {...motionProps(0)} dataKey="visits" name="We visited" fill={COLOUR.visit} />
                    <Bar {...motionProps(1)} dataKey="visitedUs" name="Visited us" fill={COLOUR.visitedUs} />
                    <Bar {...motionProps(2)} dataKey="calls" name="Calls" fill={COLOUR.call} />
                    <Bar {...motionProps(3)} dataKey="brought" name="Customers brought" fill={COLOUR.withAppt} />
                    <Bar {...motionProps(4)} dataKey="sold" name="Units sold" fill={COLOUR.sold} />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            )}
            <RowsTable rows={lines.map((r) => ({ ...r, id: r.line === 'seller' ? r.employeeId : r.line }))} cols={sellerCols} max={100} empty="No sellers."
              search={{ placeholder: 'Search a seller or a team', fields: (r) => [r.name, r.team, r.code] }} />
          </>
        )}
        <Basis>{data.basis.team} {data.basis.customers}</Basis>
      </Section>

      {/* ── agencies ── */}
      <Section id="mr-at-agencies" title="Customers per agency"
        hint={`${num(data.agencyCount)} agencies named by the team's work, customers or deals · ${num(t.registered)} new customers registered by agencies`}>
        <Typography sx={{ fontWeight: 700, mb: 0.5 }}>The agencies that brought the most customers</Typography>
        <HBars rows={data.agencies.filter((a) => a.brought > 0).map((a) => ({ name: a.name, count: a.brought }))} colour={COLOUR.withAppt} unit="customers" shorten />
        <Box sx={{ mt: 2 }}>
          <RowsTable rows={data.agencies.map((a) => ({ ...a, id: a.agencyId }))} cols={agencyCols} max={30} total={data.agencyCount} empty="No agency in this period."
            onRow={(a) => nav(`/agencies/${a.agencyId}`)}
            search={{ placeholder: 'Search an agency or a seller', fields: (a) => [a.name, a.code, ...a.faces.map((f) => f.name)] }} />
        </Box>
        <Basis>{data.basis.agencies} {data.basis.brought}</Basis>
      </Section>

      {/* ── came more than once ── */}
      <Section id="mr-at-repeat" title="Customers who came more than once" hint={`${range}${who}`}>
        <Grid>
          <Fig label="Customers who came" value={data.repeat.customers} onClick={show({ kind: 'arrivals', title: 'Customers who came', keep: () => true })} />
          <Fig label="Came more than once" value={data.repeat.repeat} tone={COLOUR.customers} onClick={show({ kind: 'arrivals', title: 'Came more than once', keep: (a) => a.repeat })} />
          <Fig label="Came to a viewing" value={data.repeat.viewings} onClick={show({ kind: 'arrivals', title: 'Came to a viewing', keep: (a) => a.viewing })} />
        </Grid>
        <Box sx={{ mt: 2 }}>
          <RowsTable rows={data.repeat.rows.map((r) => ({ ...r, id: r.customer }))} max={20} empty="Nobody came more than once in this period."
            onRow={(r) => (r.leadId ? nav(`/customers/${r.leadId}`) : setAsk({ kind: 'arrivals', title: r.name || 'Customer', keep: (a) => r.arrivals.includes(a.id) }))}
            search={{ placeholder: 'Search a customer, an agency or a seller', fields: (r) => [r.name, ...r.agencies, ...r.faces.map((f) => f.name)] }}
            cols={[
              { label: 'Customer', render: (r) => <Typography sx={{ fontWeight: 700 }}>{r.name || 'Name not recorded'}</Typography> },
              { label: 'Times in the period', align: 'right', render: (r) => <CellNumber n={r.inPeriod} label={`${r.name}: visits`} onClick={show({ kind: 'arrivals', title: r.name || 'Customer', keep: (a) => r.arrivals.includes(a.id) })} /> },
              { label: 'Before the period', align: 'right', render: (r) => num(r.before) },
              { label: 'Viewings', align: 'right', render: (r) => num(r.viewings) },
              { label: 'First · last', render: (r) => (r.first === r.last ? day(r.first) : `${day(r.first)} · ${day(r.last)}`) },
              { label: 'Agency', render: (r) => r.agencies.join(', ') || '—' },
              { label: 'Seller', render: (r) => <StaffNames people={r.faces as StaffRef[]} size={22} /> },
            ]} />
        </Box>
        <Basis>{data.basis.repeat}</Basis>
      </Section>

      {/* ── appointments ── */}
      <Section id="mr-at-appointments" title="Appointments" hint={`${range}${who} · the team's appointments by their date`}>
        <Grid>
          {(['viewing', 'sales', 'other'] as ApptKind[]).map((k) => (
            <Fig key={k} label={`${KIND_LABEL[k]}s held of ${num(data.appointments[k].booked)} booked`} value={data.appointments[k].held} tone={COLOUR[k]}
              onClick={show({ kind: 'appointments', title: `${KIND_LABEL[k]}s`, keep: (a) => a.kind === k })} />
          ))}
          <Fig label="No-shows" value={data.appointments.noShow} tone="#dc2626" onClick={show({ kind: 'appointments', title: 'No-shows', keep: (a) => a.state === 'no_show' })} />
          <Fig label="Cancelled" value={apptTotal('cancelled')} onClick={show({ kind: 'appointments', title: 'Cancelled appointments', keep: (a) => a.state === 'cancelled' })} />
        </Grid>
        {data.appointments.byBucket.some((b) => b.viewing + b.sales + b.other > 0) && (
          <Box sx={{ height: 240, mt: 2 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.appointments.byBucket} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="bucket" tickFormatter={label} tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
                <RTooltip labelFormatter={(b) => label(String(b))} />
                <Legend />
                <Bar {...motionProps(0)} dataKey="viewing" name="Viewings" stackId="a" fill={COLOUR.viewing} />
                <Bar {...motionProps(1)} dataKey="sales" name="Sales appointments" stackId="a" fill={COLOUR.sales} />
                <Bar {...motionProps(2)} dataKey="other" name="Other" stackId="a" fill={COLOUR.other} />
              </BarChart>
            </ResponsiveContainer>
          </Box>
        )}
        <Basis>{data.basis.appointments}</Basis>
      </Section>

      {/* ── why deals are not closed ── */}
      <Section id="mr-at-not-closed" title="Why deals are not closed" hint={`${range}${who}`}>
        <Grid>
          <Fig label="Deals not closed" value={data.notClosed.deals} tone={COLOUR.notClosed} onClick={show({ kind: 'deals', title: 'Deals not closed', keep: () => true })} />
          <Fig label="Missed" value={data.notClosed.missed} onClick={show({ kind: 'deals', title: 'Missed', keep: (d) => d.stage === 'missed' })} />
          <Fig label="Cancelled" value={data.notClosed.cancelled} onClick={show({ kind: 'deals', title: 'Cancelled', keep: (d) => d.stage === 'cancelled' })} />
          <Fig label="Nobody wrote why" value={data.notClosed.noReason} tone={data.notClosed.noReason ? '#dc2626' : undefined}
            onClick={show({ kind: 'deals', title: 'Nobody wrote why', keep: (d) => !d.given })} />
        </Grid>
        <Box sx={{ display: 'grid', gap: 2, mt: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Reasons</Typography>
            <HBars rows={data.notClosed.reasons} colour={COLOUR.notClosed} unit="deals" />
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Objections on the team's deals</Typography>
            <HBars rows={data.notClosed.objections} colour="#f97316" unit="deals" />
          </Box>
        </Box>
        <Basis>{data.basis.notClosed}</Basis>
      </Section>

      {/* ── projects ── */}
      <Section id="mr-at-projects" title="Projects" hint={`${range}${who}`}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Units sold</Typography>
            <HBars rows={data.projects.sold} colour={COLOUR.sold} unit="units" />
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>What the customers who came asked about</Typography>
            <HBars rows={data.projects.interest} colour={COLOUR.customers} unit="customers" />
          </Box>
        </Box>
        <Basis>{data.basis.sold} Sold value: {formatMoney(t.work.soldValue)}.</Basis>
      </Section>

      {/* ── what to look at ── */}
      <Section id="mr-at-suggestions" title="What to look at" hint="From the figures above, by fixed rules. Each one names the figure it came from.">
        {!data.suggestions.length ? <Empty>Nothing stands out in this period.</Empty> : (
          <Stack spacing={1.25}>
            {data.suggestions.map((s) => (
              <Stack key={s.key} direction="row" spacing={1.25} alignItems="flex-start">
                <TipsAndUpdatesRoundedIcon sx={{ color: '#ca8a04', mt: 0.25 }} />
                <Box>
                  <Typography sx={{ fontSize: 15 }}>{s.text}</Typography>
                  <Typography variant="caption" color="text.secondary">{s.figure}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        )}
      </Section>

      {workList && <WorkListDialog open={workList} path="/manager-report/work" onClose={() => setWorkList(null)} />}
      {ask && <RecordList ask={ask} lists={data.lists} onClose={() => setAsk(null)} />}
    </Box>
  );
}
