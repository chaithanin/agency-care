import { useEffect, useMemo, useState } from 'react';
import AgencyMangoSalesTab from '../components/agency/AgencyMangoSalesTab';
import { useAuth } from '../auth/AuthContext';
import { can } from '../auth/roleAccess';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useBackTo } from '../hooks/useBackTo';
import { usePageState } from '../hooks/usePageState';
import {
  Avatar, Box, Typography, Paper, Stack, Chip, Button, Tabs, Tab, Divider, IconButton, Grid, TableContainer,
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
import LanguageIcon from '@mui/icons-material/Language';
import FacebookIcon from '@mui/icons-material/Facebook';
import InstagramIcon from '@mui/icons-material/Instagram';
import LinkedInIcon from '@mui/icons-material/LinkedIn';
import YouTubeIcon from '@mui/icons-material/YouTube';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import ForumIcon from '@mui/icons-material/Forum';
import LinkIcon from '@mui/icons-material/Link';
import PlaceIcon from '@mui/icons-material/Place';
import AddAgencyDialog from '../components/AddAgencyDialog';
import { useRealtime } from '../realtime/realtime';
import { agencyLinks, mapUrlOf, type LinkKind } from '../utils/agencyLinks';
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
import { AgencyNoteBanner, AgencyNoteChip, AgencyNoteDialog } from '../components/agency/AgencyNote';
import AgencyCommissionTab from '../components/agency/AgencyCommissionTab';
import AgencyBookingTab from '../components/agency/AgencyBookingTab';
import AgencyCustomersBroughtTab from '../components/agency/AgencyCustomersBroughtTab';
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
import RelationshipRecordsDialog, { type OpenFigure } from '../components/agency/RelationshipRecordsDialog';
import type { Figure } from '../utils/relationshipRecords';

const OFFICE_LABEL: Record<string, string> = {
  physical_office: 'Physical Office', booth: 'Booth', non_physical: 'Non-Physical',
};

interface Relationship {
  unitsSold: number; salesValue: number; projects: string[]; dealsWon: number;
  lastSale?: { date: string; basis: 'sold' | 'contract' | 'booking' | 'won'; project: string | null; unit: string | null } | null;
  undatedWon?: number; saleDateBasis?: string;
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
 * we call them" / "task done, and task pending". The definitions are the server's (agency.service
 * `relationship`, relationship.rules) - "They visited us" counts the office visits the Activity tab
 * lists. Task figures are bucketed from the Tasks tab's own list, so the two always agree.
 *
 * Owner, 15 Dec: each card opens the records it counts, with the report text. Eleven of the twelve
 * only switched tab - and a tab is not the figure's list (the Activity tab also holds plans never
 * made, and caps each source) - and "Chats opened" opened nothing. Every card now opens
 * RelationshipRecordsDialog: the rows behind the number (`GET /agencies/:id/relationship/records`,
 * or the Tasks / Commission tabs' own answers for the three counted here), with what was written on
 * each. The tab it used to open is still one button away, under the list.
 */
function RelationshipCard({ agencyId, onOpen, tags }: { agencyId: string; onOpen: OpenRows; tags?: string | null }) {
  const [r, setR] = useState<Relationship | null>(null);
  const [err, setErr] = useState('');
  const [taskRows, setTaskRows] = useState<AgencyTask[] | null>(null);
  const [tasksErr, setTasksErr] = useState(false);
  // The card whose records are open: a step of the history (owner, 2026-12-26), so Back from a record
  // opened out of the list finds it open again. Only the card's name is kept; the rest is today's.
  const [openedFigure, setOpenedFigure] = usePageState<string | null>('agency.figure', null, { step: true });
  useEffect(() => {
    setR(null); setErr('');
    api.get<Relationship>(`/agencies/${agencyId}/relationship`)
      .then((res) => setR(res.data)).catch((e) => setErr(errMsg(e)));
    setTaskRows(null); setTasksErr(false);
    // The Tasks tab's own request: same reader, same scope, same rows.
    api.get<AgencyTask[]>('/tasks', { params: { agencyId } })
      .then((res) => setTaskRows(Array.isArray(res.data) ? res.data : []))
      .catch(() => setTasksErr(true));
  }, [agencyId]);
  const tasks: TaskFigures | null = useMemo(() => (taskRows ? taskFigures(taskRows, businessToday()) : null), [taskRows]);

  if (err) return <Typography variant="caption" color="text.secondary">History unavailable: {err}</Typography>;
  if (!r) return <Typography variant="caption" color="text.disabled">Counting…</Typography>;

  const money = (n: number) => `฿${Math.round(n).toLocaleString()}`;
  const openDeals = r.openDeals ?? 0;
  const visited = r.theyVisitedUsBreakdown;
  const deals = () => onOpen('Activity', ['booking']);
  type Fig = {
    label: string; value: string; hint?: string; warn?: boolean; tip?: string;
    /** Whose records the card lists (relationshipRecords), and the tab it used to open. */
    figure: Figure; tab?: { label: string; go: () => void };
  };
  const raw: Fig[] = [
    {
      label: 'Units sold', value: String(r.unitsSold),
      // A 0 beside deals in progress is not missing data - say so on the figure itself.
      hint: r.unitsSold === 0 && openDeals > 0 ? `None won yet · ${plural(openDeals, 'open deal')}` : 'Won deals only',
      figure: 'won', tab: { label: 'Activity', go: deals },
    },
    { label: 'Sales value', value: money(r.salesValue), hint: 'Won deals, selling price less discount', figure: 'won', tab: { label: 'Activity', go: deals } },
    // The last sale (owner, 2026-12-10: "what is the last sales"). The tooltip says which date it is.
    {
      label: 'Last sale',
      value: r.lastSale ? fmtDate(r.lastSale.date) : r.dealsWon > 0 ? NOT_RECORDED : 'None yet',
      hint: r.lastSale
        ? [r.lastSale.project ?? 'Project not recorded', r.lastSale.unit ? `unit ${r.lastSale.unit}` : null].filter(Boolean).join(' · ')
        : r.dealsWon > 0 ? `${plural(r.dealsWon, 'won deal')} without a date` : 'No won deal',
      tip: r.saleDateBasis,
      figure: 'won', tab: { label: 'Activity', go: deals },
    },
    {
      label: 'Open deals', value: String(openDeals),
      hint: openDealsHint(r, money),
      tip: 'Deals neither won nor lost yet. Rentals are not added to the value.',
      figure: 'open', tab: { label: 'Activity', go: deals },
    },
    // Every customer registered to the agency; the Customers Brought tab also has those from visits, appointments and deals (2026-12-10)
    { label: 'Customers brought', value: String(r.customersBrought), hint: 'Leads registered to this agency', figure: 'customers', tab: { label: 'Customers Brought', go: () => onOpen('Customers Brought') } },
    {
      label: 'They visited us', value: String(r.theyVisitedUs),
      hint: visited
        ? `${plural(visited.officeVisits, 'office visit')}${visited.appointmentsAttended ? ` + ${plural(visited.appointmentsAttended, 'appointment')} attended` : ''}`
        : undefined,
      tip: 'Office visits, plus appointments they attended that have no office visit of their own.',
      figure: 'visitedUs', tab: { label: 'Activity', go: () => onOpen('Activity', ['office_visit', 'appointment']) },
    },
    { label: 'We visited them', value: String(r.visitsWeMade), hint: 'Completed visits, not calls', figure: 'visits', tab: { label: 'Activity', go: () => onOpen('Activity', ['visit']) } },
    {
      label: 'Calls / texts we made', value: String(r.callsWeMade ?? 0),
      // Activities and real phone calls are two lines; the figure is their sum (relationship.rules).
      hint: r.callsWeMadeBreakdown
        ? `${plural(r.callsWeMadeBreakdown.callTextActivities, 'Call / Text activity', 'Call / Text activities')} + ${plural(r.callsWeMadeBreakdown.phoneCalls, 'phone call')}`
        : 'Recorded Call / Text activities',
      tip: r.phoneCallsBasis,
      // the phone calls are half of this figure and have their own kind on the timeline (2026-12-12)
      figure: 'calls', tab: { label: 'Activity', go: () => onOpen('Activity', ['visit', 'phone_call']) },
    },
    // Not on the timeline (it does not show chat clicks): the list is the only place these are.
    { label: 'Chats opened', value: String(r.chatsOpened ?? r.calls), hint: 'LINE and WhatsApp opened from this page', figure: 'chats' },
    {
      label: 'Tasks done', value: tasks ? String(tasks.done) : '—',
      hint: tasksErr ? 'Tasks unavailable' : undefined,
      figure: 'tasksDone', tab: { label: 'Tasks', go: () => onOpen('Tasks') },
    },
    {
      label: 'Tasks pending', value: tasks ? String(tasks.pending) : '—',
      hint: tasksErr ? 'Tasks unavailable' : tasks ? (tasks.overdue ? `${tasks.overdue} overdue` : 'None overdue') : undefined,
      warn: !!tasks?.overdue,
      figure: 'tasksPending', tab: { label: 'Tasks', go: () => onOpen('Tasks') },
    },
    { label: 'Commission', value: money(r.commissionTotal), hint: 'Recorded commission entries', figure: 'commission', tab: { label: 'Commission', go: () => onOpen('Commission') } },
  ];
  // Each card opens its records; a task card waits for the Tasks answer it is counted from.
  const figures = raw.map((f) => ({
    ...f,
    open: (f.figure === 'tasksDone' || f.figure === 'tasksPending') && !taskRows
      ? undefined
      : () => setOpenedFigure(f.figure),
    openLabel: `${f.label}: show the records behind ${f.value}`,
  }));
  const shown = raw.find((f) => f.figure === openedFigure);
  const opened: OpenFigure | null = shown
    ? { figure: shown.figure, label: shown.label, value: shown.value, tabLabel: shown.tab?.label, onTab: shown.tab?.go }
    : null;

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
      {/* Which projects they sold (2026-12-10: a project picked from the list now counts, not only one typed). */}
      {r.dealsWon > 0 && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          Projects sold: {r.projects.length ? r.projects.join(', ') : NOT_RECORDED}
        </Typography>
      )}
      {/* The agency's tags (imported from Venio, edited at the top of the page) - "they tags from venio". */}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
        Tags: {(tags ?? '').split(',').map((x) => x.trim()).filter(Boolean).join(', ') || NOT_RECORDED}
      </Typography>
      <RelationshipRecordsDialog agencyId={agencyId} open={opened} tasks={taskRows} onClose={() => setOpenedFigure(null)} />
    </Box>
  );
}

