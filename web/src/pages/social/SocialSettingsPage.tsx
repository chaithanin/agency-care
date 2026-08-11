import { useEffect, useState } from 'react';
import {
  Box, Paper, Typography, Stack, Chip, Button, Avatar, IconButton, Tooltip, Divider, Menu, MenuItem,
  CircularProgress, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Breadcrumbs, Link as MuiLink,
} from '@mui/material';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import ScienceRoundedIcon from '@mui/icons-material/ScienceRounded';
import RefreshRoundedIcon from '@mui/icons-material/Refresh';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import AutorenewRoundedIcon from '@mui/icons-material/AutorenewRounded';
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { toast } from '../../components/toast';
import { useRealtime } from '../../realtime/realtime';
import { PLATFORMS, PLATFORM_META, Platform } from './platforms';

interface Account {
  id: string; platform: Platform; accountName: string; username?: string; profileImageUrl?: string;
  status: string; mode: 'live' | 'mock'; tokenStatus: string; connectedByName?: string | null;
  lastSyncAt?: string; createdAt: string; canPublish: boolean;
}

// Central account STATUS → label/color (change request item 8).
const ACCOUNT_STATUS: Record<string, { label: string; color: 'success' | 'warning' | 'error' | 'default' }> = {
  active: { label: '● Connected', color: 'success' },
  token_expired: { label: '⚠ Token Expired', color: 'warning' },
  reauth_required: { label: '⚠ Reauthorization Required', color: 'warning' },
  disconnected: { label: '○ Disconnected', color: 'default' },
  error: { label: '✕ Error', color: 'error' },
};

