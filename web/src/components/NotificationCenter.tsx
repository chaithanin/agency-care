import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  IconButton, Badge, Popover, Box, Typography, List, ListItemButton,
  ListItemText, Divider, Button, Tooltip, Stack, Chip, Tabs, Tab,
} from '@mui/material';
import NotificationsRoundedIcon from '@mui/icons-material/NotificationsRounded';
import NotificationsNoneRoundedIcon from '@mui/icons-material/NotificationsNoneRounded';
import DoneAllRoundedIcon from '@mui/icons-material/DoneAllRounded';
import { api, errMsg, hasCredentials } from '../api/client';
import { isSessionOver, onSessionOver } from '../api/sessionState';
import { subscribeRealtime } from '../realtime/realtime';
import { formatDate } from '../utils/format';
import LoadError from './LoadError';
import { ListSkeleton } from './Skeletons';
import { ToMeList } from './ToMe';
import { setToMeCount, useToMeCount, useWaitingCount } from './toMeCount';

interface Notif { id: string; title: string; body: string; type: string; read: boolean; link?: string; createdAt: string; }

const typeColor = (type: string): 'error' | 'info' | 'warning' | 'success' | 'default' => {
  if (type === 'overdue_checkin') return 'error';
  if (type === 'visit_reminder') return 'info';
  if (type === 'task_due') return 'warning';
  if (type === 'org_summary') return 'success';
  if (type === 'team_summary') return 'warning';
  return 'default';
};