const TABS = ['Overview', 'Visits', 'Activity', 'Leads & Deals', 'Staff', 'Tasks', 'Expenses',
  'Assessments', 'Commission', 'Promotions', 'Documents'] as const;
type TabName = typeof TABS[number] | 'Mango Sales' | 'Booking' | 'Customers Brought';
const MANGO_SALES_ROLES = ['manager', 'super_admin', 'admin'] as const;
/** Booking quotations carry customers' names - the same roles the server answers. */
const BOOKING_TAB_ROLES = ['manager', 'super_admin', 'admin', 'closer'] as const;

export default function AgencyDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  // the list as it was left — its search, filters, page and place — not a fresh one (2026-12-24)
  const backToAgencies = useBackTo('/agencies');
  const { user } = useAuth();
  const [a, setA] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  // `?tab=Booking` / `?tab=Mango Sales` — a report's number opens the agency on the tab that holds
  // the records behind it (owner, 2026-11-26: "when I click the number it opens the data").
  const [sp] = useSearchParams();
  // The tab is the profile's place: kept for Back, Forward and a reload (owner, 2026-12-26), so a record
  // opened from History and Back finds History again.
  const [tab, setTab] = usePageState<TabName>('agency.tab', () => {
    const t = sp.get('tab');
    if (t === 'Mango Sales' && can(user, MANGO_SALES_ROLES)) return t;
    if (t === 'Booking' && can(user, BOOKING_TAB_ROLES)) return t;
    if (t === 'Customers Brought') return t;
    return t && (TABS as readonly string[]).includes(t) ? (t as TabName) : 'Overview';
  });
  // Timeline kinds pre-selected when a figure opens the Activity tab; a plain tab click clears them.
  const [timelineTypes, setTimelineTypes] = usePageState<string[] | null>('agency.timelineTypes', null);
  const openRows: OpenRows = (t, types) => { setTimelineTypes(types ?? null); setTab(t); };
  const [taskOpen, setTaskOpen] = useState(false);
  const [tabKey, setTabKey] = useState(0);
  // The agency's details and links are edited in the same dialog the agency lists use (2026-12-10).
  const [editDetails, setEditDetails] = useState(false);

  const load = () => {
    setLoading(true); setError('');
    api.get(`/agencies/${id}`).then((r) => setA(r.data)).catch((e) => setError(errMsg(e))).finally(() => setLoading(false));
  };
  useEffect(load, [id]);
  // After an edit: read the agency again without the full-page spinner, so the dialog (and any
  // message it is still showing) is not unmounted under the reader.
  const refresh = () => { api.get(`/agencies/${id}`).then((r) => setA(r.data)).catch(() => undefined); };
  // A seller given or taken off this agency elsewhere shows here without a reload (2026-12-10).
  useRealtime('agencies', (meta) => {
    const ids = (meta as { agencyIds?: string[] } | undefined)?.agencyIds;
    if (!ids || ids.includes(String(id))) refresh();
  });

  if (loading) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (error) return <Box sx={{ p: 2 }}><LoadError what="this agency" error={error} onRetry={load} /></Box>;
  if (!a) return <Box sx={{ p: 4 }}><Typography color="error">Agency not found</Typography></Box>;

  // `assignments[].employee` is the Employee relation (agency.service `get`), so its id is an EMPLOYEE id.
  // Main seller first, then the co-sellers (owner, 2026-12-22; several since 2026-12-28: the server
  // sends them in that order, with `seat`).
  const sellers: { id: string; name: string; seat?: 'main' | 'co' | null }[] = (a.assignments ?? [])
    .filter((x: any) => x.isActive && x.employee?.name)
    .map((x: any) => ({ ...x.employee, seat: x.seat ?? null }));
  const hasCoSellers = sellers.some((e) => e.seat === 'co');
  /*
   * No active assignment = no seller, said as the agency list says it (2026-12-10). This used to fall
   * back to `ownerName` - the agency's OWN owner, a person at the agency - under "Responsible
   * (sales)", so an agency with no seller showed somebody's name here while the list said
   * "Not assigned", and the two screens looked as if they disagreed about the same agency.
   */

  // The agency's website, social media, LINE and group chat as links (utils/agencyLinks), and its map.
  const links = agencyLinks(a);
  const mapUrl = mapUrlOf(a);
  const LINK_ICON: Record<LinkKind, JSX.Element> = {
    website: <LanguageIcon fontSize="small" />,
    facebook: <FacebookIcon fontSize="small" sx={{ color: '#1877F2' }} />,
    instagram: <InstagramIcon fontSize="small" sx={{ color: '#E4405F' }} />,
    tiktok: <MusicNoteIcon fontSize="small" />,
    linkedin: <LinkedInIcon fontSize="small" sx={{ color: '#0A66C2' }} />,
    youtube: <YouTubeIcon fontSize="small" sx={{ color: '#FF0000' }} />,
    lineOa: <ChatBubbleIcon fontSize="small" sx={{ color: '#06C755' }} />,
    lineId: <ChatBubbleIcon fontSize="small" sx={{ color: '#06C755' }} />,
    groupChat: <ForumIcon fontSize="small" sx={{ color: '#06C755' }} />,
    otherSocial: <LinkIcon fontSize="small" />,
  };
  // The personal LINE id already has its own chat button above; it is not repeated among the links.
  const shownLinks = links.filter((l) => l.kind !== 'lineId' && l.url);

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
  const MISSING = new Set([NOT_RECORDED, 'Not scored', 'Not set', 'Not assigned']);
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
        <Tooltip title="Back to agencies"><IconButton size="small" aria-label="Back to agencies" onClick={backToAgencies}><ArrowBackIcon /></IconButton></Tooltip>
        {a.logo
          ? <Avatar src={a.logo} alt={`${a.name} logo`} variant="rounded" sx={{ width: 40, height: 40, bgcolor: 'background.paper', border: 1, borderColor: 'divider' }}><StorefrontIcon /></Avatar>
          : <StorefrontIcon color="primary" />}
        <Typography variant="h5" fontWeight={800}>{a.name}</Typography>
        {a.code && <Chip size="small" variant="outlined" label={a.code} />}
        {a.isFocus && <Chip size="small" color="warning" label="⭐ Focus" />}
        {a.status && <Chip size="small" color={statusColor(a.status)} label={statusLabel(a.status)} />}
        {/* the agency's tags, in front of its data and editable here (2026-11-26) */}
        <AgencyTagsEditor agencyId={String(id)} value={a.tags} onSaved={(next) => setA((x: any) => ({ ...x, tags: next }))} />
        {/* the agency's note, in red (2026-12-10): added here, shown under the name */}
        {!String(a.remark ?? '').trim() && <AgencyNoteChip onClick={() => setNoteOpen(true)} />}
        <Box sx={{ flexGrow: 1 }} />
        {/* this agency's own history first, all agencies one click away */}
        <PageHistoryButton />
        <Button variant="outlined" startIcon={<GridViewIcon />} onClick={() => navigate('/agency-matrix')}>Matrix</Button>
        <Button variant="contained" startIcon={<EditIcon />} onClick={() => navigate(`/agencies/${id}/form`)}>Edit</Button>
      </Stack>
      <AgencyNoteBanner value={a.remark} onEdit={() => setNoteOpen(true)} />
      <AgencyNoteDialog open={noteOpen} agencyId={String(id)} value={a.remark} onClose={() => setNoteOpen(false)}
        onSaved={(next) => setA((x: any) => ({ ...x, remark: next }))} />

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => openRows(v)} variant="scrollable" scrollButtons="auto">
              {TABS.map((t) => <Tab key={t} value={t} label={t} />)}
              {/* Prices, payments and customer names: managers and admins only (owner, 2026-11-20). */}
              {can(user, MANGO_SALES_ROLES) && <Tab value="Mango Sales" label="Mango Sales" />}
              {/* Quotations and units sold, from the Booking system (owner, 2026-11-26). */}
              {can(user, BOOKING_TAB_ROLES) && <Tab value="Booking" label="Booking" />}
              {/* Every customer the agency brought us (owner, 2026-12-10). Whoever may open the agency; another
                  seller's customer shows as a name and dates only (the server decides). */}
              <Tab value="Customers Brought" label="Customers Brought" />
            </Tabs>
          </Paper>

          <Paper sx={{ p: 2, minHeight: 320 }}>
            {tab === 'Overview' && (
              <Grid container spacing={3}>
                <Grid item xs={12}>
                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>History with us</Typography>
                  <RelationshipCard agencyId={String(id)} onOpen={openRows} tags={a.tags} />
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
                  <Field label="Online agency" value={yesNo(a.isOnline)} />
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
            {tab === 'Activity' && <AgencyTimeline key={(timelineTypes ?? []).join(',')} agencyId={String(id)} initialTypes={timelineTypes ?? undefined} />}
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
            {tab === 'Customers Brought' && <AgencyCustomersBroughtTab agencyId={String(id)} />}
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
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Typography variant="subtitle2" fontWeight={700}>Agency Details</Typography>
              <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={() => setEditDetails(true)}>Edit details &amp; links</Button>
            </Stack>
            {a.logo && (
              <Box component="img" src={a.logo} alt={`${a.name} logo`}
                sx={{ display: 'block', maxWidth: 160, maxHeight: 80, objectFit: 'contain', my: 1 }} />
            )}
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
            {/* Website, social media, LINE OA and the group chat, one click each (2026-12-10). */}
            {shownLinks.length > 0 && (
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
                {shownLinks.map((l) => (
                  <Tooltip key={l.kind} title={`${l.label}: ${l.value}`}>
                    <IconButton size="small" aria-label={`Open ${l.label}`} component="a" href={l.url ?? undefined} target="_blank" rel="noopener noreferrer"
                      onClick={l.kind === 'lineOa' || l.kind === 'groupChat'
                        ? () => { api.post(`/agencies/${a.id}/log-communication`, { channel: 'line' }).catch(() => {}); }
                        : undefined}>
                      {LINK_ICON[l.kind]}
                    </IconButton>
                  </Tooltip>
                ))}
              </Stack>
            )}
            <Row label="Contact person" value={a.ownerName ?? a.managerName} />
            {/* WeChat (owner, 2026-12-15): set on the agency form; the Activity Plan links it with its logo */}
            <Row label="WeChat" value={(a as any).wechat} />
            {sellers.length ? (
              <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>Responsible (sales)</Typography>
                <Stack spacing={0.5} alignItems="flex-end" sx={{ minWidth: 0 }}>
                  {sellers.map((e) => (
                    <Stack key={e.id} direction="row" spacing={0.5} alignItems="center">
                      <StaffName name={e.name} employeeId={e.id} variant="caption" bold size={20} />
                      {hasCoSellers && e.seat && (
                        <Chip size="small" variant="outlined" label={e.seat === 'main' ? 'Main' : 'Co-seller'} sx={{ height: 18, fontSize: 10 }} />
                      )}
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            ) : <Field label="Responsible (sales)" value="Not assigned" />}
            <Row label="Phone" value={a.phone} />
            <Row label="Email" value={a.email} />
            <Row label="Tax ID / National ID" value={a.taxId} />
            <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>Address</Typography>
              <Box sx={{ textAlign: 'right', minWidth: 0 }}>
                <Typography variant="caption" fontWeight={a.address ? 600 : 400} color={a.address ? undefined : 'text.disabled'}
                  sx={{ wordBreak: 'break-word', fontStyle: a.address ? undefined : 'italic', display: 'block' }}>
                  {a.address || NOT_RECORDED}
                </Typography>
                {mapUrl && (
                  <Link href={mapUrl} target="_blank" rel="noopener noreferrer" variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3 }}>
                    <PlaceIcon sx={{ fontSize: 13 }} /> View on map
                  </Link>
                )}
              </Box>
            </Stack>
            {/* Every link, named, with what was stored - "Not recorded" when there is none. */}
            {links.length ? links.map((l) => (
              <Stack key={l.kind} direction="row" justifyContent="space-between" spacing={1} sx={{ py: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{l.label}</Typography>
                {l.url
                  ? <Link href={l.url} target="_blank" rel="noopener noreferrer" variant="caption"
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.3, wordBreak: 'break-all', textAlign: 'right' }}>
                      {l.value} <OpenInNewIcon sx={{ fontSize: 12 }} />
                    </Link>
                  : <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'right', wordBreak: 'break-word' }}>{l.value}</Typography>}
              </Stack>
            )) : <Field label="Website & social media" value={NOT_RECORDED} />}
          </Paper>
          <AddAgencyDialog open={editDetails} editFor={editDetails ? a : null}
            onClose={() => setEditDetails(false)} onSaved={refresh} />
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
