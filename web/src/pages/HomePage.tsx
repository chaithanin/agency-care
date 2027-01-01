import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import OverdueTasksWidget from '../components/home/OverdueTasksWidget';
import ContentWorkWidget from '../components/home/ContentWorkWidget';
import WeekFigureDialog from '../components/home/WeekFigureDialog';
import DrillDown from '../components/DrillDown';
import { WEEK_FIGURES, weekFigureOf, type WeekFigure } from '../utils/weekFigures';
import {
  Box, Grid, Paper, Stack, Typography, Avatar, Chip, Button, Tabs, Tab,
  Select, MenuItem, FormControl, Badge,
  ToggleButton, ToggleButtonGroup, TextField, Autocomplete, Tooltip,
} from '@mui/material';
import ViewListIcon from '@mui/icons-material/ViewList';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ChatIcon from '@mui/icons-material/ChatBubbleOutline';
import EventIcon from '@mui/icons-material/EventNote';
import HandshakeIcon from '@mui/icons-material/Handshake';
import DescriptionIcon from '@mui/icons-material/Description';
import ReceiptIcon from '@mui/icons-material/ReceiptLong';
import ReportProblemIcon from '@mui/icons-material/ReportProblem';
import PaymentsIcon from '@mui/icons-material/Payments';
import GavelIcon from '@mui/icons-material/Gavel';
import PersonIcon from '@mui/icons-material/PersonOutline';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import EmailIcon from '@mui/icons-material/EmailOutlined';
import TodayIcon from '@mui/icons-material/Today';
import CampaignIcon from '@mui/icons-material/Campaign';
import PhoneInTalkIcon from '@mui/icons-material/PhoneInTalkRounded';
import SmsIcon from '@mui/icons-material/SmsRounded';
import PlaceIcon from '@mui/icons-material/PlaceRounded';
import StorefrontIcon from '@mui/icons-material/StorefrontRounded';
import GroupsIcon from '@mui/icons-material/GroupsRounded';
import BusinessIcon from '@mui/icons-material/BusinessRounded';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import { alpha } from '@mui/material/styles';
import { api, errMsg } from '../api/client';
import FeedDetailDialog from '../components/FeedDetailDialog';
import { ActivityFacts, ActivityFrom, type ActivityFact } from '../components/ActivityFacts';
import PhotoStrip from '../components/PhotoStrip';
import { FeedFiles, useFeedPhotos } from '../components/FeedMedia';
import EmptyState from '../components/EmptyState';
import LoadError from '../components/LoadError';
import { ListSkeleton } from '../components/Skeletons';
import { formatDate } from '../utils/format';
import { businessDaysAgo, businessToday, businessYmd, monthRange } from '../utils/today';
import QuickAccess from '../components/QuickAccess';
import { featureOn, useAuth } from '../auth/AuthContext';
import { ONLINE_FEED_FILTER, feedTypeOf, onlineSourceChoices } from '../utils/onlineFeed';
import { ADMIN_OR_CLOSER_ROLES, ADMIN_ROLES, can } from '../auth/roleAccess';
import { ChannelChip } from '../components/ActivityChannel';
import { usePageState } from '../hooks/usePageState';
import { usePageScope } from '../components/pageBar/PageScope';

function relTime(d?: string) {
  if (!d) return '';
  const diff = Date.now() - new Date(d).getTime();
  const m = Math.round(diff / 60000);
  // "1 hours ago" was on every card in the 2026-11-26 screenshot
  const ago = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (m < 1) return 'just now';
  if (m < 60) return ago(m, 'minute');
  const h = Math.round(m / 60); if (h < 24) return ago(h, 'hour');
  const dd = Math.round(h / 24); if (dd < 30) return ago(dd, 'day');
  return ago(Math.round(dd / 30), 'month');
}

