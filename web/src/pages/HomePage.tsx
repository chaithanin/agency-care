import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Grid, Paper, Stack, Typography, Avatar, Chip, Button, Divider, Tabs, Tab,
  Select, MenuItem, FormControl, Card, CardContent, CircularProgress, Badge,
} from '@mui/material';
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
const FEED_FILTERS = ['All', 'Announcement', 'Activity', 'Task', 'Conversation', 'Expense', 'Case', 'Deal'];

// Manager quick actions — access to every module
const QUICK_MANAGER = [
  { icon: ChatIcon, label: 'Conversation', to: '/customers' }, { icon: EventIcon, label: 'Plan', to: '/plans' },
  { icon: HandshakeIcon, label: 'Deal', to: '/deals-venio' }, { icon: DescriptionIcon, label: 'Quotation', to: '/customers' },
  { icon: ReceiptIcon, label: 'Sales Order', to: '/customers' }, { icon: ReportProblemIcon, label: 'Case', to: '/customers' },
  { icon: PaymentsIcon, label: 'Expense', to: '/expenses' }, { icon: GavelIcon, label: 'Contract', to: '/customers' },
  { icon: PersonIcon, label: 'Customer', to: '/customers' }, { icon: TaskAltIcon, label: 'Task', to: '/tasks' },
  { icon: EmailIcon, label: 'Email', to: '/notifications' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
];
// Sales quick actions — only the menus sales can access (RBAC)
const QUICK_SALES = [
  { icon: EventIcon, label: 'Site Visit', to: '/my-visits' }, { icon: TodayIcon, label: 'Appointment', to: '/appointments' },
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
  const [lbMetric, setLbMetric] = useState('activity');
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [news, setNews] = useState<any[]>([]);

  useEffect(() => {
    api.get('/home/summary').then((r) => setSummary(r.data)).catch(() => {});
    api.get('/home/performance-week').then((r) => setPerf(r.data)).catch(() => {});
    api.get('/home/overdue').then((r) => setOverdue(r.data ?? [])).catch(() => {});
    api.get('/home/pending-replies').then((r) => setPending(r.data ?? [])).catch(() => {});
    api.get('/announcements', { params: { limit: 5 } }).then((r) => setNews(r.data ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    setFeedLoading(true);
    api.get('/home/feed', { params: { type: feedFilter.toLowerCase() } }).then((r) => setFeed(r.data ?? [])).catch(() => {}).finally(() => setFeedLoading(false));
  }, [feedFilter]);
  useEffect(() => {
    api.get('/home/leaderboard', { params: { metric: lbMetric } }).then((r) => setLeaderboard(r.data ?? [])).catch(() => {});
  }, [lbMetric]);

  const summaryCards = summary ? [
    { l: 'Visit', v: summary.visit, c: '#0ea5e9' }, { l: 'New Leads', v: summary.newLeads, c: '#6366f1' },
    { l: 'Won Deals', v: summary.wonDeals, c: '#10b981' }, { l: 'Completed Order', v: `THB ${(summary.completedOrder || 0).toLocaleString()}`, c: '#22c55e' },
    { l: 'Total Case', v: summary.totalCase, c: '#eab308' }, { l: 'Sent Quotation', v: summary.sentQuotation, c: '#a855f7' },
  ] : [];
  const perfRows = perf ? [
    { icon: ChatIcon, l: 'Conversation', v: perf.conversation }, { icon: EventIcon, l: 'Activity', v: perf.activity },
    { icon: PersonIcon, l: 'New Customer', v: perf.newCustomer }, { icon: HandshakeIcon, l: 'Deal', v: perf.deal }, { icon: TaskAltIcon, l: 'Task', v: perf.task },
  ] : [];

  return (
    <Box>
      <Grid container spacing={2}>
        {/* LEFT column */}
        <Grid item xs={12} md={3}>
          <Paper sx={{ p: 2, mb: 2, textAlign: 'center', background: (t) => t.palette.mode === 'dark' ? 'linear-gradient(180deg, rgba(59,130,246,0.18), transparent 60%)' : 'linear-gradient(180deg,#e3f0ff,transparent 60%)' }}>
            <Avatar sx={{ width: 84, height: 84, mx: 'auto', mb: 1, fontSize: 30 }}>{user?.name?.slice(0, 2).toUpperCase()}</Avatar>
            <Typography variant="h6" fontWeight={800}>{user?.name}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>{user?.activeRole ?? user?.role}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>✉ {user?.email}</Typography>
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Summary</Typography>
            <Box sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 1 }}>
              {summaryCards.map((s) => (
                <Card key={s.l} sx={{ minWidth: 110, bgcolor: s.c, color: '#fff', flexShrink: 0 }}>
                  <CardContent sx={{ p: 1.2, '&:last-child': { pb: 1.2 } }}>
                    <Typography variant="caption" sx={{ opacity: 0.9 }}>{s.l}</Typography>
                    <Typography variant="h6" fontWeight={800}>{s.v ?? 0}</Typography>
                  </CardContent>
                </Card>
              ))}
            </Box>
          </Paper>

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

        {/* CENTER column */}
        <Grid item xs={12} md={6}>
          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Grid container spacing={1}>
              {QUICK.map((q) => {
                const Icon = q.icon;
                return (
                  <Grid item xs={3} key={q.label}>
                    <Button fullWidth onClick={() => navigate(q.to)} sx={{ flexDirection: 'column', textTransform: 'none', color: 'text.primary', borderRadius: 3, py: 1 }}>
                      <Icon color="primary" fontSize="small" />
                      <Typography variant="caption" sx={{ mt: 0.3 }}>{q.label}</Typography>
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
            <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2" fontWeight={700}>Activity Feed</Typography>
              <FormControl size="small"><Select value={feedFilter} onChange={(e) => setFeedFilter(e.target.value)} sx={{ minWidth: 130 }}>
                {FEED_FILTERS.map((f) => <MenuItem key={f} value={f}>{f}</MenuItem>)}
              </Select></FormControl>
            </Stack>
            {feedLoading ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={24} /></Box>
              : feed.length === 0 ? <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No activity yet</Typography>
              : (
                <Stack spacing={1.5}>
                  {feed.map((p) => {
                    const Icon = TYPE_ICON[p.type] ?? EventIcon;
                    const isAnn = p.type === 'announcement';
                    return (
                      <Paper key={p.id} variant="outlined"
                        onClick={p.link ? () => navigate(p.link!) : undefined}
                        sx={{
                          p: 1.5,
                          ...(p.link ? { cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } } : {}),
                          ...(isAnn ? { borderLeft: 3, borderLeftColor: p.status === 'critical' || p.status === 'urgent' ? 'error.main' : 'primary.main' } : {}),
                        }}>
                        <Stack direction="row" spacing={1.5}>
                          <Avatar sx={{ width: 34, height: 34, bgcolor: 'primary.light' }}><Icon fontSize="small" /></Avatar>
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Stack direction="row" justifyContent="space-between">
                              <Typography variant="body2" fontWeight={700}>{p.actor ?? 'System'} · <span style={{ textTransform: 'capitalize', fontWeight: 400 }}>{String(p.type).replace('_', ' ')}</span></Typography>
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
        <Grid item xs={12} md={3}>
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
              <Tab value="conversation" label="Conversation" /><Tab value="activity" label="Activity" /><Tab value="closed" label="% Closed" /><Tab value="won" label="Won Deal" />
            </Tabs>
            <Stack spacing={0.5}>
              {leaderboard.slice(0, 8).map((r) => (
                <Stack key={r.id} direction="row" alignItems="center" spacing={1} sx={{ p: 0.5, borderRadius: 1, bgcolor: r.isMe ? 'primary.main' : 'transparent', color: r.isMe ? '#fff' : 'inherit' }}>
                  <Typography variant="caption" fontWeight={700} sx={{ width: 20 }}>{r.rank}</Typography>
                  <Avatar sx={{ width: 24, height: 24, fontSize: 10 }}>{r.name?.slice(0, 2).toUpperCase()}</Avatar>
                  <Typography variant="body2" sx={{ flex: 1 }} noWrap>{r.name}</Typography>
                  <Typography variant="body2" fontWeight={800}>{r.score}{lbMetric === 'closed' ? '%' : ''}</Typography>
                </Stack>
              ))}
            </Stack>
          </Paper>

          <Paper sx={{ p: 1.5, mb: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Typography variant="subtitle2" fontWeight={700}>📍 Map</Typography>
              <Button size="small" onClick={() => navigate('/agencies')}>Show Map</Button>
            </Stack>
            <Box sx={{ height: 90, bgcolor: 'action.hover', borderRadius: 2, mt: 1, display: 'grid', placeItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">Customer locations (see the Agency page)</Typography>
            </Box>
          </Paper>

          <Paper sx={{ p: 1.5 }}>
            <Typography variant="subtitle2" fontWeight={700} mb={1}>Target Summary</Typography>
            <Typography variant="caption" color="text.secondary">Not enough target data yet — set targets on the KPI page</Typography>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
