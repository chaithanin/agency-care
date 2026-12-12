import { useEffect, useState } from 'react';
import AgencyMangoSalesTab from '../components/agency/AgencyMangoSalesTab';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Typography, Paper, Stack, Chip, Button, Tabs, Tab, Divider, IconButton, Grid, TableContainer,
  CircularProgress, Tooltip, Link, Table, TableBody, TableCell, TableRow, TableHead,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import PhoneIcon from '@mui/icons-material/Phone';
import EmailIcon from '@mui/icons-material/Email';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import ChatBubbleIcon from '@mui/icons-material/ChatBubbleOutline';
import StorefrontIcon from '@mui/icons-material/Storefront';
import GridViewIcon from '@mui/icons-material/GridView';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { api, errMsg } from '../api/client';
import AgencyTimeline from '../components/AgencyTimeline';
import LoadError from '../components/LoadError';
import PageBreadcrumbs from '../components/PageBreadcrumbs';
import StaffName from '../components/StaffName';
import AgencyPromotionsTab from '../components/promotion/AgencyPromotionsTab';
import AgencyVisitsTab from '../components/AgencyVisitsTab';
import AgencyLastVisitCard from '../components/AgencyLastVisitCard';
import AgencyAssessmentsTab from '../components/agency/AgencyAssessmentsTab';
import AgencyContactsCard from '../components/agency/AgencyContactsCard';
import AgencyDocumentsTab from '../components/agency/AgencyDocumentsTab';
import AgencyExpensesTab from '../components/agency/AgencyExpensesTab';
import AgencyTasksTab from '../components/agency/AgencyTasksTab';
import AgencyStaffTab from '../components/agency/AgencyStaffTab';
import AgencyNotesCard from '../components/agency/AgencyNotesCard';
import AgencyTagsEditor from '../components/agency/AgencyTagsEditor';
import AgencyCommissionTab from '../components/agency/AgencyCommissionTab';
import AgencyBookingTab from '../components/agency/AgencyBookingTab';
import AddTaskDialog from '../components/AddTaskDialog';
import CustomerFormDialog from '../components/CustomerFormDialog';
import AddTaskRoundedIcon from '@mui/icons-material/AddTaskRounded';
import PersonAddAlt1RoundedIcon from '@mui/icons-material/PersonAddAlt1Rounded';
import DrillDown from '../components/DrillDown';
import { formatDate as fmtDate } from '../utils/format';
import { statusColor, statusLabel } from '../utils/status';
import { businessToday } from '../utils/today';
import type { AgencyTask } from '../utils/agencyProfile';
import {
  NOT_RECORDED, countText, keywordText, openDealsHint, scoreText, taskFigures, textOrMissing, verificationText, yesNo,
  type TaskFigures,
} from '../utils/agencyHistory';
import { PageHistoryButton } from '../components/ActivityHistoryDrawer';

const OFFICE_LABEL: Record<string, string> = {
  physical_office: 'Physical Office', booth: 'Booth', non_physical: 'Non-Physical',
};

interface Relationship {
  unitsSold: number; salesValue: number; projects: string[]; dealsWon: number;
  openDeals?: number; openValue?: number; openRentalDeals?: number; openUnpriced?: number;
  customersBrought: number; visitsWeMade: number; callsWeMade?: number; phoneCallsBasis?: string;
  callsWeMadeBreakdown?: { callTextActivities: number; phoneCalls: number };
  theyVisitedUs: number; theyVisitedUsBreakdown?: { officeVisits: number; appointmentsAttended: number };
  calls: number; chatsOpened?: number;
  commissionTotal: number; agreementStart?: string | null; agreementExpiry?: string | null;
}

/** Where a figure's rows are: a tab of this page, and the timeline kinds to pre-select on it. */
type OpenRows = (tab: TabName, timelineTypes?: string[]) => void;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What this agency has done with us, totalled (owner, 2026-10-02). Every figure here existed
 * somewhere in the system as a list; none of it was ever added up, so "how many units have they
 * sold" could only be answered by counting rows by hand.
 *
 * Owner, 2026-11-18: "there is missing data" / "how many times they visit us, or we visit them, or
 * we call them" / "task done, and task pending". Each figure opens its own rows on this page
 * (DrillDown), and the definitions are the server's (agency.service `relationship`,
 * relationship.rules) - "They visited us" counts the office visits the Activity tab lists.
 * Task figures are bucketed from the Tasks tab's own list, so the two always agree.
 */
