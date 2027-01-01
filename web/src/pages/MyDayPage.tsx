import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Typography,
  Paper,
  Stack,
  Chip,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  Alert,
  ButtonBase,
  TextField,
  Autocomplete,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Link,
} from '@mui/material';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useNavigate } from 'react-router-dom';
import { api, errMsg } from '../api/client';
import { statusColor, statusLabel } from '../utils/status';
import { formatDate } from '../utils/format';
import { businessToday, monthRange, shiftYmd } from '../utils/today';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { toast } from '../components/toast';
import { useT } from '../i18n';
import { ExportPdfButton } from '../components/ExportPdfButton';
import OfficeVisitDialog from '../components/OfficeVisitDialog';
import { officeVisitsApi, OfficeVisit, purposeLabel } from '../api/officeVisits';
import { useAuth } from '../auth/AuthContext';
import MyDayAppointments from '../components/MyDayAppointments';
import MyDayManagement, { type MyDayManagementWork } from '../components/MyDayManagement';
import StaffName from '../components/StaffName';
import { callTextState } from '../utils/callOrText';
import { isReportOnly } from '../utils/reportTypes';
import { ACTIVITY_CATEGORIES, activityCategoryLabel } from '../utils/activityCategory';
import {
  ALL_SELLERS, type DayWorkFigure, categoryCounts, dayWorkFigures, isAllSellers, matchesAll, searchWordsOf, workCount,
} from '../utils/myDayWork';
import { WorkListDialog, type WorkListOpen } from '../components/WorkList';
import SearchField from '../components/SearchField';
import { usePageState } from '../hooks/usePageState';

interface UserOpt { id: string; name: string }

interface Visit {
  visitPlanId: string;
  planDate: string | null;
  agencyName: string;
  zone?: string | null;
  phone?: string | null;
  status: string;
  checkedIn: boolean;
  checkedOut: boolean;
  workflowTemplate?: string | null;
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
  /** The Activity Calendar's category (api appointment/activity-category.ts planCategory). */
  category?: string | null;
}
interface OfficeVisitTask {
  id: string;
  customerName: string;
  purpose: string;
  visitAt: string;
  agencyName?: string | null;
  status: string;
}
interface MyDay {
  employee: { id?: string; name: string; position: string };
  from: string;
  to: string;
  inOffice: boolean;
  visits: Visit[];
  officeVisits: OfficeVisitTask[];
  /** Present only for management: their Tasks and Meetings (2026-12-04, components/MyDayManagement). */
  management?: MyDayManagementWork;
  /**
   * Somebody else's day that is not management's - a manager picking a salesperson (2027-01-01): their
   * tasks of any kind and their meetings, in the same shape. Absent on a salesperson's own day.
   */
  personWork?: MyDayManagementWork;
  /** `newAgencyTarget` null: no plan sets one and the person is not in sales - no figure (2027-01-01). */
  month: { assigned: number; visitTarget: number; visitDone: number; newAgencyTarget: number | null };
  error?: string;
  /**
   * Set when the chosen salesperson was refused. The day shown is then YOUR OWN, so this has to be
   * said out loud: a colleague's name in the box above your own numbers reads as their day, and
   * silently answering the wrong question is worse than refusing the question.
   */
  refusedReason?: string;
}

const dayShift = (n: number) => shiftYmd(businessToday(), n);

/**
 * Whose day is on screen, and which days (owner, 2027-01-01: the tiles above the tabs "follow what's on
 * screen"). My Day & Tasks counts its Pending / In Progress / Done / Late for exactly this: the person
 * shown - yourself, or the one picked - or everyone you may see for All sellers, due in From-To.
 * `employeeId` null and `all` false: nobody (an account with no employee record) - no tiles.
 */
export interface DayScope { from: string; to: string; employeeId: string | null; name: string | null; all: boolean }

/** `GET /work-ledger/sellers`: the work of the people this reader may see (api work-ledger.service.ts). */
interface WorkSellers {
  totals: { counts: Record<string, number> };
  sellers: { employeeId: string; name: string; team: string | null; counts: Record<string, number> }[];
  sees: 'company' | 'team' | 'self';
}

