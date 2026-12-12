import { useEffect, useState } from 'react';
import {
  Box, Typography, Paper, Avatar, Chip, Button, Divider, Stack,
  Alert, CircularProgress, IconButton, Tooltip,
} from '@mui/material';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RefreshIcon from '@mui/icons-material/Refresh';
import PersonIcon from '@mui/icons-material/Person';
import { useAuth } from '../auth/AuthContext';
import { api, errMsg } from '../api/client';
import { LINE_OA_ADD_FRIEND_URL } from '../config/lineOa';
import LoadError from '../components/LoadError';
import { confirmAction } from '../components/confirm';
import ChangePasswordCard from '../components/profile/ChangePasswordCard';

interface MeData {
  id: string; name: string; email: string; role: string; activeRole: string;
  employee?: { id: string; code: string; zone?: string; lineUserId?: string };
}

export default function ProfilePage() {
  const { user } = useAuth();
  const [me, setMe] = useState<MeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = async () => {
    setLoading(true); setLoadError('');
    try {
      const r = await api.get<MeData>('/auth/me');
      setMe(r.data);
    } catch (e) { setLoadError(errMsg(e)); }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const handleLinkLine = async () => {
    setLinking(true); setErr(''); setMsg('');
    try {
      const r = await api.get<{ liffUrl: string; alreadyLinked: boolean }>('/auth/line-link-token');
      // Open the LIFF URL in a new tab / LINE in-app browser
      window.open(r.data.liffUrl, '_blank');
      setMsg('LINE opened. Please return to this app after linking is complete.');
      // Poll every 2 seconds for 5 minutes to detect when linking succeeds
      let tries = 0;
      const timer = setInterval(async () => {
        tries++;
        const fresh = await api.get<MeData>('/auth/me').catch(() => null);
        if (fresh?.data?.employee?.lineUserId) {
          clearInterval(timer);
          setMe(fresh.data);
          setMsg('LINE account linked successfully!');
        }
        if (tries >= 150) clearInterval(timer);
      }, 2000);
    } catch (e) { setErr(errMsg(e)); }
    setLinking(false);
  };

  const handleRefreshLineStatus = async () => {
    try {
      const fresh = await api.get<MeData>('/auth/me');
      setMe(fresh.data);
      if (fresh.data?.employee?.lineUserId) {
        setMsg('LINE account is connected!');
      } else {
        setErr('LINE account not found. Please try linking again.');
      }
    } catch (e) { setErr(errMsg(e)); }
  };

  const handleUnlinkLine = async () => {
    if (!(await confirmAction({ title: 'Unlink your LINE account?', message: "You'll stop receiving Agency Care notifications on LINE until you link it again.", confirmLabel: 'Unlink', destructive: true }))) return;
    setErr(''); setMsg('');
    try {
      await api.delete('/auth/unlink-line');
      setMsg('LINE account unlinked successfully.');
      load();
    } catch (e) { setErr(errMsg(e)); }
  };

  if (loading) return <Box p={6} textAlign="center"><CircularProgress /></Box>;
  if (loadError && !me) {
    return (
      <Box p={3} maxWidth={600} mx="auto">
        <Typography variant="h5" fontWeight={700} mb={3}>Profile</Typography>
        <LoadError what="your profile" error={loadError} onRetry={load} />
      </Box>
    );
  }

  const roleLabel: Record<string, string> = {
    manager: 'Manager', super_admin: 'Super Admin', admin: 'Admin', closer: 'Closer', sales: 'Sales',
  };

  const isLinked = !!me?.employee?.lineUserId;

  return (
    <Box p={3} maxWidth={600} mx="auto">
      <Typography variant="h5" fontWeight={700} mb={3}>Profile</Typography>

      {msg && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMsg('')}>{msg}</Alert>}
      {err && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErr('')}>{err}</Alert>}

      {/* User Info Card */}
      <Paper sx={{ p: 3, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={2} alignItems="center" mb={2}>
          <Avatar src={(me as any)?.photoUrl || (user as any)?.photoUrl || undefined} sx={{ width: 64, height: 64, bgcolor: '#4F46E5', fontSize: 26 }}>
            {(me?.name ?? user?.name ?? 'U')[0].toUpperCase()}
          </Avatar>
          <Box>
            <Typography variant="h6" fontWeight={700}>{me?.name ?? user?.name}</Typography>
            <Typography variant="body2" color="text.secondary">{me?.email}</Typography>
            <Stack direction="row" spacing={1} mt={0.5}>
              <Chip label={roleLabel[me?.activeRole ?? ''] ?? me?.activeRole} size="small" color="primary" />
              {me?.employee?.code && (
                <Chip icon={<PersonIcon />} label={me.employee.code} size="small" variant="outlined" />
              )}
            </Stack>
          </Box>
        </Stack>

        {me?.employee?.zone && (
          <Typography variant="body2" color="text.secondary">Zone: {me.employee.zone}</Typography>
        )}
      </Paper>

      <ChangePasswordCard email={me?.email} impersonating={!!user?.isImpersonated} onChanged={(m) => { setErr(''); setMsg(m); }} />

      {/* LINE Linking Card */}
      <Paper sx={{ p: 3, borderRadius: 3 }}>
        <Stack direction="row" alignItems="center" spacing={1} mb={2}>
          <Box sx={{ width: 32, height: 32, borderRadius: 1, bgcolor: '#06C755', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="20" height="20" viewBox="0 0 56 56" fill="none">
              <path d="M46 25.6C46 17.6 38.8 11 28 11C17.2 11 10 17.6 10 25.6C10 32.8 16.4 38.8 25.2 39.8L25.6 43.6C25.6 44 26 44.2 26.4 44L31.2 41.2C32.4 41 33.6 40.6 34.8 40.2C41.6 38.2 46 32.4 46 25.6Z" fill="white"/>
            </svg>
          </Box>
          <Typography variant="subtitle1" fontWeight={700}>LINE Notifications</Typography>
          {isLinked
            ? <Chip label="Connected" size="small" color="success" sx={{ ml: 'auto' }} />
            : <Chip label="Not Connected" size="small" color="default" sx={{ ml: 'auto' }} />}
        </Stack>

        <Typography variant="body2" color="text.secondary" mb={2}>
          {isLinked
            ? `Linked to LINE UID: ${me?.employee?.lineUserId?.slice(0, 12)}...`
            : 'Link your account to receive notifications from Agency Care Bot on LINE.'}
        </Typography>

        <Divider sx={{ mb: 2 }} />

        <Stack direction="row" spacing={1}>
          {!isLinked ? (
            <Button
              variant="contained"
              startIcon={linking ? <CircularProgress size={16} color="inherit" /> : <LinkIcon />}
              onClick={handleLinkLine}
              disabled={linking || !me?.employee}
              sx={{ bgcolor: '#06C755', '&:hover': { bgcolor: '#00A846' } }}
            >
              Link LINE Account
            </Button>
          ) : (
            <>
              <Button
                variant="outlined" startIcon={<LinkIcon />}
                onClick={handleLinkLine} disabled={linking}
                sx={{ color: '#06C755', borderColor: '#06C755' }}
              >
                Change LINE Account
              </Button>
              <Tooltip title="Refresh Status">
                <IconButton color="primary" aria-label="Refresh LINE status" onClick={handleRefreshLineStatus} size="small">
                  <RefreshIcon />
                </IconButton>
              </Tooltip>
              <Tooltip title="Unlink LINE">
                <IconButton color="error" aria-label="Unlink LINE" onClick={handleUnlinkLine}><LinkOffIcon /></IconButton>
              </Tooltip>
            </>
          )}
          <Tooltip title="Open LINE OA">
            <IconButton aria-label="Open LINE OA" onClick={() => window.open(LINE_OA_ADD_FRIEND_URL, '_blank')}>
              <OpenInNewIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>

        {!me?.employee && (
          <Alert severity="info" sx={{ mt: 2 }} icon={false}>
            This account is not linked to an employee record — please contact Admin to create an employee profile.
          </Alert>
        )}
      </Paper>
    </Box>
  );
}