function RelationshipCard({ agencyId, onOpen }: { agencyId: string; onOpen: OpenRows }) {
  const [r, setR] = useState<Relationship | null>(null);
  const [err, setErr] = useState('');
  const [tasks, setTasks] = useState<TaskFigures | null>(null);
  const [tasksErr, setTasksErr] = useState(false);
  useEffect(() => {
    setR(null); setErr('');
    api.get<Relationship>(`/agencies/${agencyId}/relationship`)
      .then((res) => setR(res.data)).catch((e) => setErr(errMsg(e)));
    setTasks(null); setTasksErr(false);
    // The Tasks tab's own request: same reader, same scope, same rows.
    api.get<AgencyTask[]>('/tasks', { params: { agencyId } })
      .then((res) => setTasks(taskFigures(Array.isArray(res.data) ? res.data : [], businessToday())))
      .catch(() => setTasksErr(true));
  }, [agencyId]);

  if (err) return <Typography variant="caption" color="text.secondary">History unavailable: {err}</Typography>;
  if (!r) return <Typography variant="caption" color="text.disabled">Counting…</Typography>;

  const money = (n: number) => `฿${Math.round(n).toLocaleString()}`;
  const openDeals = r.openDeals ?? 0;
  const visited = r.theyVisitedUsBreakdown;
  const deals = () => onOpen('Activity', ['booking']);
  const figures: { label: string; value: string; hint?: string; warn?: boolean; tip?: string; open?: () => void; openLabel?: string }[] = [
    {
      label: 'Units sold', value: String(r.unitsSold),
      // A 0 beside deals in progress is not missing data - say so on the figure itself.
      hint: r.unitsSold === 0 && openDeals > 0 ? `None won yet · ${plural(openDeals, 'open deal')}` : 'Won deals only',
      open: deals, openLabel: 'Show this agency’s deals on the timeline',
    },
    { label: 'Sales value', value: money(r.salesValue), hint: 'Won deals, selling price less discount', open: deals, openLabel: 'Show this agency’s deals on the timeline' },
    {
      label: 'Open deals', value: String(openDeals),
      hint: openDealsHint(r, money),
      tip: 'Deals neither won nor lost yet. Rentals are not added to the value.',
      open: deals, openLabel: 'Show this agency’s deals on the timeline',
    },
    { label: 'Customers brought', value: String(r.customersBrought), hint: 'Leads registered to this agency', open: () => onOpen('Activity', ['lead']), openLabel: 'Show this agency’s leads on the timeline' },
    {
      label: 'They visited us', value: String(r.theyVisitedUs),
      hint: visited
        ? `${plural(visited.officeVisits, 'office visit')}${visited.appointmentsAttended ? ` + ${plural(visited.appointmentsAttended, 'appointment')} attended` : ''}`
        : undefined,
      tip: 'Office visits, plus appointments they attended that have no office visit of their own.',
      open: () => onOpen('Activity', ['office_visit', 'appointment']), openLabel: 'Show office visits and appointments on the timeline',
    },
    { label: 'We visited them', value: String(r.visitsWeMade), hint: 'Completed visits, not calls', open: () => onOpen('Activity', ['visit']), openLabel: 'Show our visits on the timeline' },
    {
      label: 'Calls / texts we made', value: String(r.callsWeMade ?? 0),
      // Activities and real phone calls are two lines; the figure is their sum (relationship.rules).
      hint: r.callsWeMadeBreakdown
        ? `${plural(r.callsWeMadeBreakdown.callTextActivities, 'Call / Text activity', 'Call / Text activities')} + ${plural(r.callsWeMadeBreakdown.phoneCalls, 'phone call')}`
        : 'Recorded Call / Text activities',
      tip: r.phoneCallsBasis,
      open: () => onOpen('Activity', ['visit']), openLabel: 'Show visits and Call / Text activities on the timeline',
    },
    // Not listed anywhere on this page (the timeline does not show chat clicks), so it opens nothing.
    { label: 'Chats opened', value: String(r.chatsOpened ?? r.calls), hint: 'LINE and WhatsApp opened from this page' },
    {
      label: 'Tasks done', value: tasks ? String(tasks.done) : '—',
      hint: tasksErr ? 'Tasks unavailable' : undefined,
      open: () => onOpen('Tasks'), openLabel: 'Show this agency’s tasks',
    },
    {
      label: 'Tasks pending', value: tasks ? String(tasks.pending) : '—',
      hint: tasksErr ? 'Tasks unavailable' : tasks ? (tasks.overdue ? `${tasks.overdue} overdue` : 'None overdue') : undefined,
      warn: !!tasks?.overdue,
      open: () => onOpen('Tasks'), openLabel: 'Show this agency’s tasks',
    },
    { label: 'Commission', value: money(r.commissionTotal), hint: 'Recorded commission entries', open: () => onOpen('Commission'), openLabel: 'Show commission entries' },
  ];

  return (
    <Box>
      <Grid container spacing={1.5}>
        {figures.map((f) => (
          <Grid item xs={6} sm={4} md={3} key={f.label}>
            <DrillDown onClick={f.open} label={f.openLabel}>
              <Tooltip title={f.tip ?? ''} disableHoverListener={!f.tip}>
                <Paper variant="outlined" sx={{ p: 1.25, height: '100%' }}>
                  <Typography variant="h6" fontWeight={800} lineHeight={1.2}>{f.value}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">{f.label}</Typography>
                  {f.hint && <Typography variant="caption" color={f.warn ? 'error' : 'text.disabled'} display="block" sx={{ fontSize: 10 }}>{f.hint}</Typography>}
                </Paper>
              </Tooltip>
            </DrillDown>
          </Grid>
        ))}
      </Grid>
      {r.projects.length > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Projects sold: {r.projects.join(', ')}
        </Typography>
      )}
    </Box>
  );
}