/** Settings → Integrations → Social Media. THE ONLY place accounts are connected/disconnected. */
export default function SocialSettingsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [addAnchor, setAddAnchor] = useState<null | HTMLElement>(null);
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();

  const load = () => { setLoading(true); api.get<Account[]>('/social/accounts').then((r) => setAccounts(r.data ?? [])).catch(() => {}).finally(() => setLoading(false)); };
  useEffect(load, []);
  useRealtime('social', load);

  useEffect(() => {
    if (sp.get('connected')) { toast.success(`${sp.get('connected')} account connected`); const q = new URLSearchParams(sp); q.delete('connected'); setSp(q, { replace: true }); }
    if (sp.get('error')) { toast.error(`Connect failed: ${sp.get('error')}`); const q = new URLSearchParams(sp); q.delete('error'); setSp(q, { replace: true }); }
  }, []); // eslint-disable-line

  const connect = async (platform: Platform) => {
    setAddAnchor(null);
    try { const { data } = await api.get<{ url: string }>(`/social/oauth/${platform}/connect`); window.location.href = data.url; }
    catch (e: any) { toast.error(e?.response?.data?.message ?? 'Could not start connection'); }
  };
  const seedMock = async (platform: Platform) => {
    setAddAnchor(null);
    try { await api.post(`/social/accounts/seed-mock?platform=${platform}`); toast.success(`Mock ${platform} account added`); load(); }
    catch (e: any) { toast.error(e?.response?.data?.message ?? 'Failed'); }
  };
  const test = async (id: string) => { setBusy(id); try { const { data } = await api.post<{ ok: boolean }>(`/social/accounts/${id}/test`); toast[data.ok ? 'success' : 'error'](data.ok ? 'Connection OK' : 'Connection failed'); } catch { toast.error('Test failed'); } finally { setBusy(null); load(); } };
  const disconnect = async (id: string) => { setBusy(id); try { await api.delete(`/social/accounts/${id}`); toast.success('Disconnected (post history kept)'); } catch { toast.error('Failed'); } finally { setBusy(null); load(); } };

  const fmt = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const byPlatform = (p: Platform) => accounts.filter((a) => a.platform === p);

  return (
    <Box sx={{ p: { xs: 1.5, md: 2 } }}>
      <Breadcrumbs sx={{ mb: 1 }}>
        <MuiLink underline="hover" color="inherit" onClick={() => navigate('/settings')} sx={{ cursor: 'pointer' }}>Settings</MuiLink>
        <Typography color="text.secondary">Integrations</Typography>
        <Typography color="text.primary">Social Media</Typography>
      </Breadcrumbs>

      <Stack direction="row" alignItems="center" sx={{ mb: 0.5 }}>
        <Typography variant="h5" fontWeight={800} sx={{ flex: 1 }}>Social Media Connections</Typography>
        <Button variant="contained" startIcon={<LinkRoundedIcon />} onClick={(e) => setAddAnchor(e.currentTarget)}>Connect Account</Button>
        <Menu anchorEl={addAnchor} open={Boolean(addAnchor)} onClose={() => setAddAnchor(null)}>
          {PLATFORMS.map((p) => <MenuItem key={p} onClick={() => connect(p)}>{PLATFORM_META[p].emoji}&nbsp; Connect {PLATFORM_META[p].label}</MenuItem>)}
          <Divider />
          {PLATFORMS.map((p) => <MenuItem key={`m-${p}`} onClick={() => seedMock(p)}><ScienceRoundedIcon fontSize="small" sx={{ mr: 1 }} />Add mock {PLATFORM_META[p].label}</MenuItem>)}
        </Menu>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Connect your Facebook Pages, Instagram, TikTok and X accounts here. Connected accounts appear automatically on the Social Media page for publishing.
      </Typography>

      {/* Per-platform connect cards */}
      <Stack direction="row" spacing={1.5} sx={{ mb: 2, flexWrap: 'wrap', gap: 1.5 }}>
        {PLATFORMS.map((p) => (
          <Paper key={p} variant="outlined" sx={{ p: 1.5, borderRadius: 3, minWidth: 180, flex: 1, borderTop: `3px solid ${PLATFORM_META[p].color}` }}>
            <Typography fontWeight={800} sx={{ color: PLATFORM_META[p].color }}>{PLATFORM_META[p].emoji} {PLATFORM_META[p].label}</Typography>
            <Typography variant="caption" color="text.secondary">{byPlatform(p).filter((a) => a.status === 'active').length} active · {byPlatform(p).length} total</Typography>
            <Button size="small" fullWidth variant="outlined" startIcon={<LinkRoundedIcon />} sx={{ mt: 1 }} onClick={() => connect(p)}>Connect {PLATFORM_META[p].label}</Button>
          </Paper>
        ))}
      </Stack>

      {/* Management table */}
      <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Platform</TableCell><TableCell>Account</TableCell><TableCell>Status</TableCell>
                <TableCell>Connected By</TableCell><TableCell>Connected</TableCell><TableCell>Last Sync</TableCell><TableCell>Token</TableCell><TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && <TableRow><TableCell colSpan={8} align="center"><CircularProgress size={22} sx={{ my: 2 }} /></TableCell></TableRow>}
              {!loading && accounts.length === 0 && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>No accounts connected yet. Use “Connect Account”.</Typography></TableCell></TableRow>}
              {accounts.map((a) => {
                const s = ACCOUNT_STATUS[a.status] ?? { label: a.status, color: 'default' as const };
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
                            ? <Tooltip title="Reconnect"><IconButton size="small" color="warning" onClick={() => connect(a.platform)}><AutorenewRoundedIcon fontSize="small" /></IconButton></Tooltip>
                            : <Tooltip title="Test connection"><IconButton size="small" onClick={() => test(a.id)}><FactCheckRoundedIcon fontSize="small" /></IconButton></Tooltip>}
                          <Tooltip title="Refresh"><IconButton size="small" onClick={() => test(a.id)}><RefreshRoundedIcon fontSize="small" /></IconButton></Tooltip>
                          <Tooltip title="Disconnect"><IconButton size="small" color="error" onClick={() => disconnect(a.id)}><LinkOffRoundedIcon fontSize="small" /></IconButton></Tooltip>
                        </Stack>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
    </Box>
  );
}