function timeAgo(dateStr: string): string {
  const diff = Math.round((Date.now() - new Date(dateStr).getTime()) / 60000);
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff}m ago`;
  if (diff < 1440) return `${Math.round(diff / 60)}h ago`;
  return formatDate(dateStr, { day: 'numeric', month: 'short' });
}

/** Bell dropdown preview backed by /notifications/my — mark read inline, no full-page nav needed (#17). */
export default function NotificationCenter() {
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [items, setItems] = useState<Notif[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Both" (owner, 2027-01-02): a To me tab in here, beside All, with To me's red count
  const [tab, setTab] = useState<'all' | 'toMe'>('all');
  const toMe = useToMeCount();
  // what waits for your approval or answer is red on the bell until it is dealt with, read or not
  const waiting = useWaitingCount();
  const red = unread + waiting;

  const loadCount = useCallback(() => {
    // Once the session is over, or with no token to send, this can only ever be refused — so do
    // not ask (2026-10-08; the credential half 2026-10-31). See client.ts hasCredentials.
    if (isSessionOver() || !hasCredentials()) return;
    // the same answer carries To me's count, so the To me buttons make no request of their own
    api.get('/notifications/my/unread-count').then((r) => {
      setUnread(r.data?.count ?? 0);
      setToMeCount({ toMe: r.data?.toMe, waiting: r.data?.waiting });
    }).catch(() => {});
  }, []);

  const loadItems = useCallback(() => {
    setLoading(true); setError(null);
    api.get<Notif[]>('/notifications/my?limit=20')
      .then((r) => setItems(r.data ?? []))
      .catch((e) => { setItems([]); setError(errMsg(e)); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadCount();
    const unsub = subscribeRealtime('@notify', () => loadCount()); // bump badge on live push
    const iv = setInterval(loadCount, 60000);
    /**
     * Stop when the session ends, rather than waiting to be unmounted (2026-10-08).
     *
     * Unmounting used to be the only way out, and it only happened if `exitToLogin`'s navigation
     * went through — a `beforeunload` guard could hold it, and then this interval kept its
     * 60-second rhythm for hours against a session that was already gone.
     */
    const unsubSession = onSessionOver(() => clearInterval(iv));
    return () => { unsub(); unsubSession(); clearInterval(iv); };
  }, [loadCount]);

  // the bell opens on To me while something there is red
  const onOpen = (e: React.MouseEvent<HTMLElement>) => { setAnchor(e.currentTarget); setTab(toMe > 0 ? 'toMe' : 'all'); loadItems(); };
  const onClose = () => setAnchor(null);

  const markAllRead = async () => {
    await api.patch('/notifications/my/read-all').catch(() => {});
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnread(0);
    loadCount(); // To me's notes were read too; what waits for you stays red
  };

  const onItem = async (n: Notif) => {
    if (!n.read) {
      await api.patch(`/notifications/my/${n.id}/read`).catch(() => {});
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((u) => Math.max(0, u - 1));
      loadCount(); // it may have been one of To me's notes
    }
    onClose();
    if (n.link) navigate(n.link);
  };

  const open = Boolean(anchor);

  return (
    <>
      <Tooltip title="Notifications">
        <IconButton onClick={onOpen} aria-label={red > 0 ? `Notifications, ${unread} unread${waiting > 0 ? `, ${waiting} waiting for you` : ''}` : 'Notifications'}
          sx={{ color: 'text.secondary', border: '1px solid', borderColor: 'divider', borderRadius: 2.5, px: 1 }}>
          <Badge badgeContent={red > 0 ? red : undefined} color="error" max={99}>
            <NotificationsRoundedIcon fontSize="small" />
          </Badge>
        </IconButton>
      </Tooltip>

      <Popover
        open={open} anchorEl={anchor} onClose={onClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        PaperProps={{ sx: { width: 380, maxWidth: '92vw', borderRadius: 3, mt: 0.5 } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25 }}>
          <Typography variant="subtitle2" fontWeight={800}>
            Notifications{unread > 0 && <Chip size="small" color="error" label={unread} sx={{ ml: 1, height: 18 }} />}
          </Typography>
          {tab === 'all' && items.some((n) => !n.read) && (
            <Button size="small" startIcon={<DoneAllRoundedIcon />} onClick={markAllRead}>Mark all read</Button>
          )}
        </Stack>
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, py: 0.5, textTransform: 'none', fontWeight: 700 } }}>
          <Tab value="all" label="All" />
          <Tab value="toMe" label={<Badge badgeContent={toMe > 0 ? toMe : undefined} color="error" max={99} sx={{ '& .MuiBadge-badge': { right: -14 } }}>To me</Badge>} />
        </Tabs>
        <Divider />

        {tab === 'toMe' ? (
          <ToMeList onGo={onClose} />
        ) : loading ? (
          <ListSkeleton rows={3} />
        ) : error ? (
          <Box sx={{ px: 1.5 }}><LoadError compact what="notifications" error={error} onRetry={loadItems} /></Box>
        ) : items.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center', color: 'text.secondary' }}>
            <NotificationsNoneRoundedIcon sx={{ fontSize: 40, opacity: 0.35 }} />
            <Typography variant="body2" sx={{ mt: 1 }}>You&apos;re all caught up.</Typography>
          </Box>
        ) : (
          <List dense disablePadding sx={{ maxHeight: '60vh', overflowY: 'auto' }}>
            {items.map((n) => (
              <ListItemButton key={n.id} onClick={() => onItem(n)}
                sx={{ px: 2, alignItems: 'flex-start', bgcolor: n.read ? 'transparent' : 'action.hover' }}>
                <Box sx={{ width: 8, display: 'flex', justifyContent: 'center', pt: 0.9, mr: 1 }}>
                  {!n.read && <Box role="img" aria-label="Unread" title="Unread" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main' }} />}
                </Box>
                <ListItemText
                  primary={<Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
                    <Typography component="span" sx={{ fontWeight: n.read ? 500 : 700, fontSize: 14, flex: 1, minWidth: 0 }} noWrap>{n.title}</Typography>
                    {typeColor(n.type) !== 'default' && <Chip size="small" color={typeColor(n.type)} label={n.type.replace(/_/g, ' ')} sx={{ height: 16, fontSize: 9 }} />}
                  </Stack>}
                  secondary={<>
                    {n.body && <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{n.body}</Typography>}
                    <Typography variant="caption" color="text.disabled">{timeAgo(n.createdAt)}</Typography>
                  </>}
                />
              </ListItemButton>
            ))}
          </List>
        )}

        <Divider />
        <Button fullWidth size="small" sx={{ py: 1, borderRadius: 0 }}
          onClick={() => { onClose(); navigate('/notifications'); }}>
          View all notifications
        </Button>
      </Popover>
    </>
  );
}