const TABS = ['Overview', 'Visits', 'Activity', 'Leads & Deals', 'Staff', 'Tasks', 'Expenses',
  'Assessments', 'Commission', 'Promotions', 'Documents'] as const;
type TabName = typeof TABS[number] | 'Mango Sales' | 'Booking';
const MANGO_SALES_ROLES = ['manager', 'super_admin', 'admin'] as const;
/** Booking quotations carry customers' names - the same roles the server answers. */
const BOOKING_TAB_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

export default function AgencyDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [a, setA] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // `?tab=Booking` / `?tab=Mango Sales` — a report's number opens the agency on the tab that holds
  // the records behind it (owner, 2026-11-26: "when I click the number it opens the data").
  const [sp] = useSearchParams();
  const [tab, setTab] = useState<TabName>(() => {
    const t = sp.get('tab');
    if (t === 'Mango Sales' && can(user, MANGO_SALES_ROLES)) return t;
    if (t === 'Booking' && can(user, BOOKING_TAB_ROLES)) return t;
    return t && (TABS as readonly string[]).includes(t) ? (t as TabName) : 'Overview';
  });
  // Timeline kinds pre-selected when a figure opens the Activity tab; a plain tab click clears them.
  const [timelineTypes, setTimelineTypes] = useState<string[] | undefined>(undefined);
  const openRows: OpenRows = (t, types) => { setTimelineTypes(types); setTab(t); };
  const [taskOpen, setTaskOpen] = useState(false);
  const [tabKey, setTabKey] = useState(0);

  const load = () => {
    setLoading(true); setError('');
    api.get(`/agencies/${id}`).then((r) => setA(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, [id]);

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={{ p: 2 }}><LoadError what="this agency" error={error} onRetry={load} /></Box>;
  if (!a) return <Box sx={{ p: 4 }}><Typography color="error">Agency not found</Typography></Box>;

  // `assignments[].employee` is the Employee relation (agency.service `get`), so its id is an EMPLOYEE id.
  const sellers: { id: string; name: string }[] = (a.assignments ?? []).filter((x: any) => x.isActive && x.employee?.name).map((x: any) => x.employee);
  const owners: string = sellers.map((e) => e.name).join(', ') || a.ownerName || '—';

  const Row = ({ label, value }: { label: string; value?: any }) =>
    value === null || value === undefined || value === '' ? null : (
      <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
        <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{String(value)}</Typography>
      </Stack>
    );
  /**
   * The Status / Profile panel's row. Unlike `Row` it never hides a field: a value that was never
   * entered says so ("Not recorded", "Not scored"), in a muted colour, so the gap is visible and
   * someone knows to fill it in (owner, 2026-11-18: "there is missing data").
   */
  const MISSING = new Set([NOT_RECORDED, 'Not scored', 'Not set']);
  const Field = ({ label, value }: { label: string; value: string }) => (
    <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
      <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
      <Typography variant="caption" fontWeight={MISSING.has(value) ? 400 : 600} color={MISSING.has(value) ? 'text.disabled' : undefined}
        sx={{ textAlign: 'right', wordBreak: 'break-word', fontStyle: MISSING.has(value) ? 'italic' : undefined }}>{value}</Typography>
    </Stack>
  );

  return (
    <Box>
      <PageBreadcrumbs items={[{ label: 'Agency List', to: '/agencies' }, { label: a.name }]} />
      <Stack direction="row" alignItems="center" spacing={1} mb={2} flexWrap="wrap" useFlexGap>
        <Tooltip title="Back to agencies"><IconButton size="small" aria-label="Back to agencies" onClick={() => navigate('/agencies')}><ArrowBackIcon /></IconButton></Tooltip>
        <StorefrontIcon color="primary" />
        <Typography variant="h5" fontWeight={800}>{a.name}</Typography>
        {a.code && <Chip size="small" variant="outlined" label={a.code} />}
        {a.isFocus && <Chip size="small" color="warning" label="⭐ Focus" />}
        {a.status && <Chip size="small" color={statusColor(a.status)} label={statusLabel(a.status)} />}
        {/* the agency's tags, in front of its data and editable here (2026-11-26) */}
        <AgencyTagsEditor agencyId={String(id)} value={a.tags} onSaved={(next) => setA((x: any) => ({ ...x, tags: next }))} />
        <Box sx={{ flexGrow: 1 }} />
        {/* this agency's own history first, all agencies one click away */}
        <PageHistoryButton />
        <Button variant="outlined" startIcon={<GridViewIcon />} onClick={() => navigate('/agency-matrix')}>Matrix</Button>
        <Button variant="contained" startIcon={<EditIcon />} onClick={() => navigate(`/agencies/${id}/form`)}>Edit</Button>
      </Stack>

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => openRows(v)} variant="scrollable" scrollButtons="auto">
              {TABS.map((t) => <Tab key={t} value={t} label={t} />)}
              {/* Prices, payments and customer names: managers and admins only (owner, 2026-11-20). */}
              {can(user, MANGO_SALES_ROLES) && <Tab value="Mango Sales" label="Mango Sales" />}
              {/* Quotations and units sold, from the Booking system (owner, 2026-11-26). */}
              {can(user, BOOKING_TAB_ROLES) && <Tab value="Booking" label="Booking" />}
            </Tabs>
          </Paper>

          <Paper sx={{ p: 2, minHeight: 320 }}>
            {tab === 'Overview' && (
              <Grid container spacing={3}>
                <Grid item xs={12}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>History with us</Typography>
                  <RelationshipCard agencyId={String(id)} onOpen={openRows} />
                  <Divider sx={{ mt: 2 }} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>Status</Typography>
                  <Field label="Pipeline stage" value={keywordText(a.pipelineStage)} />
                  <Field label="Approval" value={keywordText(a.approvalStatus)} />
                  <Field label="Verification" value={verificationText(a.verificationStatus)} />
                  <Field label="Agreement active" value={yesNo(a.agreementActive)} />
                  <Field label="Agreement expiry" value={a.agreementExpiry ? fmtDate(a.agreementExpiry) : NOT_RECORDED} />
                  <Field label="Agency type" value={a.agencyType === 'company' ? 'Company' : a.agencyType === 'freelance' ? 'Freelance' : keywordText(a.agencyType)} />
                  <Field label="Commission rate" value={a.commissionRatePct != null ? `${a.commissionRatePct}% (contract)` : a.agencyType ? 'Company default' : 'Not set'} />
                  <Field label="Agency score" value={scoreText(a.agencyScoreNum, a.agencyScore)} />
                  <Field label="Level" value={textOrMissing(a.level)} />
                  <Field label="Tier" value={keywordText(a.tier)} />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>Profile</Typography>
                  <Field label="Office type" value={a.officeType ? (OFFICE_LABEL[a.officeType] ?? keywordText(a.officeType)) : (a.physicalOffice != null ? `${yesNo(a.physicalOffice)} (physical)` : NOT_RECORDED)} />
                  <Field label="Sells our projects" value={yesNo(a.sellsOurProjects)} />
                  <Field label="Advertises us" value={yesNo(a.advertisesOurProjects)} />
                  <Field label="Paid ads" value={yesNo(a.paidAds)} />
                  <Field label="Sales agents" value={countText(a.numSalesAgents)} />
                  <Field label="Zone" value={textOrMissing(a.zone)} />
                  <Field label="Province" value={textOrMissing(a.province)} />
                  <Field label="Address" value={textOrMissing(a.address)} />
                </Grid>
                {a.note && (
                  <Grid item xs={12}>
                    <Divider sx={{ mb: 1 }} />
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>Note</Typography>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{a.note}</Typography>
                  </Grid>
                )}
              </Grid>
            )}

            {/* A task can be raised on this agency from EVERY tab (owner, 2026-11-26: "each section ...
                we can add activities to there like task"). Adding one remounts the tab, so the Tasks
                tab and the timeline show it at once. */}
            {tab !== 'Overview' && (
              <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1.5 }}>
                <Button size="small" variant="outlined" startIcon={<AddTaskRoundedIcon />} onClick={() => setTaskOpen(true)}>
                  Add task
                </Button>
              </Stack>
            )}
            <Box key={tabKey}>
            {tab === 'Visits' && <AgencyVisitsTab agencyId={String(id)} />}
            {/* Keyed by the pre-selected kinds: the timeline reads them once, when it mounts. */}
            {tab === 'Activity' && <AgencyTimeline key={(timelineTypes ?? []).join(',')} agencyId={String(id)} initialTypes={timelineTypes} />}
            {tab === 'Leads & Deals' && <AgencyLeadsTab agency={a} />}
            {tab === 'Staff' && <AgencyStaffTab agencyId={String(id)} />}
            {tab === 'Tasks' && <AgencyTasksTab agencyId={String(id)} />}
            {tab === 'Expenses' && <AgencyExpensesTab agencyId={String(id)} />}
            {tab === 'Assessments' && <AgencyAssessmentsTab agencyId={String(id)} agencyName={a.name} />}
            {tab === 'Commission' && <AgencyCommissionTab agencyId={String(id)} />}
            {tab === 'Promotions' && <AgencyPromotionsTab agencyId={String(id)} />}
            {tab === 'Documents' && <AgencyDocumentsTab agency={a} />}
            {tab === 'Mango Sales' && <AgencyMangoSalesTab agencyId={String(id)} />}
            {tab === 'Booking' && <AgencyBookingTab agencyId={String(id)} />}
            </Box>
          </Paper>
          <AddTaskDialog open={taskOpen} onClose={() => setTaskOpen(false)} agencyId={String(id)}
            originLabel={a.name} defaultTitle={`Follow up: ${a.name}`} onCreated={() => setTabKey((k) => k + 1)} />
        </Grid>

        {/* Right — Last Visit (computed), then the people, then the agency's own details */}
        <Grid item xs={12} md={4}>
          <Box sx={{ mb: 2 }}>
            <AgencyNotesCard agencyId={String(id)} />
          </Box>
          <Box sx={{ mb: 2 }}>
            <AgencyLastVisitCard agencyId={String(id)} />
          </Box>
          <Box sx={{ mb: 2 }}>
            <AgencyContactsCard agencyId={String(id)} onSeeAll={() => setTab('Staff')} />
          </Box>
          <Paper sx={{ p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>Agency Details</Typography>
            <Stack direction="row" spacing={1} sx={{ my: 1 }}>
              <Tooltip title={a.phone || 'no phone'}><span><IconButton size="small" aria-label="Call agency" disabled={!a.phone} component="a" href={a.phone ? `tel:${a.phone}` : undefined}><PhoneIcon fontSize="small" color={a.phone ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={a.email || 'no email'}><span><IconButton size="small" aria-label="Email agency" disabled={!a.email} component="a" href={a.email ? `mailto:${a.email}` : undefined}><EmailIcon fontSize="small" color={a.email ? 'primary' : 'disabled'} /></IconButton></span></Tooltip>
              {/* #4 P1 / HR-00046 — Open WhatsApp / LINE chat in one click + log the activity */}
              <Tooltip title={(a as any).whatsapp ? 'Open WhatsApp' : 'no WhatsApp'}><span><IconButton size="small" aria-label="Open WhatsApp" disabled={!(a as any).whatsapp} component="a" target="_blank" rel="noreferrer"
                onClick={() => api.post(`/agencies/${a.id}/log-communication`, { channel: 'whatsapp' }).catch(() => {})}
                href={(a as any).whatsapp ? `https://wa.me/${String((a as any).whatsapp).replace(/\D/g, '')}` : undefined}><WhatsAppIcon fontSize="small" sx={{ color: (a as any).whatsapp ? '#25D366' : undefined }} color={(a as any).whatsapp ? undefined : 'disabled'} /></IconButton></span></Tooltip>
              <Tooltip title={(a as any).lineId ? 'Open LINE' : 'no LINE'}><span><IconButton size="small" aria-label="Open LINE" disabled={!(a as any).lineId} component="a" target="_blank" rel="noreferrer"
                onClick={() => api.post(`/agencies/${a.id}/log-communication`, { channel: 'line' }).catch(() => {})}
                href={(a as any).lineId ? `https://line.me/R/ti/p/~${String((a as any).lineId).replace(/^[@~]/, '')}` : undefined}><ChatBubbleIcon fontSize="small" sx={{ color: (a as any).lineId ? '#06C755' : undefined }} color={(a as any).lineId ? undefined : 'disabled'} /></IconButton></span></Tooltip>
            </Stack>
            <Row label="Contact person" value={a.ownerName ?? a.managerName} />
            {sellers.length ? (
              <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>Responsible (sales)</Typography>
                <Stack spacing={0.5} alignItems="flex-end" sx={{ minWidth: 0 }}>
                  {sellers.map((e) => <StaffName key={e.id} name={e.name} employeeId={e.id} variant="caption" bold size={20} />)}
                </Stack>
              </Stack>
            ) : <Row label="Responsible (sales)" value={owners} />}
            <Row label="Phone" value={a.phone} />
            <Row label="Email" value={a.email} />
            <Row label="Tax ID / National ID" value={a.taxId} />
            {a.website && (
              <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary">Website</Typography>
                <Link href={a.website} target="_blank" rel="noreferrer" variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3 }}>Open <OpenInNewIcon sx={{ fontSize: 12 }} /></Link>
              </Stack>
            )}
            {a.locationLink && (
              <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary">Map</Typography>
                <Link href={a.locationLink} target="_blank" rel="noreferrer" variant="caption">View location</Link>
              </Stack>
            )}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}

