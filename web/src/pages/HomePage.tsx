import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Grid, Paper, Stack, Typography, Avatar, Chip, Button, Divider, Tabs, Tab,
  Select, MenuItem, FormControl, CircularProgress, Badge,
  ToggleButton, ToggleButtonGroup, TextField,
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
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import EmailIcon from '@mui/icons-material/EmailOutlined';
import TodayIcon from '@mui/icons-material/Today';
import CampaignIcon from '@mui/icons-material/Campaign';
import { api } from '../api/client';
import FeedDetailDialog from '../components/FeedDetailDialog';
import QuickAccess from '../components/QuickAccess';
import { useAuth } from '../auth/AuthContext';

function relTime(d?: string) {
  if (!d) return '';
  const diff = Date.now() - new Date(d).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hours ago`;
  const dd = Math.round(h / 24); if (dd < 30) return `${dd} days ago`;
  return `${Math.round(dd / 30)} months ago`;
}
const TYPE_ICON: Record<string, any> = { conversation: ChatIcon, deal: HandshakeIcon, task: TaskAltIcon, task_completed: TaskAltIcon, assigned: EventIcon, activity: EventIcon, case: ReportProblemIcon, expense: PaymentsIcon, quotation: DescriptionIcon, announcement: CampaignIcon };
const PRIORITY_COLOR: Record<string, string> = { normal: '#0369A1', important: '#F59E0B', urgent: '#EF4444', critical: '#991B1B' };

/** ตัวย่อชื่อ ใช้ตอนพนักงานยังไม่ได้อัปโหลดรูป */
const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

const ymd = (d: Date) => d.toLocaleDateString('sv-SE');
const RANGE_PRESETS: { label: string; get: () => { from: string; to: string } }[] = [
  { label: 'Today', get: () => ({ from: ymd(new Date()), to: ymd(new Date()) }) },
  { label: '7 days', get: () => ({ from: ymd(new Date(Date.now() - 6 * 86400000)), to: ymd(new Date()) }) },
  { label: 'This month', get: () => {
    const n = new Date();
    return { from: ymd(new Date(n.getFullYear(), n.getMonth(), 1)), to: ymd(new Date(n.getFullYear(), n.getMonth() + 1, 0)) };
  } },
];
const FEED_FILTERS = ['All', 'Announcement', 'Activity', 'Task', 'General Note', 'Expense', 'Case', 'Deal'];

// Manager quick actions — access to every module.
// Conversation/Quotation/Sales Order/Case/Contract are per-customer record tabs
// (see CustomerDetailPage TABS) → they open the Customer module with that tab preselected.
const QUICK_MANAGER = [
  { icon: ChatIcon, label: 'General Note', to: '/customers?tab=General%20Note' }, { icon: EventIcon, label: 'Plan', to: '/plans' },
  { icon: HandshakeIcon, label: 'Deal', to: '/deals' }, { icon: DescriptionIcon, label: 'Quotation', to: '/customers?tab=Quotation' },
  { icon: ReceiptIcon, label: 'Sales Order', to: '/customers?tab=Sales Order' }, { icon: ReportProblemIcon, label: 'Case', to: '/customers?tab=Case' },
  { icon: PaymentsIcon, label: 'Expense', to: '/expenses' }, { icon: GavelIcon, label: 'Contract', to: '/customers?tab=Contract' },
  { icon: PersonIcon, label: 'Customer', to: '/customers' }, { icon: TaskAltIcon, label: 'Task', to: '/tasks' },
  { icon: EmailIcon, label: 'Notifications', to: '/notification-center' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
];
// Sales quick actions — only the menus sales can access (RBAC)
const QUICK_SALES = [
  { icon: EventIcon, label: 'Office Visits', to: '/my-visits' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
  { icon: ReceiptIcon, label: 'Booking', to: '/bookings' }, { icon: TaskAltIcon, label: 'Task', to: '/tasks' },
  { icon: PersonIcon, label: 'Customer', to: '/customers' }, { icon: PaymentsIcon, label: 'Expense', to: '/expenses' },
  { icon: EmailIcon, label: 'Notifications', to: '/notifications' },
];

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  // RBAC: quick actions by role — manager/closer see every module, sales see only their own
  const isManager = ['manager', 'super_admin', 'admin', 'closer'].includes(user?.activeRole ?? user?.role ?? '');
  const QUICK = isManager ? QUICK_MANAGER : QUICK_SALES;
  const [summary, setSummary] = useState<any>(null);
  const [perf, setPerf] = useState<any>(null);
  const [overdue, setOverdue] = useState<any[]>([]);
  const [feed, setFeed] = useState<any[]>([]);
  const [feedFilter, setFeedFilter] = useState('All');
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedView, setFeedView] = useState<'list' | 'calendar'>('list');
  const [feedSearch, setFeedSearch] = useState('');
  const [feedFrom, setFeedFrom] = useState('');
  const [feedTo, setFeedTo] = useState('');
  const [lbMetric, setLbMetric] = useState('activity');
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [news, setNews] = useState<any[]>([]);
  const [feedDetailId, setFeedDetailId] = useState<string | null>(null);

  useEffect(() => {
    api.get('/home/summary').then((r) => setSummary(r.data)).catch(() => {});
    api.get('/home/performance-week').then((r) => setPerf(r.data)).catch(() => {});
    api.get('/home/overdue').then((r) => setOverdue(r.data ?? [])).catch(() => {});
    api.get('/home/pending-replies').then((r) => setPending(r.data ?? [])).catch(() => {});
    api.get('/announcements', { params: { limit: 5 } }).then((r) => setNews(r.data ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    setFeedLoading(true);
    // 'General Note' is the display label for the per-lead 'conversation' record kind
    const params: Record<string, string> = { type: feedFilter === 'General Note' ? 'conversation' : feedFilter.toLowerCase() };
    if (feedFrom) params.from = feedFrom;
    if (feedTo) params.to = feedTo;
    // มุมมองปฏิทินต้องเห็นทั้งเดือน ไม่ใช่แค่ 40 รายการล่าสุด
    if (feedView === 'calendar') params.limit = '500';
    api.get('/home/feed', { params }).then((r) => setFeed(r.data ?? [])).catch(() => {}).finally(() => setFeedLoading(false));
  }, [feedFilter, feedFrom, feedTo, feedView]);
  useEffect(() => {
    api.get('/home/leaderboard', { params: { metric: lbMetric } }).then((r) => setLeaderboard(r.data ?? [])).catch(() => {});
  }, [lbMetric]);

  // ค้นหลายคำ ทุกคำต้องเจอ — ครอบคลุมชื่อคน/เรื่อง/agency/รายละเอียด
  const feedWords = feedSearch.toLowerCase().split(/\s+/).filter(Boolean);
  const shownFeed = feedWords.length
    ? feed.filter((p: any) => {
        const hay = [p.actor, p.title, p.customerName, p.description, p.type].filter(Boolean).join(' ').toLowerCase();
        return feedWords.every((w) => hay.includes(w));
      })
    : feed;

  const summaryCards = summary ? [
    { l: 'Visit', v: summary.visit, c: '#0ea5e9' }, { l: 'New Leads', v: summary.newLeads, c: '#6366f1' },
    { l: 'Won Deals', v: summary.wonDeals, c: '#10b981' }, { l: 'Completed Order', v: `THB ${(summary.completedOrder || 0).toLocaleString()}`, c: '#22c55e' },
    { l: 'Total Case', v: summary.totalCase, c: '#eab308' }, { l: 'Sent Quotation', v: summary.sentQuotation, c: '#a855f7' },
  ] : [];
  const perfRows = perf ? [
    { icon: ChatIcon, l: 'General Note', v: perf.conversation }, { icon: EventIcon, l: 'Activity', v: perf.activity },
    { icon: PersonIcon, l: 'New Customer', v: perf.newCustomer }, { icon: HandshakeIcon, l: 'Deal', v: perf.deal }, { icon: TaskAltIcon, l: 'Task', v: perf.task },
  ] : [];

  return (
    <Box>
      {/* ── แถบต้อนรับ + ตัวเลขสรุป (เต็มความกว้าง) ──────────────────────────
          เดิมอยู่ในคอลัมน์ซ้ายแคบ ๆ ทำให้การ์ดตัวเลขต้องเลื่อนแนวนอน
          (มือถือเห็น 319px แต่เนื้อหากว้าง 704px) ย้ายมาไว้บนสุดเป็นกริดแทน */}
      <Paper variant="outlined" sx={{ p: { xs: 1.5, md: 2 }, mb: 2, borderRadius: 2 }}>
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: summaryCards.length ? 2 : 0 }}>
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

        {summaryCards.length > 0 && (
          <Grid container spacing={1}>
            {summaryCards.map((s) => (
              <Grid item xs={6} sm={4} lg={2} key={s.l}>
                <Box sx={{
                  p: 1.25, borderRadius: 2, height: '100%',
                  color: '#fff', background: `linear-gradient(135deg, ${s.c}, ${s.c}CC)`,
                }}>
                  <Typography variant="caption" sx={{ opacity: 0.92, display: 'block', lineHeight: 1.3 }} noWrap>{s.l}</Typography>
                  <Typography fontWeight={800} sx={{ fontSize: { xs: 18, md: 20 }, lineHeight: 1.25 }} noWrap>
                    {s.v ?? 0}
                  </Typography>
                </Box>
              </Grid>
            ))}
          </Grid>
        )}
      </Paper>

      <QuickAccess />

      <Grid container spacing={2}>
        {/* LEFT column — บนมือถือให้อยู่หลัง Quick actions */}
        <Grid item xs={12} md={3} sx={{ order: { xs: 2, md: 1 } }}>
          <Paper sx={{ p: 1.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>Overdue Tasks <Chip size="small" color="error" label={overdue.length} /></Typography>
              <Button size="small" onClick={() => navigate('/tasks')}>See All</Button>
            </Stack>
            <Stack spacing={1}>
              {overdue.length === 0 && <Typography variant="caption" color="text.secondary">No overdue tasks</Typography>}
              {overdue.slice(0, 6).map((t) => (
                <Box key={t.id}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600} noWrap>{t.title}</Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>{t.customerName}</Typography>
                    </Box>
                    <Typography variant="caption" color="error" sx={{ whiteSpace: 'nowrap' }}>⏰ {relTime(t.dueDate)}</Typography>
                  </Stack>
                  <Divider sx={{ mt: 1 }} />
                </Box>
              ))}
            </Stack>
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
          <Paper sx={{ p: 1.5 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1} flexWrap="wrap" gap={1}>
              <Typography variant="subtitle2" fontWeight={700}>Activity Feed</Typography>
              <Stack direction="row" spacing={1} alignItems="center">
                <ToggleButtonGroup size="small" exclusive value={feedView}
                  onChange={(_, v) => v && setFeedView(v)}>
                  <ToggleButton value="list" sx={{ px: 1 }}><ViewListIcon sx={{ fontSize: 18 }} /></ToggleButton>
                  <ToggleButton value="calendar" sx={{ px: 1 }}><CalendarMonthIcon sx={{ fontSize: 18 }} /></ToggleButton>
                </ToggleButtonGroup>
                <FormControl size="small"><Select value={feedFilter} onChange={(e) => setFeedFilter(e.target.value)} sx={{ minWidth: 120 }}>
                  {FEED_FILTERS.map((f) => <MenuItem key={f} value={f}>{f}</MenuItem>)}
                </Select></FormControl>
              </Stack>
            </Stack>

            {/* ค้นหา + ช่วงวันที่ */}
            <Stack direction="row" spacing={1} alignItems="center" mb={1.5} flexWrap="wrap" useFlexGap>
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
            {feedLoading ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>
              : feedView === 'calendar' ? (
                <FeedCalendar
                  posts={shownFeed}
                  month={feedFrom || feedTo || ymd(new Date())}
                  onPickDay={(d) => { setFeedFrom(d); setFeedTo(d); setFeedView('list'); }}
                />
              )
              : shownFeed.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No activity yet</Typography>
              : (
                <Stack spacing={1.5}>
                  {shownFeed.map((p) => {
                    const Icon = TYPE_ICON[p.type] ?? EventIcon;
                    const isAnn = p.type === 'announcement';
                    return (
                      <Paper key={p.id} variant="outlined"
                        onClick={() => (p.link ? navigate(p.link) : setFeedDetailId(p.id))}
                        sx={{
                          p: 1.5, cursor: 'pointer',
                          transition: 'border-color .15s, box-shadow .15s',
                          '&:hover': { borderColor: 'primary.main', boxShadow: 1 },
                          ...(isAnn ? { borderLeft: 3, borderLeftColor: p.status === 'critical' || p.status === 'urgent' ? 'error.main' : 'primary.main' } : {}),
                        }}>
                        <Stack direction="row" spacing={1.5}>
                          {/* รูปพนักงาน + ป้ายเล็กบอกประเภทงาน — เห็นทั้งคนและงานพร้อมกัน */}
                          <Badge
                            overlap="circular"
                            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                            badgeContent={
                              <Box sx={{
                                bgcolor: 'background.paper', borderRadius: '50%', p: '2px',
                                display: 'flex', border: '1px solid', borderColor: 'divider',
                              }}>
                                <Icon sx={{ fontSize: 11, color: 'text.secondary' }} />
                              </Box>
                            }>
                            <Avatar src={p.actorPhoto || undefined}
                              sx={{ width: 36, height: 36, bgcolor: 'primary.light', fontSize: 13, fontWeight: 700 }}>
                              {p.actor ? initials(p.actor) : <Icon fontSize="small" />}
                            </Avatar>
                          </Badge>
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Stack direction="row" justifyContent="space-between">
                              <Typography variant="body2" fontWeight={700}>{p.actor ?? 'System'} · <span style={{ textTransform: 'capitalize', fontWeight: 400 }}>{p.type === 'conversation' ? 'General Note' : String(p.type).replace('_', ' ')}</span></Typography>
                              <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: 'nowrap' }}>{relTime(p.occurredAt)}</Typography>
                            </Stack>
                            <Paper variant="outlined" sx={{ p: 1, mt: 0.5, bgcolor: 'action.hover' }}>
                              <Typography variant="body2" fontWeight={600} noWrap>{p.title}</Typography>
                              {p.customerName && <Typography variant="caption" color="text.secondary">🏢 {p.customerName}</Typography>}
                              {p.status && <Chip size="small" label={p.status} sx={{ ml: 0.5, height: 16, fontSize: 9 }} />}
                              {p.description && <Typography variant="caption" color="text.secondary" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.description}</Typography>}
                            </Paper>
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
          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>Pending Replies <Badge badgeContent={pending.length} color="error" sx={{ ml: 1 }} /></Typography>
            </Stack>
            {pending.length === 0 ? <Typography variant="caption" color="text.secondary">None</Typography>
              : pending.slice(0, 5).map((p) => (
                <Typography key={p.id} variant="body2" noWrap sx={{ py: 0.3 }}>📩 {p.title}</Typography>
              ))}
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Your Performance This Week</Typography>
            <Stack spacing={1}>
              {perfRows.map((r) => {
                const Icon = r.icon;
                return (
                  <Stack key={r.l} direction="row" justifyContent="space-between" alignItems="center">
                    <Stack direction="row" spacing={1} alignItems="center"><Icon fontSize="small" color="action" /><Typography variant="body2">{r.l}</Typography></Stack>
                    <Typography variant="body2" fontWeight={800}>{r.v ?? 0}</Typography>
                  </Stack>
                );
              })}
            </Stack>
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Leaderboard</Typography>
            <Tabs value={lbMetric} onChange={(_, v) => setLbMetric(v)} variant="scrollable" scrollButtons="auto" sx={{ minHeight: 32, mb: 1, '& .MuiTab-root': { minHeight: 32, p: 0.5, fontSize: 11 } }}>
              <Tab value="conversation" label="General Note" /><Tab value="activity" label="Activity" /><Tab value="closed" label="% Closed" /><Tab value="won" label="Won Deal" />
            </Tabs>
            <Stack spacing={0.5}>
              {leaderboard.slice(0, 8).map((r) => (
                <Stack key={r.id} direction="row" alignItems="center" spacing={1} sx={{ p: 0.5, borderRadius: 1, bgcolor: r.isMe ? 'primary.main' : 'transparent', color: r.isMe ? '#fff' : 'inherit' }}>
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
      <FeedDetailDialog feedId={feedDetailId} onClose={() => setFeedDetailId(null)} />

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
    const k = new Date(p.occurredAt).toLocaleDateString('sv-SE');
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
  const today = new Date().toLocaleDateString('sv-SE');
  const monthTotal = [...byDay.entries()]
    .filter(([k]) => k.startsWith(`${year}-${String(mon + 1).padStart(2, '0')}`))
    .reduce((s, [, v]) => s + v.length, 0);

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
        <Button size="small" onClick={() => setCursor(new Date(year, mon - 1, 1))}>‹</Button>
        <Typography variant="body2" fontWeight={700}>
          {first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
            {monthTotal} activities
          </Typography>
        </Typography>
        <Button size="small" onClick={() => setCursor(new Date(year, mon + 1, 1))}>›</Button>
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