/**
 * One figure on the day. Every figure opens what it counts (owner, 2026-12-04: "ตัวเลขทั้งหมด ต้อง
 * สามารถคลิกดูข้อมูลได้"), so `onClick` is required: a figure without one does not compile.
 */
function Stat({ label, value, target, onClick }: { label: string; value: number | string; target?: number; onClick: () => void }) {
  return (
    <Paper sx={{ height: '100%' }}>
      <ButtonBase onClick={onClick} aria-label={`${label}: ${value}${target != null ? ` of ${target}` : ''} - open`}
        sx={{ width: '100%', height: '100%', p: 1.5, borderRadius: 1, display: 'block', textAlign: 'center', '&:hover': { bgcolor: 'action.hover' } }}>
        <Typography variant="h5" fontWeight={700} color="primary.main">
          {value}
          {target != null && <Typography component="span" variant="body2" color="text.secondary">/{target}</Typography>}
        </Typography>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
      </ButtonBase>
    </Paper>
  );
}

/** Scrolls the Today view to one of its own lists. */
const showList = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/**
 * My Day. Since 2026-12-04 it is the Today tab of My Day & Tasks (/tasks, TasksPage), drawn there
 * with `embedded` (no page title of its own); /my-day hands over to that tab. `refreshKey` reloads
 * it when the tab is opened again, so a task closed on the Tasks tab is not still listed here.
 */