// ── Leads & Deals owned by this agency ──────────────────────────────────────
// "New lead" opens the shared customer form with this agency already chosen (owner, 2026-11-26:
// add data from the section itself), and the list reloads when it is saved.
function AgencyLeadsTab({ agency }: { agency: { id: string; name: string; code?: string | null } }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<any[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = () => {
    api.get('/customer-leads', { params: { agencyId: agency.id, limit: 200 } })
      .then((r) => setRows(Array.isArray(r.data) ? r.data : (r.data?.items ?? []))).catch(() => setRows([]));
  };
  useEffect(load, [agency.id]);
  const head = (
    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
      <Typography variant="body2" color="text.secondary">{rows?.length ? `${rows.length} customer${rows.length === 1 ? '' : 's'} from this agency` : 'No leads linked to this agency yet.'}</Typography>
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" onClick={() => navigate(`/deals?agencyId=${agency.id}`)}>Deals board</Button>
        <Button size="small" variant="contained" startIcon={<PersonAddAlt1RoundedIcon />} onClick={() => setAdding(true)}>New lead</Button>
      </Stack>
    </Stack>
  );
  const dialog = adding && (
    <CustomerFormDialog presetLeadType="agency" presetAgency={{ id: agency.id, name: agency.name, code: agency.code ?? null }}
      onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />
  );
  if (!rows) return <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
  if (!rows.length) return <>{head}{dialog}</>;
  return (
    <>
    {head}
    <TableContainer sx={{ overflowX: 'auto' }}>
    <Table size="small">
      <TableHead><TableRow sx={{ '& th': { fontWeight: 700 } }}>
        <TableCell>Name</TableCell><TableCell>State</TableCell><TableCell>Stage</TableCell><TableCell>Phone</TableCell>
      </TableRow></TableHead>
      <TableBody>
        {rows.map((l) => (
          <TableRow key={l.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/customers/${l.id}`)}>
            <TableCell><Typography variant="body2" fontWeight={600}>{l.name}</Typography></TableCell>
            <TableCell><Chip size="small" label={l.primaryType ?? 'lead'} /></TableCell>
            <TableCell>{(l.dealStages ?? []).slice(0, 2).map((s: string) => <Chip key={s} size="small" variant="outlined" label={s} sx={{ mr: 0.3 }} />)}</TableCell>
            <TableCell>{l.phone || l.mobile || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </TableContainer>
    {dialog}
    </>
  );
}

// ── Documents (agreement file) ──────────────────────────────────────────────
