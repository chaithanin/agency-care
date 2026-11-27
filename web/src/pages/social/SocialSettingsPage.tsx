import { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, Button, Avatar, IconButton, Tooltip, Divider, Menu, MenuItem,
  CircularProgress, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
} from '@mui/material';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import ScienceRoundedIcon from '@mui/icons-material/ScienceRounded';
import RefreshRoundedIcon from '@mui/icons-material/Refresh';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, errMsg } from '../../api/client';
import { statusColor } from '../../utils/status';
import { formatDate } from '../../utils/format';
import { confirmAction } from '../../components/confirm';
import EmptyState from '../../components/EmptyState';
import LoadError from '../../components/LoadError';
import PageBreadcrumbs from '../../components/PageBreadcrumbs';
import { TableSkeleton } from '../../components/Skeletons';
import { toast } from '../../components/toast';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';

/** Owner, 2026-11-27: Facebook and Instagram come through the company's ONE Meta connection (Settings → Meta). */
const VIA_META: Platform[] = ['facebook', 'instagram'];
const META_SETTINGS = '/settings/integrations/meta';

interface Account {
  id: string; platform: Platform; accountName: string; username?: string; profileImageUrl?: string;
  status: string; mode: 'live' | 'mock'; tokenStatus: string; connectedByName?: string | null;
  lastSyncAt?: string; createdAt: string; canPublish: boolean;
}

// Account STATUS wording (change request item 8). Colors come from the shared status map.
const ACCOUNT_STATUS_LABEL: Record<string, string> = {
  active: '● Connected',
  token_expired: '⚠ Token Expired',
  reauth_required: '⚠ Reauthorization Required',
  disconnected: '○ Disconnected',
  error: '✕ Error',
};