export default function MyDayPage({ embedded = false, refreshKey = 0, onScope }: {
  embedded?: boolean; refreshKey?: number; onScope?: (s: DayScope) => void;
} = {}) {
  const { t } = useT();
  const { user } = useAuth();
  // Who may look at somebody else's day. A closer leads a team and sees it; manager and above see
  // everyone (owner, 2026-11-02). The server decides for real — see api common/work-visibility.ts —
  // this only decides whether to draw the picker.
  const canViewOthers = ['manager', 'super_admin', 'admin', 'closer'].includes(user?.role ?? '');
  const [from, setFrom] = usePageState('myDay.from', dayShift(0)); // default: today
  const [to, setTo] = usePageState('myDay.to', dayShift(0));     // default: today
  // manager-only: view a staff member's day. Held in a box, `{ pick }`: a remembered value must have
  // the default's shape (usePageState), and a person would not fit where `null` stands.
  const [seller, setSeller] = usePageState<{ pick: UserOpt | null }>('myDay.seller', { pick: null });
  const saleId = seller.pick;
  const setSaleId = (pick: UserOpt | null) => setSeller({ pick });
  const [userOpts, setUserOpts] = useState<UserOpt[]>([]);
  const [data, setData] = useState<MyDay | null>(null);
  const [editVisit, setEditVisit] = useState<OfficeVisit | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apptCount, setApptCount] = useState<number | null>(null);
  // the work ledger's figures for the person on screen, or for All sellers (utils/myDayWork.ts)
  const [work, setWork] = useState<WorkSellers | null>(null);
  const [workError, setWorkError] = useState('');
  // The records behind a work figure: a step of the history, so Back from a record opened in it comes back to it
  const [workOpen, setWorkOpen] = usePageState<WorkListOpen | null>('myDay.work', null, { step: true });
  const [sellerQuery, setSellerQuery] = usePageState('myDay.sellerQ', '');
  // the visits list: one category, and words anywhere on the row
  const [visitCat, setVisitCat] = usePageState('myDay.visitCat', '');
  const [visitQuery, setVisitQuery] = usePageState('myDay.visitQ', '');
  const nav = useNavigate();
  // "All sellers": everyone this person may see - the ledger answers for exactly those, and a day's
  // plans belong to one person, so this view has the figures and a row for each seller
  const allView = isAllSellers(saleId);

  useEffect(() => {
    if (!canViewOthers) return;
    // `/users` is admin-only; this page is gated on the client's own role check, which includes
    // roles that are not admin — 8 refusals in the logs. `options` is the names-only picker list
    // every signed-in user may call (2026-10-08).
    //
    // `viewable=true` asks for only the people this account may actually open, so a closer is
    // offered their own team instead of names the server would refuse (2026-11-02).
    api.get<UserOpt[]>('/users/options', { params: { viewable: true } })
      .then((r) => setUserOpts(Array.isArray(r.data) ? r.data : []))
      .catch(() => {});
  }, [canViewOthers]);

  const load = () => {
    setLoadError(null);
    if (allView) return Promise.resolve();
    return api.get('/scheduling/my-day', { params: { from, to, ...(saleId ? { saleId: saleId.id } : {}) } })
      .then((r) => setData(r.data))
      .catch((e) => setLoadError(errMsg(e)));
  };
  useEffect(() => {
    setData(null);
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, saleId, refreshKey]);

  // Tell the page whose day and which days are on screen, once the server has said whose it is (a
  // refused pick shows your own day - the day answered is the one counted, not the one asked for).
  const scopeRef = useRef(onScope);
  scopeRef.current = onScope;
  const shownId = data ? (data.error ? null : data.employee?.id ?? null) : undefined;
  const shownName = data && !data.error ? data.employee?.name ?? null : null;
  useEffect(() => {
    if (allView) { scopeRef.current?.({ from, to, employeeId: null, name: null, all: true }); return; }
    if (shownId === undefined) return; // still loading: keep what the page counts now
    scopeRef.current?.({ from, to, employeeId: shownId, name: shownName, all: false });
  }, [allView, from, to, shownId, shownName]);

  // whose work the figures count: the person whose day this is, or everyone (the ledger's own scope)
  const workFor = allView ? ALL_SELLERS.id : data?.employee?.id ?? null;
  useEffect(() => {
    setWork(null);
    setWorkError('');
    if (!workFor) return;
    const params = { from, to, ...(workFor !== ALL_SELLERS.id ? { employeeId: workFor } : {}) };
    api.get<WorkSellers>('/work-ledger/sellers', { params })
      .then((r) => setWork(r.data))
      .catch((e) => setWorkError(errMsg(e)));
  }, [workFor, from, to, refreshKey]);

  const span = from === to ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  /** A work figure opens the records it counted, for the same people and days. */
  const openWork = (f: DayWorkFigure, employeeId?: string, who?: string) => setWorkOpen({
    title: `${f.label} · ${who ?? (allView ? ALL_SELLERS.name : data?.employee.name ?? '')} · ${span}`,
    hint: f.hint,
    filter: { from, to, kind: f.kinds.join(','), ...(employeeId ? { employeeId } : {}) },
  });
  const workStats = dayWorkFigures(work?.totals.counts).map((f) => ({
    label: f.label,
    value: work ? workCount(work.totals.counts, f.kinds) : workError ? '—' : '…',
    onClick: () => openWork(f, allView ? undefined : data?.employee.id),
  }));
  const workGrid = (
    <Box mb={2}>
      <Typography variant="caption" color="text.secondary" component="div" mb={0.5}>
        Work in these dates · the same count as Seller Report Performance
      </Typography>
      {workError && <Alert severity="warning" sx={{ mb: 1 }}>{workError}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))', md: 'repeat(7, minmax(0, 1fr))' }, gap: 1.5 }}>
        {workStats.map((s) => <Stat key={s.label} {...s} />)}
      </Box>
    </Box>
  );
  const workDialog = workOpen && <WorkListDialog open={workOpen} onClose={() => setWorkOpen(null)} />;

  const controls = (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      {canViewOthers && (
        <Autocomplete
          options={[ALL_SELLERS, ...userOpts]}
          value={saleId}
          onChange={(_, v) => setSaleId(v)}
          getOptionLabel={(o) => o.name}
          isOptionEqualToValue={(o, v) => o.id === v.id}
          sx={{ minWidth: 200 }}
          renderInput={(p) => <TextField {...p} size="small" label="View salesperson" placeholder="Me" />}
        />
      )}
      <TextField type="date" size="small" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
      <TextField type="date" size="small" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
    </Stack>
  );

  if (allView) {
    const figures = dayWorkFigures(work?.totals.counts);
    const sellerWords = searchWordsOf(sellerQuery);
    const sellers = (work?.sellers ?? []).filter((r) => matchesAll(sellerWords, [r.name, r.team]));
    return (
      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
          <Box>
            {!embedded && <Typography variant="h5" fontWeight={700}>{t('page.myDay')}</Typography>}
            <Typography variant="caption" color="text.secondary">
              {work?.sees === 'team' ? 'All sellers in your team' : 'All sellers'} · {span}
            </Typography>
          </Box>
          {controls}
        </Stack>
        {workGrid}
        <Paper>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, pb: 1 }} gap={1} flexWrap="wrap">
            <Typography variant="subtitle1" fontWeight={700}>Each seller ({sellers.length})</Typography>
            <SearchField value={sellerQuery} onChange={setSellerQuery} placeholder="Search seller or team" width="min(280px, 100%)" />
          </Stack>
          {!work && !workError ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
                  <TableCell>Seller</TableCell>
                  {figures.map((f) => <TableCell key={f.label} align="right">{f.label}</TableCell>)}
                </TableRow></TableHead>
                <TableBody>
                  {sellers.map((r) => (
                    <TableRow key={r.employeeId} hover>
                      <TableCell>
                        {r.name}
                        {r.team && <Typography variant="caption" color="text.secondary" component="div">{r.team}</Typography>}
                      </TableCell>
                      {figures.map((f) => {
                        const n = workCount(r.counts, f.kinds);
                        return (
                          <TableCell key={f.label} align="right">
                            {n > 0
                              ? <Link component="button" type="button" underline="hover" onClick={() => openWork(f, r.employeeId, r.name)}>{n}</Link>
                              : <Typography variant="body2" color="text.disabled" component="span">0</Typography>}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                  {work && sellers.length === 0 && (
                    <TableRow><TableCell colSpan={figures.length + 1}>
                      <Typography variant="body2" color="text.secondary">{sellerQuery ? 'No seller matches.' : 'Nobody to show.'}</Typography>
                    </TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </Box>
          )}
          <Typography variant="caption" color="text.secondary" component="div" sx={{ p: 2, pt: 1 }}>
            Choose one person to see their plans, appointments and office visit reports.
          </Typography>
        </Paper>
        {workDialog}
      </Box>
    );
  }

  const openOfficeVisit = async (id: string) => {
    try { setEditVisit(await officeVisitsApi.get(id)); } catch (e) { toast.error(errMsg(e)); }
  };

  if (loadError && !data) return <LoadError what="your day" error={loadError} onRetry={load} />;
  if (!data) return <LinearProgress />;
  // An account without an employee record (e.g. reception) has no visit plans, but can still book and
  // receive gallery appointments — show those, then say why the rest is missing.
  if (data.error) return (
    <Box>
      {!embedded && <Typography variant="h5" fontWeight={700} mb={2}>{t('page.myDay')}</Typography>}
      <MyDayAppointments />
      <Typography color="text.secondary">{data.error}</Typography>
    </Box>
  );

  // #my-day-labels — a COMPLETED visit is labelled by its workflow: Call / Text (call_appointment)
  // → "Called", or "Texted" when a text was what was recorded (owner, 2026-11-30: "cannot be both
  // text and call"); a report without a visit (Old Customer, Orientation, ...; 2026-12-08) -> "Done";
  // every other completed workflow (Visit Agency / routine_visit + the rest) → "Visited".
  // Non-completed states are unchanged: checked-out-not-done → "Done", checked-in → "On site",
  // otherwise → "Pending".
  // A cancelled / rescheduled / postponed plan must show its real state, not fall through to "Pending".
  const visitStatus = (v: Visit) =>
    v.status === 'done'
      ? { c: statusColor('done', 'plan'), l: v.workflowTemplate === 'call_appointment' ? (callTextState(v).kind === 'text' ? t('my.textedSt') : t('my.calledSt')) : isReportOnly(v.workflowTemplate) ? t('my.checkedOut') : t('my.visitedSt') }
      : ['cancelled', 'rescheduled', 'postponed'].includes(v.status) ? { c: statusColor(v.status, 'plan'), l: statusLabel(v.status) }
        : v.checkedOut ? { c: statusColor('done', 'plan'), l: t('my.checkedOut') }
          : v.checkedIn ? { c: statusColor('in_progress'), l: t('my.atSite') }
            : { c: statusColor('pending', 'plan'), l: t('my.waiting') };

  // The day's figures. The first ones count this page's own lists and scroll to them; the month's
  // figures open the pages that list them, for the person being viewed.
  const visitsDone = data.visits.filter((v) => v.status === 'done' || v.checkedOut).length;
  const reportsPending = data.officeVisits.filter((o) => o.status !== 'completed').length;
  // a manager's own Tasks and Meetings, or those of the person picked (personWork) - never hidden for them
  const dayWork = data.management ?? data.personWork ?? null;
  const mgmtTasks = dayWork?.tasks ?? null;
  const lateTasks = mgmtTasks?.filter((x) => x.overdueDays > 0).length ?? 0;
  const viewedUserId = saleId?.id ?? user?.id;
  const visitCats = categoryCounts(data.visits, (v) => v.category, ACTIVITY_CATEGORIES);
  const visitWords = searchWordsOf(visitQuery);
  const shownVisits = data.visits.filter((v) => (!visitCat || (v.category || 'other') === visitCat)
    && matchesAll(visitWords, [v.agencyName, v.zone, v.phone, v.planDate && formatDate(v.planDate), activityCategoryLabel(v.category), visitStatus(v).l]));
  const month = monthRange(businessToday());
  const stats: { label: string; value: number | string; target?: number; onClick: () => void }[] = [
    { label: 'Visits & calls done', value: visitsDone, target: data.visits.length, onClick: () => showList('my-day-table') },
    { label: 'Appointments today', value: apptCount ?? '…', onClick: () => showList('my-day-appointments') },
    { label: 'Office visit reports to write', value: reportsPending, onClick: () => showList('my-day-office') },
    ...(mgmtTasks ? [{ label: `Tasks (${lateTasks} late)`, value: mgmtTasks.length, onClick: () => showList('my-day-tasks') }] : []),
    ...(dayWork ? [{ label: 'Meetings', value: dayWork.meetings.length, onClick: () => showList('my-day-meetings') }] : []),
    // This month's visits are visit plans, listed on Visits for this person. It went to /my-visits,
    // the Office Visits summary, which is a sales-only route and a different record.
    {
      label: t('my.visitMonth'), value: data.month.visitDone, target: data.month.visitTarget,
      onClick: () => nav(`/visits?from=${month.from}&to=${month.to}${viewedUserId ? `&saleId=${viewedUserId}` : ''}`),
    },
    { label: t('my.agencyDuty'), value: data.month.assigned, onClick: () => nav('/agencies') },
    // only a real target: the plan's, or the sales default for a salesperson (2027-01-01)
    ...(data.month.newAgencyTarget != null ? [{ label: t('my.newTarget'), value: data.month.newAgencyTarget, onClick: () => nav('/agencies') }] : []),
  ];

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} flexWrap="wrap" gap={1}>
        <Box>
          {!embedded && <Typography variant="h5" fontWeight={700}>{t('page.myDay')}</Typography>}
          <Typography variant="caption" color="text.secondary">
            <StaffName name={data.employee.name} employeeId={data.employee.id} inline variant="caption" size={18} /> · {data.management ? 'Management' : data.employee.position === 'closer' ? 'Closer' : 'Sales'}
          </Typography>
        </Box>
        {controls}
      </Stack>

      {/* The picked salesperson was refused — this is your own day, and it must not look like theirs. */}
      {data.refusedReason && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {data.refusedReason} — showing your own day instead.
        </Alert>
      )}

      {/* Every figure opens what it counts: the day's own lists below, or the page that lists the rest. */}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
        {stats.map((s) => <Stat key={s.label} {...s} />)}
      </Box>
      {workGrid}

      {data.inOffice && (
        <Alert severity="info" sx={{ mb: 2 }}>{t('my.office')}</Alert>
      )}

      {/* Gallery appointments for today — "Customer arrived" creates the office visit reported below */}
      <MyDayAppointments saleId={saleId?.id} onArrived={load} onCount={setApptCount} />

      {/* Management: their Tasks and Meetings - the work a person who visits no agencies actually has.
          The person picked, when they are not management: their own tasks and meetings. */}
      {dayWork && <MyDayManagement work={dayWork} management={!!data.management} onChanged={() => void load()} />}

      <Paper id="my-day-table" sx={{ scrollMarginTop: 80 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 2, pb: 1 }} gap={1}>
          <Typography variant="subtitle1" fontWeight={700}>
            Routine Visit and Call Reports ({data.visits.length}) — {t('my.tapCheckin')}
          </Typography>
          <ExportPdfButton tableId="my-day-table" filename="my-day" title="My Day" size="small" />
        </Stack>
        {data.visits.length > 0 && (
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2, pb: 1 }}>
            <TextField select size="small" label="Category" value={visitCat} onChange={(e) => setVisitCat(e.target.value)} sx={{ minWidth: 190 }}>
              <MenuItem value="">All categories ({data.visits.length})</MenuItem>
              {visitCats.map((c) => <MenuItem key={c.key} value={c.key}>{c.label} ({c.count})</MenuItem>)}
            </TextField>
            <SearchField value={visitQuery} onChange={setVisitQuery} placeholder="Search agency, zone, phone or status" width="min(320px, 100%)" />
            {(visitCat || visitQuery) && <Typography variant="body2" color="text.secondary" role="status">{shownVisits.length} of {data.visits.length}</Typography>}
          </Stack>
        )}
        {data.visits.length === 0 ? (
          <EmptyState title={t('my.noAppt')} message="Routine visits and calls planned for this date range will appear here." />
        ) : shownVisits.length === 0 ? (
          <EmptyState title="No visit or call matches" message="Try another category or other words." />
        ) : (
          <List>
            {shownVisits.map((v) => {
              const st = visitStatus(v);
              return (
                <ListItemButton key={v.visitPlanId} divider onClick={() => nav(`/visits/${v.visitPlanId}`)}>
                  <ListItemText
                    primary={<span><b>{v.planDate ? formatDate(v.planDate) : ''}</b> &nbsp; {v.agencyName}</span>}
                    secondary={[v.zone, v.phone].filter(Boolean).join(' · ') || undefined}
                  />
                  <Chip size="small" color={st.c} label={st.l} sx={{ mr: 1 }} />
                  <ChevronRightIcon color="action" />
                </ListItemButton>
              );
            })}
          </List>
        )}
      </Paper>

      {/* Office Visit Reports — visits assigned to me awaiting my report; click to open the Office Visit form pre-filled */}
      <Paper sx={{ mt: 2, scrollMarginTop: 80 }} id="my-day-office">
        <Typography variant="subtitle1" fontWeight={700} sx={{ p: 2, pb: 1 }}>
          Office Visit Reports ({data.officeVisits.length}) — tap to complete or review your report
        </Typography>
        {data.officeVisits.length === 0 ? (
          <EmptyState title="No office visit reports" message="Office visits assigned to you will appear here for your report." />
        ) : (
          <List>
            {data.officeVisits.map((o) => {
              const done = o.status === 'completed';
              return (
                <ListItemButton key={o.id} divider onClick={() => openOfficeVisit(o.id)}>
                  <ListItemText
                    primary={<span><b>{formatDate(o.visitAt)}</b> &nbsp; {o.customerName}</span>}
                    secondary={[o.agencyName, purposeLabel(o.purpose)].filter(Boolean).join(' · ') || undefined}
                  />
                  <Chip size="small" color={statusColor(done ? 'completed' : 'pending')} label={done ? '✓ Completed' : 'Report pending'} sx={{ mr: 1 }} />
                  <ChevronRightIcon color="action" />
                </ListItemButton>
              );
            })}
          </List>
        )}
      </Paper>

      {workDialog}
      {editVisit && (
        <OfficeVisitDialog
          open
          editFor={editVisit}
          onClose={() => setEditVisit(null)}
          onSaved={() => { setEditVisit(null); load(); }}
        />
      )}
    </Box>
  );
}