/** "26 Nov, 14:05" — the clock time a manager checks a report against, beside the relative one. */
function clockTime(d?: string) {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
}
const TYPE_ICON: Record<string, any> = { conversation: ChatIcon, deal: HandshakeIcon, task: TaskAltIcon, task_completed: TaskAltIcon, assigned: EventIcon, activity: EventIcon, case: ReportProblemIcon, expense: PaymentsIcon, quotation: DescriptionIcon, announcement: CampaignIcon };
const PRIORITY_COLOR: Record<string, string> = { normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444', critical: '#991B1B' };

/** ตัวย่อชื่อ ใช้ตอนพนักงานยังไม่ได้อัปโหลดรูป */
const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

const RANGE_PRESETS: { label: string; get: () => { from: string; to: string } }[] = [
  { label: 'Today', get: () => ({ from: businessToday(), to: businessToday() }) },
  { label: '7 days', get: () => ({ from: businessDaysAgo(6), to: businessToday() }) },
  { label: 'This month', get: () => monthRange(businessToday()) },
];
// 'Call' and 'Text' are kinds the server filters on: a Call / Text plan once it is recorded, or once
// call-or-text was chosen when it was planned (2026-11-30) — a planned call files under Call
const FEED_FILTERS = ['All', 'Announcement', 'Activity', 'Call', 'Text', 'Visit', 'Task', 'General Note', 'Expense', 'Case', 'Deal', ONLINE_FEED_FILTER];

/**
 * The colour and icon of each kind of feed card (owner, 2026-11-26: a call and a text are not the
 * same activity, and a card should say which at a glance). `kind` comes from the server for plans,
 * reports and check-ins; every other card falls back to its `type`.
 */
const KIND_STYLE: Record<string, { color: string; icon: typeof EventIcon; label?: string }> = {
  call: { color: '#2563EB', icon: PhoneInTalkIcon },
  text: { color: '#7C3AED', icon: SmsIcon },
  call_text: { color: '#4F46E5', icon: PhoneInTalkIcon },
  line: { color: '#06C755', icon: SmsIcon },
  visit: { color: '#059669', icon: PlaceIcon },
  checkin: { color: '#0D9488', icon: PlaceIcon },
  visit_us: { color: '#0891B2', icon: StorefrontIcon },
  bring_customer: { color: '#D97706', icon: GroupsIcon },
  event: { color: '#DB2777', icon: EventIcon },
  plan: { color: '#64748B', icon: EventIcon },
  other: { color: '#64748B', icon: EventIcon },
  announcement: { color: '#0369A1', icon: CampaignIcon, label: 'Announcement' },
  task_completed: { color: '#16A34A', icon: TaskAltIcon, label: 'Task done' },
  assigned: { color: '#EA580C', icon: TaskAltIcon, label: 'Task' },
  booking: { color: '#9333EA', icon: ReceiptIcon, label: 'Booking' },
  deposit: { color: '#9333EA', icon: PaymentsIcon, label: 'Deposit' },
  office_visit: { color: '#0891B2', icon: StorefrontIcon, label: 'Office visit' },
  agency_matrix: { color: '#475569', icon: BusinessIcon, label: 'Agency Matrix' },
  agency: { color: '#475569', icon: BusinessIcon, label: 'Agency' },
  agency_location: { color: '#475569', icon: PlaceIcon, label: 'Agency location' },
  appointment: { color: '#0EA5E9', icon: TodayIcon, label: 'Appointment' },
  customer_lead: { color: '#475569', icon: PersonIcon, label: 'Customer' },
  conversation: { color: '#475569', icon: ChatIcon, label: 'General Note' },
  deal: { color: '#B45309', icon: HandshakeIcon, label: 'Deal' },
  case: { color: '#DC2626', icon: ReportProblemIcon, label: 'Case' },
  expense: { color: '#475569', icon: PaymentsIcon, label: 'Expense' },
  quotation: { color: '#475569', icon: DescriptionIcon, label: 'Quotation' },
  // the "Online leads" view (api home/feed-online.rules.ts)
  online_new: { color: '#DB2777', icon: PersonAddIcon, label: 'New lead' },
  zoho: { color: '#C8202F', icon: PhoneInTalkIcon, label: 'Zoho' },
  facebook: { color: '#1877F2', icon: ChatIcon, label: 'Facebook' },
  instagram: { color: '#C13584', icon: ChatIcon, label: 'Instagram' },
  whatsapp: { color: '#128C7E', icon: ChatIcon, label: 'WhatsApp' },
  respondio: { color: '#2F54EB', icon: ChatIcon, label: 'respond.io' },
  chat: { color: '#475569', icon: ChatIcon, label: 'Chat' },
};

/**
 * What was keyed in, as label and value, and the page it came in on (api home/feed-facts.rules.ts;
 * owner, 2026-12-26: "show what is the activities data information key in ... from which page").
 * The same pieces show them on an agency's History and a customer's notes (components/ActivityFacts).
 */
const FeedFacts = ActivityFacts;
const FeedFrom = ActivityFrom;
type FeedFact = ActivityFact;

/** Who handed out a task or an activity (api home/feed-assigned.rules.ts); absent when nobody can say. */
interface AssignedBy { how: 'person' | 'self' | 'auto' | 'ai'; label: string; name: string | null; photo: string | null }

/**
 * "Assigned by Somchai", "Self-assigned", "Auto-assigned" or "Assigned by AI" on a task or activity
 * card (owner, 2026-12-15). A person shows their face; the system and the AI the icons the Tasks list uses.
 */
function AssignedByChip({ by }: { by: AssignedBy }) {
  const person = by.how === 'person' || by.how === 'self';
  return (
    <Chip size="small" variant="outlined" label={by.label}
      avatar={person ? <Avatar src={by.photo || undefined} alt="">{by.name ? initials(by.name) : ''}</Avatar> : undefined}
      icon={person ? undefined : by.how === 'ai' ? <SmartToyIcon /> : <AutoAwesomeIcon />}
      sx={{ height: 22, fontSize: 12, '& .MuiChip-avatar': { width: 18, height: 18, fontSize: 9 }, '& .MuiChip-icon': { fontSize: 15 } }} />
  );
}

/** The chip on a card: the server's kind when it sent one, else the record type in words. */
function kindOf(p: any): { color: string; icon: typeof EventIcon; label: string } {
  const s = KIND_STYLE[p.kind] ?? KIND_STYLE[p.type] ?? { color: '#64748B', icon: TYPE_ICON[p.type] ?? EventIcon };
  const fallback = String(p.type ?? '').replace(/_/g, ' ');
  return { ...s, label: p.kindLabel ?? s.label ?? (fallback.charAt(0).toUpperCase() + fallback.slice(1)) };
}

// Manager quick actions — access to every module.
// Conversation/Quotation/Sales Order/Case/Contract are per-customer record tabs
// (see CustomerDetailPage TABS) → they open the Customer module with that tab preselected.
const QUICK_MANAGER = [
  { icon: ChatIcon, label: 'General Note', to: '/customers?tab=General%20Note' }, { icon: EventIcon, label: 'Plan', to: '/plans' },
  { icon: HandshakeIcon, label: 'Deal', to: '/deals' }, { icon: DescriptionIcon, label: 'Quotation', to: '/customers?tab=Quotation' },
  { icon: ReceiptIcon, label: 'Sales Order', to: '/customers?tab=Sales Order' }, { icon: ReportProblemIcon, label: 'Case', to: '/customers?tab=Case' },
  { icon: PaymentsIcon, label: 'Expense', to: '/expenses' }, { icon: GavelIcon, label: 'Contract', to: '/customers?tab=Contract' },
  { icon: PersonIcon, label: 'Customer', to: '/customers' }, { icon: TaskAltIcon, label: 'Task', to: '/tasks?tab=tasks' },
  { icon: EmailIcon, label: 'Notifications', to: '/notification-center' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
];
// Sales quick actions — only the menus sales can access (RBAC). Booking became management's on
// 2026-12-09, so its place is the seller's own deals, on the Leads board.
const QUICK_SALES = [
  { icon: EventIcon, label: 'Office Visits', to: '/my-visits' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
  { icon: HandshakeIcon, label: 'Leads', to: '/deals' }, { icon: TaskAltIcon, label: 'Task', to: '/tasks?tab=tasks' },
  { icon: PersonIcon, label: 'Customer', to: '/customers' }, { icon: PaymentsIcon, label: 'Expense', to: '/expenses' },
  { icon: EmailIcon, label: 'Notifications', to: '/notifications' },
];

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // RBAC: quick actions by role — manager/closer see every module, sales see only their own
  const isManager = can(user, ADMIN_OR_CLOSER_ROLES);
  const QUICK = isManager ? QUICK_MANAGER : QUICK_SALES;
  const [perf, setPerf] = useState<any>(null);
  const [overdue, setOverdue] = useState<any[]>([]);
  const [feed, setFeed] = useState<any[]>([]);
  // the cards' private photos, fetched once while the page is open, and the viewer they open in
  const feedPhotos = useFeedPhotos(feed);
  const [feedFilter, setFeedFilter] = usePageState('home.feedType', 'All', { url: 'type' });
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [feedReload, setFeedReload] = useState(0);
  const [feedView, setFeedView] = usePageState<'list' | 'calendar'>('home.feedView', 'list');
  const [feedSearch, setFeedSearch] = usePageState('home.feedQ', '', { url: 'q' });
  // One person's activity, filtered on the server so a quiet person still gets a full feed
  const [feedPerson, setFeedPerson] = usePageState<{ id: string; name: string } | null>('home.feedPerson', null);
  // "Online leads": one of its five sources, '' = all of them
  const [feedSource, setFeedSource] = usePageState('home.feedSource', '');
  const onlineView = feedFilter === ONLINE_FEED_FILTER;
  // respond.io is a managers' feature, and hidden from everybody while it is switched off
  const sourceChoices = onlineSourceChoices(can(user, ADMIN_ROLES) && featureOn(user, 'respondIo'));
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [feedFrom, setFeedFrom] = usePageState('home.feedFrom', '');
  const [feedTo, setFeedTo] = usePageState('home.feedTo', '');
  // the Dates and Seller of the phone bar are the feed's days and person (owner, 2026-12-30)
  usePageScope({
    dates: { value: { from: feedFrom, to: feedTo }, set: (d) => { setFeedFrom(d.from); setFeedTo(d.to); } },
    seller: { people: staff, current: feedPerson?.id ?? null, set: (_id, who) => setFeedPerson(who) },
  });
  const [lbMetric, setLbMetric] = usePageState('home.lbMetric', 'activity');
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [news, setNews] = useState<any[]>([]);
  // The card opened from the feed is a step of the history (owner, 2026-12-26: "if we click click and
  // then want to go back send us to the back page we been"): Back closes it, and Back from a page opened
  // out of it finds it open again.
  const [feedDetailId, setFeedDetailId, setFeedDetailHere] = usePageState<string | null>('home.feedOpen', null, { step: true });
  // A "comment on your activity" notification links here with ?feed=<item>: open that item, where it is.
  const [params, setParams] = useSearchParams();
  const feedParam = params.get('feed');
  useEffect(() => { if (feedParam) setFeedDetailHere(feedParam); }, [feedParam, setFeedDetailHere]);
  const closeFeedDetail = () => {
    setFeedDetailId(null);
    if (feedParam) { const next = new URLSearchParams(params); next.delete('feed'); setParams(next, { replace: true }); }
  };
  // The week's figure that is open lives in the address: Back from a record returns to its list, and
  // Back on the list closes it. Closing steps back over the entry opening it added, when there is one.
  const location = useLocation();
  const weekFigure = weekFigureOf(params.get('week'));
  const openWeek = (f: WeekFigure) => {
    const next = new URLSearchParams(params); next.set('week', f); setParams(next, { state: { weekOpened: true } });
  };
  const closeWeek = () => {
    if ((location.state as { weekOpened?: boolean } | null)?.weekOpened) { navigate(-1); return; }
    const next = new URLSearchParams(params); next.delete('week'); setParams(next, { replace: true });
  };

  const loadOverdue = () => { api.get('/home/overdue').then((r) => setOverdue(r.data ?? [])).catch(() => {}); };
  useEffect(() => {
    api.get('/home/performance-week').then((r) => setPerf(r.data)).catch(() => {});
    loadOverdue();
    api.get('/home/pending-replies').then((r) => setPending(r.data ?? [])).catch(() => {});
    api.get('/announcements', { params: { limit: 5 } }).then((r) => setNews(r.data ?? [])).catch(() => {});
    api.get('/employees/options').then((r) => setStaff(r.data ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    setFeedLoading(true);
    setFeedError('');
    // 'General Note' is the display label for the per-lead 'conversation' record kind
    const params: Record<string, string> = { type: feedTypeOf(feedFilter) };
    if (onlineView && feedSource) params.source = feedSource;
    if (feedFrom) params.from = feedFrom;
    if (feedTo) params.to = feedTo;
    if (feedPerson) params.person = feedPerson.id;
    // มุมมองปฏิทินต้องเห็นทั้งเดือน ไม่ใช่แค่ 40 รายการล่าสุด
    if (feedView === 'calendar') params.limit = '500';
    api.get('/home/feed', { params }).then((r) => setFeed(r.data ?? []))
      .catch((e) => { setFeed([]); setFeedError(errMsg(e)); })
      .finally(() => setFeedLoading(false));
  }, [feedFilter, feedFrom, feedTo, feedView, feedReload, feedPerson, feedSource]);
  useEffect(() => {
    api.get('/home/leaderboard', { params: { metric: lbMetric } }).then((r) => setLeaderboard(r.data ?? [])).catch(() => {});
  }, [lbMetric]);

  // ค้นหลายคำ ทุกคำต้องเจอ — ครอบคลุมชื่อคน/เรื่อง/agency/รายละเอียด
  const feedWords = feedSearch.toLowerCase().split(/\s+/).filter(Boolean);
  const shownFeed = feedWords.length
    ? feed.filter((p: any) => {
        const hay = [p.actor, p.title, p.customerName, p.description, p.type, p.kindLabel, p.assignedBy?.label, p.from, ...(p.details ?? []),
          ...(p.facts ?? []).map((f: FeedFact) => `${f.label} ${f.value}`)].filter(Boolean).join(' ').toLowerCase();
        return feedWords.every((w) => hay.includes(w));
      })
    : feed;

  // A pending reply opens what it is about, and stops being pending (owner, 2026-12-05).
  const openPending = (p: { id: string; link?: string | null }) => {
    api.patch(`/notifications/my/${p.id}/read`).catch(() => {});
    setPending((list) => list.filter((x) => x.id !== p.id));
    if (p.link) navigate(p.link);
  };
  // A leaderboard name shows that person's activity in the feed.
  const feedRef = useRef<HTMLDivElement | null>(null);
  const showPerson = (r: { id: string; name: string }) => {
    setFeedPerson({ id: r.id, name: r.name });
    feedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const perfRows: { key: WeekFigure; icon: typeof ChatIcon }[] = perf ? [
    { key: 'conversation', icon: ChatIcon }, { key: 'activity', icon: EventIcon }, { key: 'newCustomer', icon: PersonIcon },
    { key: 'deal', icon: HandshakeIcon }, { key: 'task', icon: TaskAltIcon },
  ] : [];

  return (
    <Box>
      {/* ── แถบต้อนรับ + ตัวเลขสรุป (เต็มความกว้าง) ──────────────────────────
          เดิมอยู่ในคอลัมน์ซ้ายแคบ ๆ ทำให้การ์ดตัวเลขต้องเลื่อนแนวนอน
          (มือถือเห็น 319px แต่เนื้อหากว้าง 704px) ย้ายมาไว้บนสุดเป็นกริดแทน */}
      <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2 }, mb: 2, borderRadius: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1.5}>
          <Avatar src={(user as { photoUrl?: string } | null)?.photoUrl || undefined}
            sx={{ width: 44, height: 44, fontSize: 16, fontWeight: 700 }}>
            {user?.name?.slice(0, 2).toUpperCase()}
          </Avatar>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography variant="h6" fontWeight={800} noWrap sx={{ lineHeight: 1.2 }}>{user?.name}</Typography>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', textTransform: 'capitalize' }}>
              {(user?.activeRole ?? user?.role ?? '').replace(/_/g, ' ')} · {user?.email}
            </Typography>
          </Box>
        </Stack>
      </Paper>

      <QuickAccess />

      <Grid container spacing={2}>
        {/* LEFT column — บนมือถือให้อยู่หลัง Quick actions */}
        <Grid item xs={12} md={3} sx={{ order: { xs: 2, md: 1 } }}>
          <Paper sx={{ p: 1.5 }}>
            {/* rows open their task; Select ticks several to close or cancel (owner, 2026-12-05) */}
            <OverdueTasksWidget items={overdue} onChanged={loadOverdue} ago={relTime} />
          </Paper>
        </Grid>

        {/* CENTER column — ปุ่มลัดต้องเจอก่อนบนมือถือ จึงดัน order ขึ้นเป็น 1 */}
        <Grid item xs={12} md={6} sx={{ order: { xs: 1, md: 2 } }}>
          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Grid container spacing={1}>
              {QUICK.map((q) => {
                const Icon = q.icon;
                return (
                  <Grid item xs={4} sm={3} key={q.label}>
                    <Button fullWidth onClick={() => navigate(q.to)}
                      sx={{
                        flexDirection: 'column', textTransform: 'none', color: 'text.primary',
                        borderRadius: 2, py: 1.25, minHeight: 68, gap: 0.3,
                        '&:hover': { bgcolor: 'action.hover' },
                      }}>
                      <Icon color="primary" />
                      <Typography variant="caption" sx={{ lineHeight: 1.2, textAlign: 'center' }}>{q.label}</Typography>
                    </Button>
                  </Grid>
                );
              })}
            </Grid>
          </Paper>

          <Paper sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <CampaignIcon color="primary" /><Typography variant="subtitle2" fontWeight={700}>Announcement</Typography>
                {news.some((n) => !n.isRead) && <Chip size="small" color="error" label={`${news.filter((n) => !n.isRead).length} new`} sx={{ height: 18, fontSize: 10 }} />}
              </Stack>
              <Button size="small" onClick={() => navigate('/news')}>See All</Button>
            </Stack>
            {news.length === 0 ? (
              <Typography variant="body2" color="text.secondary">No announcements yet.</Typography>
            ) : (
              <Stack spacing={1}>
                {news.slice(0, 4).map((n) => (
                  <Paper key={n.id} variant="outlined" onClick={() => navigate(`/news?id=${n.id}`)}
                    sx={{
                      p: 1, cursor: 'pointer', borderLeft: 3,
                      borderLeftColor: PRIORITY_COLOR[n.priority] ?? 'primary.main',
                      '&:hover': { bgcolor: 'action.hover' },
                    }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Typography variant="body2" fontWeight={n.isRead ? 500 : 700} noWrap>
                        {n.isPinned ? '📌 ' : ''}{n.title}
                      </Typography>
                      <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }}>{relTime(n.publishedAt)}</Typography>
                    </Stack>
                    {n.summary && <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{n.summary}</Typography>}
                  </Paper>
                ))}
              </Stack>
            )}
          </Paper>

          {/* Activity feed */}
          <Paper sx={{ p: 1.5 }} ref={feedRef}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
              <Typography variant="subtitle2" fontWeight={700}>Activity Feed</Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <ToggleButtonGroup size="small" exclusive value={feedView}
                  onChange={(_, v) => v && setFeedView(v)}>
                  <ToggleButton value="list" sx={{ px: 1 }} aria-label="List view"><ViewListIcon sx={{ fontSize: 18 }} /></ToggleButton>
                  <ToggleButton value="calendar" sx={{ px: 1 }} aria-label="Calendar view"><CalendarMonthIcon sx={{ fontSize: 18 }} /></ToggleButton>
                </ToggleButtonGroup>
                <FormControl size="small"><Select value={feedFilter} onChange={(e) => setFeedFilter(e.target.value)} sx={{ minWidth: 120 }}>
                  {FEED_FILTERS.map((f) => <MenuItem key={f} value={f}>{f}</MenuItem>)}
                </Select></FormControl>
              </Stack>
            </Stack>

            {/* ค้นหา + ช่วงวันที่ */}
            <Stack direction="row" spacing={1} alignItems="center" mb={1.5} flexWrap="wrap" useFlexGap>
              <Autocomplete size="small" options={staff} value={feedPerson}
                onChange={(_, v) => setFeedPerson(v)}
                getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
                renderInput={(params) => <TextField {...params} label="Person" placeholder="Everyone" />}
                sx={{ width: 200 }} />
              <TextField size="small" placeholder="Search — person / agency / detail" value={feedSearch}
                onChange={(e) => setFeedSearch(e.target.value)} sx={{ minWidth: 240, flex: 1 }} />
              <TextField type="date" size="small" label="From" value={feedFrom} InputLabelProps={{ shrink: true }}
                onChange={(e) => setFeedFrom(e.target.value)} sx={{ width: 155 }} />
              <TextField type="date" size="small" label="To" value={feedTo} InputLabelProps={{ shrink: true }}
                onChange={(e) => setFeedTo(e.target.value)} sx={{ width: 155 }} />
              {RANGE_PRESETS.map((r) => (
                <Chip key={r.label} size="small" label={r.label} variant="outlined"
                  onClick={() => { const v = r.get(); setFeedFrom(v.from); setFeedTo(v.to); }} />
              ))}
              {(feedFrom || feedTo) && (
                <Chip size="small" color="primary" label="Clear dates"
                  onDelete={() => { setFeedFrom(''); setFeedTo(''); }}
                  onClick={() => { setFeedFrom(''); setFeedTo(''); }} />
              )}
            </Stack>
            {onlineView && (
              <Stack direction="row" spacing={1} alignItems="center" mb={1.5} flexWrap="wrap" useFlexGap>
                <Chip size="small" label="All sources" color={feedSource ? 'default' : 'primary'} variant={feedSource ? 'outlined' : 'filled'}
                  onClick={() => setFeedSource('')} />
                {sourceChoices.map((s) => (
                  <Chip key={s.key} size="small" label={s.label} color={feedSource === s.key ? 'primary' : 'default'}
                    variant={feedSource === s.key ? 'filled' : 'outlined'} onClick={() => setFeedSource(s.key)} />
                ))}
                {!feedFrom && !feedTo && <Typography variant="caption" color="text.secondary">Last 30 days. Pick dates to see further back.</Typography>}
              </Stack>
            )}
            {feedLoading ? <ListSkeleton rows={5} />
              : feedError ? <LoadError what="the activity feed" error={feedError} compact onRetry={() => setFeedReload((n) => n + 1)} />
              : feedView === 'calendar' ? (
                <FeedCalendar
                  posts={shownFeed}
                  month={feedFrom || feedTo || businessToday()}
                  onPickDay={(d) => { setFeedFrom(d); setFeedTo(d); setFeedView('list'); }}
                />
              )
              : shownFeed.length === 0 ? (
                feedWords.length || feedFrom || feedTo || feedFilter !== 'All'
                  ? <EmptyState title="No matching activity" message="Try different search words, another type, or clear the dates." />
                  : <EmptyState title="No activity yet" message="Notes, tasks, deals and visits from your team will show up here." />
              )
              : (
                <Stack spacing={1.5}>
                  {shownFeed.map((p) => {
                    const k = kindOf(p);
                    const Icon = k.icon;
                    const isAnn = p.type === 'announcement';
                    const accent = isAnn && (p.status === 'critical' || p.status === 'urgent') ? '#DC2626' : k.color;
                    return (
                      <Paper key={p.id} variant="outlined"
                        onClick={() => (p.link ? navigate(p.link) : setFeedDetailId(p.id))}
                        sx={{
                          p: { xs: 1.5, sm: 2 }, cursor: 'pointer', borderRadius: 2,
                          // the kind's colour down the left edge: a column of calls reads differently from a column of visits
                          borderLeft: 4, borderLeftColor: accent,
                          transition: 'border-color .15s, box-shadow .15s',
                          '&:hover': { boxShadow: 2 },
                        }}>
                        <Stack direction="row" spacing={{ xs: 1.5, sm: 2 }} alignItems="flex-start">
                          {/* the person, large enough to recognise; the small badge is what they did */}
                          <Badge
                            overlap="circular"
                            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                            badgeContent={
                              <Box sx={{
                                bgcolor: accent, borderRadius: '50%', p: '4px', display: 'flex',
                                border: '2px solid', borderColor: 'background.paper',
                              }}>
                                <Icon sx={{ fontSize: 14, color: '#fff' }} />
                              </Box>
                            }>
                            <Avatar src={p.actorPhoto || undefined}
                              sx={{ width: { xs: 48, sm: 60 }, height: { xs: 48, sm: 60 }, bgcolor: alpha(accent, 0.15), color: accent, fontSize: 18, fontWeight: 700 }}>
                              {p.actor ? initials(p.actor) : <Icon />}
                            </Avatar>
                          </Badge>
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                                <Typography variant="subtitle1" fontWeight={700} sx={{ lineHeight: 1.3 }}>{p.actor ?? 'System'}</Typography>
                                <Chip size="small" icon={<Icon sx={{ fontSize: '15px !important', color: `${accent} !important` }} />} label={k.label}
                                  sx={{ height: 22, fontWeight: 700, fontSize: 12, color: accent, bgcolor: alpha(accent, 0.1), border: 'none' }} />
                                {/* how it was done (#29); a General Note's channel is its title */}
                                {p.type !== 'conversation' && <ChannelChip channel={p.channel} />}
                                {(p.count ?? 1) > 1 && (
                                  <Chip size="small" variant="outlined" label={`${p.count} updates`} sx={{ height: 20, fontSize: 11 }} />
                                )}
                                {/* who handed it out; nothing when the record cannot say (a plan from before 12 Dec) */}
                                {p.assignedBy && <AssignedByChip by={p.assignedBy} />}
                              </Stack>
                              <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', whiteSpace: 'nowrap', fontWeight: 600 }}>{clockTime(p.occurredAt)}</Typography>
                                <Typography variant="caption" color="text.disabled" sx={{ display: 'block', whiteSpace: 'nowrap' }}>{relTime(p.occurredAt)}</Typography>
                              </Box>
                            </Stack>

                            <Typography variant="body1" fontWeight={600} sx={{ mt: 0.5, lineHeight: 1.35, overflowWrap: 'anywhere' }}>{p.title}</Typography>
                            <FeedFrom from={p.from} />

                            {p.customerName && (
                              <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.5, minWidth: 0 }}>
                                <BusinessIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                                <Typography variant="body2" fontWeight={600} color="primary.main" noWrap>{p.customerName}</Typography>
                                {p.status && <Chip size="small" label={String(p.status).replace(/_/g, ' ')} sx={{ height: 18, fontSize: 10, textTransform: 'capitalize' }} />}
                              </Stack>
                            )}
                            {!p.customerName && p.status && <Chip size="small" label={String(p.status).replace(/_/g, ' ')} sx={{ mt: 0.5, height: 18, fontSize: 10, textTransform: 'capitalize' }} />}
                            <FeedFacts facts={p.facts} />

                            {Array.isArray(p.details) && p.details.length > 0 && (
                              <Box component="ul" sx={{ m: 0, mt: 0.75, pl: 2.5, color: 'text.secondary' }}>
                                {p.details.map((d: string, i: number) => (
                                  <Typography key={i} component="li" variant="body2" sx={{ lineHeight: 1.5 }}>{d}</Typography>
                                ))}
                              </Box>
                            )}
                            {p.description && (
                              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, whiteSpace: 'pre-line', display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.description}</Typography>
                            )}
                            <PhotoStrip photos={p.photos} label={p.title} size={96} wrap
                              resolve={feedPhotos.resolve} onOpen={(i) => feedPhotos.open(p.id, i)} />
                            <FeedFiles files={p.files} />
                          </Box>
                        </Stack>
                      </Paper>
                    );
                  })}
                </Stack>
              )}
          </Paper>
        </Grid>

        {/* RIGHT column */}
        <Grid item xs={12} md={3} sx={{ order: { xs: 3, md: 3 } }}>
          {/* the Content Planner's work for today, for the marketing team and managers (owner, 2026-12-31) */}
          <ContentWorkWidget />
          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>Pending Replies <Badge badgeContent={pending.length} color="error" sx={{ ml: 1 }} /></Typography>
            </Stack>
            {pending.length === 0 ? <Typography variant="caption" color="text.secondary">None</Typography>
              : pending.slice(0, 5).map((p) => (
                <Tooltip key={p.id} title={p.body || ''} placement="left">
                  <Typography variant="body2" noWrap role="button" tabIndex={0}
                    onClick={() => openPending(p)} onKeyDown={(e) => { if (e.key === 'Enter') openPending(p); }}
                    sx={{ py: 0.3, cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'action.hover' } }}>📩 {p.title}</Typography>
                </Tooltip>
              ))}
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Your Performance This Week</Typography>
            <Stack>
              {perfRows.map(({ key, icon: Icon }) => (
                <DrillDown key={key} onClick={() => openWeek(key)} label={`${WEEK_FIGURES[key].label}: ${perf[key] ?? 0}. Show the list`}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ py: { xs: 1, md: 0.5 } }}>
                    <Stack direction="row" spacing={1} alignItems="center"><Icon fontSize="small" color="action" /><Typography variant="body2">{WEEK_FIGURES[key].label}</Typography></Stack>
                    <Stack direction="row" alignItems="center">
                      <Typography variant="body2" fontWeight={800}>{perf[key] ?? 0}</Typography>
                      <ChevronRightIcon fontSize="small" color="disabled" />
                    </Stack>
                  </Stack>
                </DrillDown>
              ))}
            </Stack>
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Leaderboard</Typography>
            <Tabs value={lbMetric} onChange={(_, v) => setLbMetric(v)} variant="scrollable" scrollButtons="auto" sx={{ minHeight: 32, mb: 1, '& .MuiTab-root': { minHeight: 32, p: 0.5, fontSize: 11 } }}>
              <Tab value="conversation" label="General Note" /><Tab value="activity" label="Activity" /><Tab value="closed" label="% Closed" /><Tab value="won" label="Won Deal" />
            </Tabs>
            <Stack spacing={0.5}>
              {leaderboard.slice(0, 8).map((r) => (
                <Stack key={r.id} direction="row" alignItems="center" spacing={1} role="button" tabIndex={0}
                  title={`Show ${r.name}'s activity`} onClick={() => showPerson(r)}
                  onKeyDown={(e) => { if (e.key === 'Enter') showPerson(r); }}
                  sx={{ p: 0.5, borderRadius: 1, cursor: 'pointer', bgcolor: r.isMe ? 'primary.main' : 'transparent', color: r.isMe ? '#fff' : 'inherit', '&:hover': { opacity: 0.85, bgcolor: r.isMe ? 'primary.dark' : 'action.hover' } }}>
                  <Typography variant="caption" fontWeight={700} sx={{ width: 20 }}>{r.rank}</Typography>
                  <Avatar src={r.photoUrl || undefined} sx={{ width: 24, height: 24, fontSize: 10 }}>{r.name?.slice(0, 2).toUpperCase()}</Avatar>
                  <Typography variant="body2" sx={{ flex: 1 }} noWrap>{r.name}</Typography>
                  <Typography variant="body2" fontWeight={800}>{r.score}{lbMetric === 'closed' ? '%' : ''}</Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>


        </Grid>
      </Grid>
      <FeedDetailDialog feedId={feedDetailId} onClose={closeFeedDetail} />
      {feedPhotos.viewer}
      <WeekFigureDialog figure={weekFigure} onClose={closeWeek} />

    </Box>
  );
}

/**
 * มุมมองปฏิทินของ Activity Feed — นับงานรายวันในเดือนนั้น
 * คลิกวันไหน = กรอง feed เหลือวันนั้นแล้วสลับกลับเป็น list
 */
function FeedCalendar({ posts, month, onPickDay }: {
  posts: any[]; month: string; onPickDay: (day: string) => void;
}) {
  const [cursor, setCursor] = useState(() => {
    const d = month ? new Date(`${month}T00:00:00`) : new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const byDay = new Map<string, any[]>();
  for (const p of posts) {
    if (!p.occurredAt) continue;
    const k = businessYmd(p.occurredAt);
    byDay.set(k, [...(byDay.get(k) ?? []), p]);
  }

  const year = cursor.getFullYear();
  const mon = cursor.getMonth();
  const first = new Date(year, mon, 1);
  const daysInMonth = new Date(year, mon + 1, 0).getDate();
  const startPad = first.getDay(); // 0 = Sunday
  const cells: (number | null)[] = [
    ...Array.from({ length: startPad }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const today = businessToday();
  const monthTotal = [...byDay.entries()]
    .filter(([k]) => k.startsWith(`${year}-${String(mon + 1).padStart(2, '0')}`))
    .reduce((s, [, v]) => s + v.length, 0);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Button size="small" onClick={() => setCursor(new Date(year, mon - 1, 1))} aria-label="Previous month">‹</Button>
        <Typography variant="body2" fontWeight={700}>
          {formatDate(first, { month: 'long', year: 'numeric' })}
          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
            {monthTotal} activities
          </Typography>
        </Typography>
        <Button size="small" onClick={() => setCursor(new Date(year, mon + 1, 1))} aria-label="Next month">›</Button>
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <Typography key={i} variant="caption" color="text.secondary" align="center" sx={{ fontWeight: 700 }}>{d}</Typography>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <Box key={`pad-${i}`} />;
          const key = `${year}-${String(mon + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const items = byDay.get(key) ?? [];
          const isToday = key === today;
          return (
            <Paper
              key={key}
              variant="outlined"
              onClick={items.length ? () => onPickDay(key) : undefined}
              sx={{
                minHeight: 54, p: 0.5, display: 'flex', flexDirection: 'column', alignItems: 'center',
                justifyContent: 'flex-start', gap: 0.3,
                ...(isToday ? { borderColor: 'primary.main', borderWidth: 2 } : {}),
                ...(items.length ? { cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } } : { opacity: 0.55 }),
              }}>
              <Typography variant="caption" fontWeight={isToday ? 800 : 500}>{day}</Typography>
              {items.length > 0 && (
                <>
                  <Chip size="small" label={items.length}
                    sx={{ height: 16, fontSize: 10, '& .MuiChip-label': { px: 0.6 } }}
                    color={items.length >= 10 ? 'error' : items.length >= 4 ? 'warning' : 'primary'} />
                  <Stack direction="row" spacing={0.2}>
                    {[...new Set(items.map((x: any) => x.actor).filter(Boolean))].slice(0, 3).map((name: any) => {
                      const photo = items.find((x: any) => x.actor === name)?.actorPhoto;
                      return <Avatar key={name} src={photo || undefined} sx={{ width: 12, height: 12, fontSize: 7 }}>{initials(name)}</Avatar>;
                    })}
                  </Stack>
                </>
              )}
            </Paper>
          );
        })}
      </Box>
      <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 1, textAlign: 'center' }}>
        Tap a day to see its activities
      </Typography>
    </Box>
  );
}