/** Settings → Integrations → Social Media. THE ONLY place accounts are connected/disconnected. */
export default function SocialSettingsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [addAnchor, setAddAnchor] = useState<null | HTMLElement>(null);
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();

  const load = () => {
    setLoading(true);
    api.get<Account[]>('/social/accounts')
      .then((r) => { setAccounts(r.data ?? []); setError(null); })
      .catch((e) => setError(errMsg(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  useRealtime('social', load);

  useEffect(() => {
    if (sp.get('connected')) { toast.success(`${sp.get('connected')} account connected`); const q = new URLSearchParams(sp); q.delete('connected'); setSp(q, { replace: true }); }
    if (sp.get('error')) { toast.error(`Connect failed: ${sp.get('error')}`); const q = new URLSearchParams(sp); q.delete('error'); setSp(q, { replace: true }); }
  }, []); // eslint-disable-line

  const connect = async (platform: Platform) => {
    setAddAnchor(null);
    if (VIA_META.includes(platform)) { navigate(META_SETTINGS); return; }
    try { const { data } = await api.get<{ url: string }>(`/social/oauth/${platform}/connect`); window.location.href = data.url; }
    catch (e) { toast.error(errMsg(e)); }
  };
  const seedMock = async (platform: Platform) => {
    setAddAnchor(null);
    try { await api.post(`/social/accounts/seed-mock?platform=${platform}`); toast.success(`Mock ${platform} account added`); load(); }
    catch (e) { toast.error(errMsg(e)); }
  };
  const test = async (id: string) => { setBusy(id); try { const { data } = await api.post<{ ok: boolean }>(`/social/accounts/${id}/test`); toast[data.ok ? 'success' : 'error'](data.ok ? 'Connection OK' : 'Connection failed'); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); load(); } };
  const disconnect = async (a: Account) => {
    if (!(await confirmAction({ title: `Disconnect ${a.accountName}?`, message: 'You won\'t be able to publish to this account until it is connected again. Post history is kept.', confirmLabel: 'Disconnect', destructive: true }))) return;
    setBusy(a.id);
    try { await api.delete(`/social/accounts/${a.id}`); toast.success('Disconnected (post history kept)'); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); load(); }
  };

  const fmt = (d?: string) => formatDate(d);
  const byPlatform = (p: Platform) => accounts.filter((a) => a.platform === p);

  return (
    <Box sx={{ p: { xs: 1.5, md: 2 } }}>
      <PageBreadcrumbs items={[{ label: 'Settings', to: '/settings' }, { label: 'Integrations' }, { label: 'Social Media' }]} />

      <Stack direction="row" alignItems="center" sx={{ mb: 0.5 }}>
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Social Media Connections</Typography>
        <Button variant="contained" startIcon={<LinkRoundedIcon />} onClick={(e) => setAddAnchor(e.currentTarget)}>Connect Account</Button>
        <Menu anchorEl={addAnchor} open={Boolean(addAnchor)} onClose={() => setAddAnchor(null)}>
          {PLATFORMS.map((p) => <MenuItem key={p} onClick={() => connect(p)}>{PLATFORM_META[p].emoji}&nbsp; {VIA_META.includes(p) ? `${PLATFORM_META[p].label}: on Settings → Meta` : `Connect ${PLATFORM_META[p].label}`}</MenuItem>)}
          <Divider />
          {PLATFORMS.map((p) => <MenuItem key={`m-${p}`} onClick={() => seedMock(p)}><ScienceRoundedIcon fontSize="small" sx={{ mr: 1 }} />Add mock {PLATFORM_META[p].label}</MenuItem>)}
        </Menu>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        TikTok and X accounts are connected here. Facebook Pages and Instagram accounts are connected once for the company on Settings → Meta. Connected accounts appear on the Social Media page for publishing.
      </Typography>

      {/* Per-platform connect cards */}
      <Stack direction="row" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1.5 }}>
        {PLATFORMS.map((p) => (
          <Paper key={p} variant="outlined" sx={{ p: 1.5, borderRadius: 3, minWidth: 180, flex: 1, borderTop: `3px solid ${PLATFORM_META[p].color}` }}>
            <Typography fontWeight={800} sx={{ color: PLATFORM_META[p].color }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>
            <Typography variant="caption" color="text.secondary">{byPlatform(p).filter((a) => a.status === 'active').length} active · {byPlatform(p).length} total</Typography>
            <Button size="small" fullWidth variant="outlined" startIcon={<LinkRoundedIcon />} sx={{ mt: 1 }} onClick={() => connect(p)}>{VIA_META.includes(p) ? 'Open Settings → Meta' : `Connect ${PLATFORM_META[p].label}`}</Button>
          </Paper>
        ))}
      </Stack>

      {/* Management table */}
      {error && <LoadError what="social accounts" error={error} onRetry={load} />}
      {!error && <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Platform</TableCell><TableCell>Account</TableCell><TableCell>Status</TableCell>
                <TableCell>Connected By</TableCell><TableCell>Connected</TableCell><TableCell>Last Sync</TableCell><TableCell>Token</TableCell><TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && !accounts.length && <TableSkeleton rows={3} cols={8} />}
              {!loading && accounts.length === 0 && (
                <TableRow><TableCell colSpan={8} sx={{ p: 0 }}>
                  <EmptyState icon={<LinkRoundedIcon />} title="No accounts connected yet" message="Connect a Facebook Page, Instagram, TikTok or X account to start publishing from the Social Media page." />
                </TableCell></TableRow>
              )}
              {accounts.map((a) => {
                const s = { label: ACCOUNT_STATUS_LABEL[a.status] ?? a.status, color: statusColor(a.status) };
                const needsReauth = a.status === 'reauth_required' || a.status === 'token_expired';
                return (
                  <TableRow key={a.id} hover>
                    <TableCell><Chip size="small" label={`${PLATFORM_META[a.platform].emoji} ${PLATFORM_META[a.platform].label}`} sx={{ bgcolor: PLATFORM_META[a.platform].color, color: '#fff' }} /></TableCell>
                    <TableCell>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <Avatar src={a.profileImageUrl || undefined} sx={{ width: 26, height: 26 }}>{a.accountName?.slice(0, 1)}</Avatar>
                        <Box><Typography variant="body2" fontWeight={600} noWrap>{a.accountName}</Typography>{a.username && <Typography variant="caption" color="text.secondary">@{a.username}</Typography>}</Box>
                        {a.mode === 'mock' && <Chip size="small" variant="outlined" label="MOCK" sx={{ height: 18, fontSize: 9 }} />}
                      </Stack>
                    </TableCell>
                    <TableCell><Chip size="small" color={s.color} label={s.label} /></TableCell>
                    <TableCell><Typography variant="caption">{a.connectedByName ?? '—'}</Typography></TableCell>
                    <TableCell><Typography variant="caption">{fmt(a.createdAt)}</Typography></TableCell>
                    <TableCell><Typography variant="caption">{fmt(a.lastSyncAt)}</Typography></TableCell>
                    <TableCell><Chip size="small" variant="outlined" color={a.tokenStatus === 'valid' ? 'success' : a.tokenStatus === 'expiring' ? 'warning' : a.tokenStatus === 'expired' ? 'error' : 'default'} label={a.tokenStatus} sx={{ height: 20, fontSize: 10 }} /></TableCell>
                    <TableCell align="right">
                      {busy === a.id ? <CircularProgress size={18} /> : (
                        <Stack direction="row" justifyContent="flex-end">
                          {needsReauth
                            ? <Tooltip title="Reconnect"><IconButton size="small" color="warning" aria-label={`Reconnect ${a.accountName}`} onClick={() => connect(a.platform)}><AutorenewRoundedIcon fontSize="small" /></IconButton></Tooltip>
                            : <Tooltip title="Test connection"><IconButton size="small" aria-label={`Test connection for ${a.accountName}`} onClick={() => test(a.id)}><FactCheckRoundedIcon fontSize="small" /></IconButton></Tooltip>}
                          <Tooltip title="Refresh"><IconButton size="small" aria-label={`Refresh ${a.accountName}`} onClick={() => test(a.id)}><RefreshRoundedIcon fontSize="small" /></IconButton></Tooltip>
                          <Tooltip title="Disconnect"><IconButton size="small" color="error" aria-label={`Disconnect ${a.accountName}`} onClick={() => disconnect(a)}><LinkOffRoundedIcon fontSize="small" /></IconButton></Tooltip>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>}
    </Box>
  );
}
